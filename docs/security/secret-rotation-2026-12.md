# Secret rotation after the 2026-12 `.env.bak` leak

**For:** whoever operates the production host (podman deployment, `/etc/b2b/*.env`).
**When:** before the rewritten git history is pushed — the secrets were readable by anyone with repo access since commit `e7e250b`, and pushing a clean history does not un-leak them.
**Time:** about an hour, including a short API outage for step 3.

## What leaked

`server/.env.bak-20260907-112932` (a backup of the bare-metal `/opt/B2B-Site/server/.env`) was committed. It held `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `IMPERSONATION_SECRET`, `SMTP_PASS`, the VAPID pair, `AGENT_CHAT_SECRET`, `AGENT_COMPLAINTS_SECRET` and five database URLs with passwords.

It did **not** set `SLACK_TOKEN_SECRET`, `PASSWORD_PEPPER`, `WEBHOOK_HMAC_SECRET` or `ORB_TOKEN_SECRET`, so that deployment used the JWT secret for all four. `config/env.ts` later told deployments to set them to "the current `JWT_ACCESS_SECRET`", so production may hold the leaked JWT secret under those names. **That key encrypts every stored Slack token, worker key, squid registration key, AD credential delivery, external API secret and webhook secret.**

Which live values are actually leaked is checked in step 1, not assumed. The podman `build.sh` generates fresh secrets, but `install.sh` once seeded `/etc/b2b` from `server/.env`.

## Rules

- Values in `/etc/b2b/*.env` are **unquoted** (`KEY=value`). A quote becomes part of the value and the API restart-loops.
- New secrets: `openssl rand -hex 32` unless stated. Hex is URL-safe, which matters for database passwords.
- Never paste a secret into a ticket, chat or shell history. Prefix commands with a space if `HISTCONTROL=ignorespace` is set, or edit the files with `sudoedit`.

## 1. Prepare and find what to rotate

```bash
# On your workstation: extract the leaked file from the pre-rewrite backup bundle.
git clone -q ~/Desktop/BT-Projects/Banihal-Orb-pre-rewrite-2026-12-24.bundle /tmp/leakcheck
git -C /tmp/leakcheck show 156fefe:server/.env.bak-20260907-112932 > /tmp/leaked.env
chmod 600 /tmp/leaked.env
scp /tmp/leaked.env prod-host:/tmp/leaked.env      # it holds the same secrets the host does

# On the production host:
sudo ./deploy/podman/backup.sh
sudo ./deploy/podman/check-leaked-secrets.sh /tmp/leaked.env
```

Every line marked `LEAKED` must be rotated below. `changed` lines are already safe. The exit code is 1 while anything is still leaked.

## 2. Rotate (only the keys step 1 marked `LEAKED`)

Edit `/etc/b2b/server.env` with `sudoedit` unless a step says otherwise. Nothing takes effect until the restart in step 4.

| Key | Do this | Side effect |
|---|---|---|
| `JWT_ACCESS_SECRET` | new value | everyone is signed out once; external API clients fetch a new token automatically |
| `IMPERSONATION_SECRET` | new value | none (grants live 5 minutes) |
| `SLACK_TOKEN_SECRET` | **step 3, not here** | stored secrets must be re-encrypted |
| `PASSWORD_PEPPER` | new value, then run the SQL below | the admin password-reuse report starts empty and refills as users change passwords |
| `WEBHOOK_HMAC_SECRET` | new value; give it to whoever signs calls to the `/api/external` webhook | their calls fail until they switch |
| `ORB_TOKEN_SECRET` | new value | none (the Orb API is retired) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | generate a pair (below), then delete subscriptions | browsers resubscribe on their next visit, which is automatic since this release |
| `AGENT_CHAT_SECRET` / `AGENT_COMPLAINTS_SECRET` | agree new values with the agent service's owner and switch both sides together | the AI chat fails until both sides match |
| `SMTP_PASS` | reset the mailbox password (or app password) in Microsoft 365 and revoke the old one | mail fails until the env file is updated |
| `*_DATABASE_URL` password | see "Database passwords" below | brief API outage |
| `JWT_REFRESH_SECRET` | delete the line; the code does not use it | none |

```bash
PGUSER=$(sudo awk -F= '/^POSTGRES_USER=/{print $2}' /etc/b2b/postgres.env)

# PASSWORD_PEPPER: old fingerprints can never match the new pepper.
sudo podman exec -i b2b-postgres psql -U "$PGUSER" -d b2b -c 'UPDATE "User" SET "passwordFingerprint" = NULL;'

# VAPID: generate inside the API image (web-push is a dependency), copy both lines into server.env.
sudo podman run --rm localhost/b2b-api:latest node -e \
  "const k=require('web-push').generateVAPIDKeys();console.log('VAPID_PUBLIC_KEY='+k.publicKey+'\nVAPID_PRIVATE_KEY='+k.privateKey)"
sudo podman exec -i b2b-postgres psql -U "$PGUSER" -d b2b -c 'DELETE FROM "PushSubscription";'
```

### Database passwords

The local stores share one role. The admin ticket store (`ADMIN_TICKETING_DATABASE_URL`) is on a **remote host**: rotate its password there with that host's owner, then update only that URL.

```bash
NEWPW=$(openssl rand -hex 24)
sudo podman exec -i b2b-postgres psql -U "$PGUSER" -d postgres -c "ALTER ROLE \"$PGUSER\" WITH PASSWORD '$NEWPW';"
# Then, with sudoedit:
#   /etc/b2b/postgres.env : POSTGRES_PASSWORD=<NEWPW>
#   /etc/b2b/server.env   : replace the password in DATABASE_URL, CHAT_DATABASE_URL,
#                           TICKETING_DATABASE_URL, TICKET_DATABASE_URL
unset NEWPW
```

## 3. Re-encrypt stored secrets (`SLACK_TOKEN_SECRET`)

Do this if step 1 marked `SLACK_TOKEN_SECRET` as leaked. If you skip it, every Slack bot, worker, squid proxy, AD delivery, external API key and webhook stops decrypting. The API must be **stopped** while it runs.

```bash
OLD=$(sudo awk -F= '/^SLACK_TOKEN_SECRET=/{print substr($0, index($0,"=")+1)}' /etc/b2b/server.env)
NEW=$(openssl rand -hex 32)
sudo systemctl stop b2b-api

# Dry run: counts per column, nothing written. Expect "unreadable 0".
sudo podman run --rm --network b2b --env-file /etc/b2b/server.env -e NODE_ENV=production \
  -e OLD_SLACK_TOKEN_SECRET="$OLD" -e SLACK_TOKEN_SECRET="$NEW" \
  localhost/b2b-api:latest node dist/scripts/rotateEncryptionKey.js

# Apply.
sudo podman run --rm --network b2b --env-file /etc/b2b/server.env -e NODE_ENV=production \
  -e OLD_SLACK_TOKEN_SECRET="$OLD" -e SLACK_TOKEN_SECRET="$NEW" \
  localhost/b2b-api:latest node dist/scripts/rotateEncryptionKey.js --apply --yes
```

Now put `NEW` into `server.env` as `SLACK_TOKEN_SECRET` (`sudoedit`), then `unset OLD NEW`.

The script is safe to re-run: values already on the new key are skipped. If it reports `unreadable` rows, those were already broken before the rotation; note their ids and re-enter those secrets in the admin UI. The image must be a build that contains `dist/scripts/rotateEncryptionKey.js`; if `node` reports the module missing, deploy this release first (step 5.2) and come back.

## 4. Restart and verify

```bash
sudo systemctl restart b2b-api b2b-web
sudo podman exec b2b-api curl -fsS http://127.0.0.1:3001/health   # the API is not published to the host
sudo ./deploy/podman/check-leaked-secrets.sh /tmp/leaked.env   # must end with ✅
```

Then check by hand:
- sign in, including an MFA code by email
- trigger a notification and see the push arrive (after re-enabling notifications in the browser)
- a password-reset email arrives
- a Slack bot action works and the AI chat answers
- an external API client can get a token

**Bare-metal host:** if `/opt/B2B-Site` (`b2b.service`) still runs anywhere, run the same check with `/opt/B2B-Site/server/.env` and either rotate it the same way or shut it down.

Finally `shred -u /tmp/leaked.env` on both machines, and `rm -rf /tmp/leakcheck`.

## 5. Publish the clean history (only after step 4 is ✅)

1. **Commit** the security changes to `main`.
2. **Force-push** the rewritten history. This triggers the production deploy; `build.sh` runs `provision.sh`, which adds `Projects.ownerCustomerId` before the API restarts.
   ```bash
   git push --force-with-lease=main:156fefe origin main
   ```
3. **Give existing projects their owners.** Run the dry run, read it, then apply:
   ```bash
   sudo podman run --rm --network b2b --env-file /etc/b2b/server.env -e NODE_ENV=production \
     localhost/b2b-api:latest node dist/scripts/backfillProjectOwners.js            # then: --apply --yes
   ```
4. **Delete the Dependabot branches.** They're built on the old history, and Dependabot recreates them from the new `main`:
   ```bash
   git push origin --delete dependabot/npm_and_yarn/client/client-patch-minor-39f750ef3f \
     dependabot/npm_and_yarn/server/server-patch-minor-20f67e376e \
     dependabot/npm_and_yarn/server/types/node-26.6.12
   ```
5. **Pull-request refs:** the 38 `refs/pull/*` refs cannot be deleted by repository owners. Ask GitHub Support to remove them and any cached views. Follow GitHub's "Removing sensitive data from a repository" guide, quote the commits that contain the file (first added in `e7e250b`, through `156fefe`), and say the secrets are already rotated.
6. **Collaborators** must re-clone, or `git fetch && git reset --hard origin/main` on a clean tree. Anyone who pushes an old branch re-introduces the file.
7. **Delete the backup bundle** `Banihal-Orb-pre-rewrite-2026-12-24.bundle` once you are satisfied; it contains the leaked file.

## Afterwards

- `server/.env*` backups and `*.bak` files are now gitignored. Keep env backups in the same protected place as `/etc/b2b`, never in a working tree.
- Rotate on a schedule, not only after an incident: this runbook works for any planned rotation, with step 1 replaced by "rotate everything".
