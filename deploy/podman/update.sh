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
#   6. Restart app & nginx Quadlets (`b2b-api`, `b2b-web`, `b2b-nginx`) without touching Postgres/Redis
#   7. Verify container healthchecks and live application endpoints (/health, /login, /manifest.webmanifest)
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
            sed -n '2,18p' "${BASH_SOURCE[0]}"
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
log "🔎 Phase 1/6 — pre-flight checks & rollback snapshot"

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
    log "💾 Phase 2/6 — creating & verifying full backup before update"
    BACKUP_ROOT="$BACKUP_ROOT" "$ROOT/deploy/podman/backup.sh"
    LATEST_BACKUP="$(ls -1dt "$BACKUP_ROOT"/*/ 2>/dev/null | head -n 1 || true)"
    [ -n "$LATEST_BACKUP" ] && BACKUP_DIR="${LATEST_BACKUP%/}"
else
    warn "Phase 2/6 skipped (--skip-backup)"
fi

# ── 3. Optional git pull ─────────────────────────────────────────────────────
if [ "$DO_PULL" -eq 1 ]; then
    log "⬇️  Phase 3/6 — pulling latest code from git"
    git -C "$ROOT" pull --ff-only
    pass "Repository updated to $(git -C "$ROOT" rev-parse --short HEAD)"
else
    log "⏭️  Phase 3/6 — skipping git pull (pass --pull to pull before building)"
fi

# ── 4. Update Quadlet units & nginx config ───────────────────────────────────
log "📦 Phase 4/6 — updating Quadlet units and nginx config"
"$ROOT/deploy/podman/install.sh"

# ── 5. Build images & run idempotent DB provisioning ─────────────────────────
log "🏗️  Phase 5/6 — building images and applying idempotent DB migrations"
"$ROOT/deploy/podman/build.sh"

# ── 6. Restart Application & Nginx Quadlets (Postgres/Redis untouched) ───────
log "🔄 Phase 6/6 — restarting application & nginx Quadlets (databases stay online)"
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
    code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 "$url" || echo '000')"
    if [ "$code" = "$expected" ]; then
        pass "$label -> HTTP $code"
    else
        fail "$label ($url) returned HTTP $code (expected $expected). Check logs: sudo journalctl -u b2b-api -u b2b-web -u b2b-nginx -n 40 --no-pager"
    fi
}

verify_url "https://localhost/health"               "API & DB health (/health)" 200
verify_url "https://localhost/login"                "Web login page (/login)"   200
verify_url "https://localhost/manifest.webmanifest" "PWA manifest"              200

HEALTH_JSON="$(curl -fsSk --max-time 10 https://localhost/health)"
echo "  🩺 Health payload: $HEALTH_JSON"

cat <<EOF

✅ Update complete!
   • Backup saved at : ${BACKUP_DIR}
   • Rollback images : localhost/b2b-api:${ROLLBACK_TAG}, localhost/b2b-web:${ROLLBACK_TAG}
   • Quick rollback  :
       sudo podman tag localhost/b2b-api:${ROLLBACK_TAG} localhost/b2b-api:latest
       sudo podman tag localhost/b2b-web:${ROLLBACK_TAG} localhost/b2b-web:latest
       sudo systemctl restart b2b-api b2b-web
EOF
