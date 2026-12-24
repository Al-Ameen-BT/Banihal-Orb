#!/usr/bin/env bash
# ============================================================================
# update.sh — zero-data-loss production update for BanihalOrb Podman Quadlets.
#
#   sudo ./deploy/podman/update.sh [--pull] [--skip-backup]
#
# Workflow:
#   1. Pre-flight checks (root, podman, running postgres/redis) + tag rollback images
#   2. Full backup BEFORE any unit/DB/container change:
#        - PostgreSQL pg_dumpall + per-DB custom dumps (b2b, b2b_chat, b2b_ticketing, b2b_ticket, b2b_ticketing_admin)
#        - Podman volume `b2b-uploads` archive
#        - `/etc/b2b/*.env`, `/etc/b2b/nginx/`, and `/etc/containers/systemd/b2b-*`
#   3. Optional `git pull --ff-only` (with `--pull`)
#   4. Update Quadlet units + nginx config (`install.sh` + `systemctl daemon-reload`)
#   5. Build new `b2b-api` / `b2b-web` images & apply idempotent DB migrations (`build.sh`)
#   6. Rotate JWT_ACCESS_SECRET, IMPERSONATION_SECRET and the VAPID key pair in /etc/b2b/server.env
#        (old values are in the phase-2 backup). Users stay signed in: refresh tokens are DB rows.
#   7. Open a maintenance window (users see the maintenance page; see maintenance.sh), then
#      restart app & nginx Quadlets (`b2b-api`, `b2b-web`, `b2b-nginx`) without touching Postgres/Redis
#   8. Verify container healthchecks and live application endpoints (/health, /login, /manifest.webmanifest),
#      through the maintenance bypass, drop push subscriptions made with the old VAPID key
#      (browsers resubscribe on next visit), then close the window. A failed update leaves it open.
# ============================================================================
set -euo pipefail

if [ "$EUID" -ne 0 ]; then
    echo "🔒 This script must be run with sudo or as root."
    exit 1
fi

DO_PULL=0
SKIP_BACKUP=0
for arg in "$@"; do
    case "$arg" in
        --pull)        DO_PULL=1 ;;
        --skip-backup) SKIP_BACKUP=1 ;;
        -h|--help)
            sed -n '2,23p' "${BASH_SOURCE[0]}"
            exit 0
            ;;
        *)
            echo "❌ Unknown option: $arg"
            exit 1
            ;;
    esac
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
log "📦 Phase 4/7 — updating Quadlet units and nginx config"
"$ROOT/deploy/podman/install.sh"

# ── 5. Build images & run idempotent DB provisioning ─────────────────────────
log "🏗️  Phase 5/7 — building images and applying idempotent DB migrations"
"$ROOT/deploy/podman/build.sh"

# ── 6. Rotate session-signing and Web Push keys ──────────────────────────────
log "🔑 Phase 6/7 — rotating JWT, impersonation and VAPID keys"
# shellcheck source=build.sh
source "$ROOT/deploy/podman/build.sh"   # helpers only: env_get, env_set, gen32
SERVER_ENV=/etc/b2b/server.env
# Keys that fall back to JWT_ACCESS_SECRET when unset would silently change with it
# (and make encrypted columns unreadable), so refuse to rotate unless they are set.
for k in SLACK_TOKEN_SECRET PASSWORD_PEPPER WEBHOOK_HMAC_SECRET ORB_TOKEN_SECRET; do
    [ -n "$(env_get "$SERVER_ENV" "$k")" ] || fail "$k is empty in $SERVER_ENV; set it before rotating JWT_ACCESS_SECRET"
done
VAPID_OUT="$(podman run --rm localhost/b2b-api:latest \
    node -e 'const k=require("web-push").generateVAPIDKeys();console.log(k.publicKey,k.privateKey)')"
read -r VAPID_PUB VAPID_PRIV <<<"$VAPID_OUT"
[ -n "$VAPID_PUB" ] && [ -n "$VAPID_PRIV" ] || fail "VAPID key generation produced nothing"
env_set "$SERVER_ENV" JWT_ACCESS_SECRET    "$(gen32)"
env_set "$SERVER_ENV" IMPERSONATION_SECRET "$(gen32)"
env_set "$SERVER_ENV" VAPID_PUBLIC_KEY     "$VAPID_PUB"
env_set "$SERVER_ENV" VAPID_PRIVATE_KEY    "$VAPID_PRIV"
unset VAPID_OUT VAPID_PRIV
PGUSER_B2B="$(env_get /etc/b2b/postgres.env POSTGRES_USER)"
# DB clock, so the cutoff below doesn't depend on host/DB clock skew.
ROTATED_AT="$(podman exec b2b-postgres psql -U "${PGUSER_B2B:-postgres}" -d b2b -tAc 'SELECT now()')"
pass "Rotated JWT_ACCESS_SECRET, IMPERSONATION_SECRET, VAPID key pair (values not shown)"

# ── 7. Restart Application & Nginx Quadlets (Postgres/Redis untouched) ───────
log "🔄 Phase 7/7 — maintenance window + restarting application & nginx Quadlets (databases stay online)"
MAINT="$ROOT/deploy/podman/maintenance.sh"
if "$MAINT" status >/dev/null; then
    MAINT_OPENED=0   # an admin opened this window; they close it
    pass "Maintenance window already open; it stays open after the update"
else
    MAINT_OPENED=1
    "$MAINT" on >/dev/null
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

systemctl start b2b-uploads-volume b2b-app-pod || {
    journalctl -u b2b-uploads-volume -u b2b-app-pod -n 30 --no-pager >&2 || true
    fail "Failed to start b2b-uploads-volume / b2b-app-pod"
}
restart_unit b2b-api
restart_unit b2b-web

systemctl start b2b-nginx-pod || {
    journalctl -u b2b-nginx-pod -n 30 --no-pager >&2 || true
    fail "Failed to start b2b-nginx-pod"
}
restart_unit b2b-nginx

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

wait_healthy b2b-api   60
wait_healthy b2b-web   60
wait_healthy b2b-nginx 30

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

# Subscriptions not re-sent since the rotation are bound to the old VAPID key and
# can never deliver; the upsert refreshes lastUsedAt, so resubscribed ones survive.
DROPPED="$(podman exec b2b-postgres psql -U "${PGUSER_B2B:-postgres}" -d b2b -v ON_ERROR_STOP=1 -tAc \
    "WITH d AS (DELETE FROM \"PushSubscription\" WHERE \"lastUsedAt\" < '$ROTATED_AT'::timestamptz RETURNING 1) SELECT count(*) FROM d")" \
    || { warn "Could not clear old push subscriptions; pushes to them will fail until the browser reopens the app"; DROPPED="?"; }
pass "Dropped $DROPPED push subscription(s) made with the old VAPID key"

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
   • Keys rotated    : JWT_ACCESS_SECRET, IMPERSONATION_SECRET, VAPID pair
                       (rollback images work with the new keys; old values are in the backup's env copy)
EOF
