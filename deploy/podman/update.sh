#!/usr/bin/env bash
# ============================================================================
# update.sh — zero-data-loss production update for BanihalOrb Podman Quadlets.
#
#   sudo ./deploy/podman/update.sh [--pull] [--skip-backup] [--tag <sha>] [--rotate-vapid]
#   (--tag names the image build; CI passes the commit sha. Default: git HEAD.)
#
# Workflow:
#   1. Pre-flight checks (root, podman, running postgres/redis) + tag rollback images
#   2. Full backup BEFORE any unit/DB/container change:
#        - PostgreSQL pg_dumpall + per-DB custom dumps (b2b, b2b_chat, b2b_ticketing, b2b_ticket, b2b_ticketing_admin)
#        - Podman volume `b2b-uploads` archive
#        - `/etc/b2b/*.env`, `/etc/b2b/nginx/`, and `/etc/containers/systemd/b2b-*`
#   3. Optional `git pull --ff-only` (with `--pull`)
#   4. Test the new nginx config in a throwaway container (stop here if invalid), then
#      update Quadlet units + nginx config (`install.sh` + `systemctl daemon-reload`)
#   5. Build new `b2b-api` / `b2b-web` images & apply idempotent DB migrations (`build.sh`)
#   6. Rotate JWT_ACCESS_SECRET, IMPERSONATION_SECRET (+ the VAPID pair only with --rotate-vapid) in /etc/b2b/server.env
#        (old values are in the phase-2 backup). Users stay signed in: refresh tokens are DB rows.
#   7. Open a maintenance window (users see the maintenance page; see maintenance.sh).
#      nginx is RELOADED in place (no restart, no dropped connections); only when its
#      Quadlet unit changed is the b2b-nginx POD restarted. Then restart `b2b-api` and
#      `b2b-web` without touching Postgres/Redis. nginx never depends on the app being up.
#   8. Verify container healthchecks and live application endpoints (/health, /login, /manifest.webmanifest),
#      through the maintenance bypass (after --rotate-vapid: drop subscriptions made with the old
#      VAPID key; browsers resubscribe on next visit), then close the window. Failure leaves it open.
# ============================================================================
set -euo pipefail

if [ "$EUID" -ne 0 ]; then
    echo "🔒 This script must be run with sudo or as root."
    exit 1
fi

DO_PULL=0
SKIP_BACKUP=0
TAG=""
ROTATE_VAPID=0
while [ $# -gt 0 ]; do
    case "$1" in
        --pull)        DO_PULL=1 ;;
        --skip-backup) SKIP_BACKUP=1 ;;
        --rotate-vapid) ROTATE_VAPID=1 ;;
        --tag)         shift; TAG="${1:-}"; [ -n "$TAG" ] || { echo "❌ --tag needs a value"; exit 1; } ;;
        -h|--help)
            sed -n '2,27p' "${BASH_SOURCE[0]}"
            exit 0
            ;;
        *)
            echo "❌ Unknown option: $1"
            exit 1
            ;;
    esac
    shift
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TS="$(date +%Y%m%d-%H%M%S)"
BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/b2b}"
BACKUP_DIR="$BACKUP_ROOT/$TS"

log()  { printf "\n%s\n" "$*"; }
pass() { printf "  ✅ %s\n" "$*"; }
warn() { printf "  ⚠️  %s\n" "$*"; }
fail() { printf "  ❌ %s\n" "$*" >&2; exit 1; }

# ── 1. Pre-flight & Rollback Tags ────────────────────────────────────────────
log "🔎 Phase 1/7 — pre-flight checks & rollback snapshot"

command -v podman >/dev/null || fail "podman is not installed"
command -v curl   >/dev/null || fail "curl is not installed"
[ -f /etc/b2b/postgres.env ] || fail "/etc/b2b/postgres.env not found — run deploy/podman/build.sh first"

if ! podman ps --format '{{.Names}}' | grep -qx 'b2b-postgres'; then
    fail "b2b-postgres container is not running. Start it with: sudo systemctl start b2b-postgres-pod b2b-postgres"
fi
pass "b2b-postgres is running"

ROLLBACK_TAG="rollback-$TS"
for img in b2b-api b2b-web; do
    if podman image exists "localhost/$img:latest"; then
        podman tag "localhost/$img:latest" "localhost/$img:$ROLLBACK_TAG"
        pass "Tagged localhost/$img:latest -> localhost/$img:$ROLLBACK_TAG"
    fi
done

# ── 2. Full Backup & Verification BEFORE any restarts or migrations ──────────
if [ "$SKIP_BACKUP" -eq 0 ]; then
    log "💾 Phase 2/7 — creating & verifying full backup before update"
    BACKUP_ROOT="$BACKUP_ROOT" "$ROOT/deploy/podman/backup.sh"
    LATEST_BACKUP="$(ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | head -n 1 || true)"
    [ -n "$LATEST_BACKUP" ] && BACKUP_DIR="${LATEST_BACKUP%/}"
else
    warn "Phase 2/7 skipped (--skip-backup)"
fi

# ── 3. Optional git pull ─────────────────────────────────────────────────────
if [ "$DO_PULL" -eq 1 ]; then
    log "⬇️  Phase 3/7 — pulling latest code from git"
    git -C "$ROOT" pull --ff-only
    pass "Repository updated to $(git -C "$ROOT" rev-parse --short HEAD)"
else
    log "⏭️  Phase 3/7 — skipping git pull (pass --pull to pull before building)"
fi

# ── 4. Update Quadlet units & nginx config ───────────────────────────────────
log "📦 Phase 4/7 — testing the new nginx config, then updating Quadlet units and nginx config"
# Test BEFORE install.sh overwrites the live config. Same image as the unit, no network
# (upstreams resolve per request), labels off so the live mounts keep their SELinux labels.
NGINX_IMAGE="$(sed -n 's/^Image=//p' "$ROOT/deploy/podman/b2b-nginx.container" | head -n 1)"
MAINT_MOUNT=()
[ -d /etc/b2b/nginx/maintenance ] && MAINT_MOUNT=(-v /etc/b2b/nginx/maintenance:/etc/nginx/maintenance:ro)
if ! NGINX_TEST="$(podman run --rm --network none --security-opt label=disable --entrypoint nginx \
        -v "$ROOT/deploy/nginx/b2b-site.container.conf:/etc/nginx/conf.d/default.conf:ro" \
        -v /etc/nginx/ssl:/etc/nginx/ssl:ro "${MAINT_MOUNT[@]}" \
        "$NGINX_IMAGE" -t 2>&1)"; then
    echo "$NGINX_TEST" >&2
    fail "The new nginx config is invalid; nothing was changed"
fi
pass "New nginx config passes nginx -t ($NGINX_IMAGE)"

nginx_unit_sum() { cat /etc/containers/systemd/b2b-nginx.container /etc/containers/systemd/b2b-nginx.pod 2>/dev/null | sha256sum; }
NGINX_UNIT_BEFORE="$(nginx_unit_sum)"
"$ROOT/deploy/podman/install.sh"
NGINX_UNIT_CHANGED=0
[ "$(nginx_unit_sum)" = "$NGINX_UNIT_BEFORE" ] || NGINX_UNIT_CHANGED=1

# ── 5. Build images & run idempotent DB provisioning ─────────────────────────
log "🏗️  Phase 5/7 — building images and applying idempotent DB migrations"
"$ROOT/deploy/podman/build.sh" ${TAG:+"$TAG"}

# ── 6. Rotate session-signing and Web Push keys ──────────────────────────────
log "🔑 Phase 6/7 — rotating JWT and impersonation keys$([ "$ROTATE_VAPID" -eq 1 ] && echo ' + VAPID pair')"
# shellcheck source=build.sh
source "$ROOT/deploy/podman/build.sh"   # helpers only: env_get, env_set, gen32
SERVER_ENV=/etc/b2b/server.env
# Keys that fall back to JWT_ACCESS_SECRET when unset would silently change with it
# (and make encrypted columns unreadable), so refuse to rotate unless they are set.
for k in SLACK_TOKEN_SECRET PASSWORD_PEPPER WEBHOOK_HMAC_SECRET ORB_TOKEN_SECRET; do
    [ -n "$(env_get "$SERVER_ENV" "$k")" ] || fail "$k is empty in $SERVER_ENV; set it before rotating JWT_ACCESS_SECRET"
done
env_set "$SERVER_ENV" JWT_ACCESS_SECRET    "$(gen32)"
env_set "$SERVER_ENV" IMPERSONATION_SECRET "$(gen32)"
pass "Rotated JWT_ACCESS_SECRET, IMPERSONATION_SECRET (values not shown)"
# VAPID is NOT rotated by default: a new pair invalidates every push subscription,
# and a browser only resubscribes when its user next opens the app. Rotated on every
# deploy, push was dead for anyone who hadn't visited since. Rotate on a suspected leak.
if [ "$ROTATE_VAPID" -eq 1 ]; then
    VAPID_OUT="$(podman run --rm localhost/b2b-api:latest \
        node -e 'const k=require("web-push").generateVAPIDKeys();console.log(k.publicKey,k.privateKey)')"
    read -r VAPID_PUB VAPID_PRIV <<<"$VAPID_OUT"
    [ -n "$VAPID_PUB" ] && [ -n "$VAPID_PRIV" ] || fail "VAPID key generation produced nothing"
    env_set "$SERVER_ENV" VAPID_PUBLIC_KEY     "$VAPID_PUB"
    env_set "$SERVER_ENV" VAPID_PRIVATE_KEY    "$VAPID_PRIV"
    unset VAPID_OUT VAPID_PRIV
    PGUSER_B2B="$(env_get /etc/b2b/postgres.env POSTGRES_USER)"
    # DB clock, so the cutoff below doesn't depend on host/DB clock skew.
    ROTATED_AT="$(podman exec b2b-postgres psql -U "${PGUSER_B2B:-postgres}" -d b2b -tAc 'SELECT now()')"
    pass "Rotated the VAPID key pair (values not shown)"
fi

# Validate the VAPID pair in server.env with the NEW image, before anything restarts:
# a mismatched or quoted pair makes every push fail with 403 while looking healthy.
# Missing keys only disable push (allowed); an invalid pair stops the update here.
VAPID_RC=0
VAPID_MSG="$(podman run --rm --env-file "$SERVER_ENV" localhost/b2b-api:latest node dist/scripts/checkVapid.js 2>&1)" || VAPID_RC=$?
case "$VAPID_RC" in
    # The script prints its own ✅/⚠️/❌; pass/warn/fail add theirs, so drop the script's.
    0) pass "${VAPID_MSG#✅ }" ;;
    2) warn "${VAPID_MSG#⚠️  } — generate a pair with: sudo $0 --rotate-vapid" ;;
    *) fail "${VAPID_MSG#❌ } (in $SERVER_ENV). Fix it or run with --rotate-vapid; nothing was restarted" ;;
esac

# ── 7. Restart Application & Nginx Quadlets (Postgres/Redis untouched) ───────
log "🔄 Phase 7/7 — maintenance window + restarting application & nginx Quadlets (databases stay online)"
MAINT="$ROOT/deploy/podman/maintenance.sh"
if "$MAINT" status >/dev/null; then
    MAINT_OPENED=0   # an admin opened this window; they close it
    pass "Maintenance window already open; it stays open after the update"
else
    MAINT_OPENED=1
    "$MAINT" on --until '+10 minutes' >/dev/null
    pass "Maintenance window opened"
    trap 'echo "🚧 Maintenance mode is still ON. Fix or roll back, then: sudo $MAINT off" >&2' EXIT
fi
BYPASS=(-H "X-Maintenance-Bypass: $("$MAINT" token)")
restart_unit() {
    local unit="$1"
    if ! systemctl restart "$unit"; then
        echo "❌ Failed to restart $unit — recent journalctl:" >&2
        journalctl -u b2b-uploads-volume -u b2b-app-pod -u b2b-nginx-pod -u "$unit" -n 30 --no-pager >&2 || true
        exit 1
    fi
}

# nginx FIRST, so the maintenance page is live while the app restarts.
if [ "$NGINX_UNIT_CHANGED" -eq 1 ] || [ "$(podman inspect -f '{{.State.Running}}' b2b-nginx 2>/dev/null)" != true ]; then
    # Restart the POD, never the container alone: b2b-nginx is the pod's only container,
    # so stopping it stops the pod and the container's start fails on its dependency.
    restart_unit b2b-nginx-pod
    pass "nginx unit changed or nginx was down: b2b-nginx-pod restarted"
else
    # In place: a failed reload keeps the old workers serving, so this cannot take nginx down.
    NGINX_TEST="$(podman exec b2b-nginx nginx -t 2>&1)" || { echo "$NGINX_TEST" >&2; fail "nginx rejected its config; nothing reloaded"; }
    podman exec b2b-nginx nginx -s reload 2>/dev/null || fail "nginx reload failed"
    pass "nginx reloaded in place (no restart)"
fi

systemctl start b2b-uploads-volume b2b-app-pod || {
    journalctl -u b2b-uploads-volume -u b2b-app-pod -n 30 --no-pager >&2 || true
    fail "Failed to start b2b-uploads-volume / b2b-app-pod"
}
restart_unit b2b-api
restart_unit b2b-web

# Wait for container healthchecks
wait_healthy() {
    local name="$1" max_wait="${2:-60}" elapsed=0 status=""
    while [ "$elapsed" -lt "$max_wait" ]; do
        status="$(podman inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$name" 2>/dev/null || echo 'missing')"
        if [ "$status" = "healthy" ] || [ "$status" = "running" ]; then
            pass "$name is $status"
            return 0
        fi
        sleep 2
        elapsed=$((elapsed + 2))
    done
    fail "$name did not become healthy within ${max_wait}s (last status: $status). Check: sudo journalctl -u $name -n 50 --no-pager"
}

wait_healthy b2b-nginx 30
wait_healthy b2b-api   60
wait_healthy b2b-web   60
podman inspect b2b-nginx --format '{{range .Mounts}}{{.Destination}} {{end}}' | grep -qw /etc/nginx/maintenance \
    || fail "b2b-nginx has no /etc/nginx/maintenance mount, so the maintenance page cannot show. Check $ROOT/deploy/podman/b2b-nginx.container was installed (install.sh)"

# ── Verify live application links ────────────────────────────────────────────
log "🌐 Verifying live application endpoints via nginx (https://localhost)"

verify_url() {
    local url="$1" label="$2" expected="${3:-200}"
    local code
    code="$(curl -sk "${BYPASS[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "$url" || echo '000')"
    if [ "$code" = "$expected" ]; then
        pass "$label -> HTTP $code"
    else
        fail "$label ($url) returned HTTP $code (expected $expected). Check logs: sudo journalctl -u b2b-api -u b2b-web -u b2b-nginx -n 40 --no-pager"
    fi
}

verify_url "https://localhost/health"               "API & DB health (/health)" 200
verify_url "https://localhost/login"                "Web login page (/login)"   200
verify_url "https://localhost/manifest.webmanifest" "PWA manifest"              200

HEALTH_JSON="$(curl -fsSk "${BYPASS[@]}" --max-time 10 https://localhost/health)"
echo "  🩺 Health payload: $HEALTH_JSON"
# /health reports push without gating on it (push is optional); surface it here.
PUSH_STATE="$(grep -o '"push":"[a-z_]*"' <<<"$HEALTH_JSON" | cut -d'"' -f4)"
[ "$PUSH_STATE" = "ok" ] && pass "Web Push: VAPID pair valid" \
    || warn "Web Push is ${PUSH_STATE:-unknown}: see 'journalctl -u b2b-api | grep \"Web Push\"'"

# Subscriptions not re-sent since the rotation are bound to the old VAPID key and
# can never deliver; the upsert refreshes lastUsedAt, so resubscribed ones survive.
if [ "$ROTATE_VAPID" -eq 1 ]; then
    DROPPED="$(podman exec b2b-postgres psql -U "${PGUSER_B2B:-postgres}" -d b2b -v ON_ERROR_STOP=1 -tAc \
        "WITH d AS (DELETE FROM \"PushSubscription\" WHERE \"lastUsedAt\" < '$ROTATED_AT'::timestamptz RETURNING 1) SELECT count(*) FROM d")" \
        || { warn "Could not clear old push subscriptions; pushes to them will fail until the browser reopens the app"; DROPPED="?"; }
    pass "Dropped $DROPPED push subscription(s) made with the old VAPID key"
fi

if [ "$MAINT_OPENED" -eq 1 ]; then
    trap - EXIT
    "$MAINT" off >/dev/null
    pass "Maintenance window closed — the app is open"
else
    warn "Maintenance window is still open (you opened it). Close it with: sudo $MAINT off"
fi

cat <<EOF

✅ Update complete!
   • Backup saved at : ${BACKUP_DIR}
   • Rollback images : localhost/b2b-api:${ROLLBACK_TAG}, localhost/b2b-web:${ROLLBACK_TAG}
   • Quick rollback  :
       sudo podman tag localhost/b2b-api:${ROLLBACK_TAG} localhost/b2b-api:latest
       sudo podman tag localhost/b2b-web:${ROLLBACK_TAG} localhost/b2b-web:latest
       sudo systemctl restart b2b-api b2b-web
   • Keys rotated    : JWT_ACCESS_SECRET, IMPERSONATION_SECRET$([ "$ROTATE_VAPID" -eq 1 ] && echo ', VAPID pair')
                       (rollback images work with the new keys; old values are in the backup's env copy)
EOF
