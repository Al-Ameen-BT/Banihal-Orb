#!/usr/bin/env bash
# ============================================================================
# maintenance.sh — open or close a BanihalOrb maintenance window.
#
#   sudo ./deploy/podman/maintenance.sh on       # every request gets the maintenance page (HTTP 503)
#   sudo ./deploy/podman/maintenance.sh off      # reopen the app
#   sudo ./deploy/podman/maintenance.sh status   # on/off (exit 0 = on, 1 = off)
#   sudo ./deploy/podman/maintenance.sh token    # print the bypass token (while on)
#
# While on, requests carrying the bypass token still reach the app, so you can
# check it before reopening:
#   curl -sk -H "X-Maintenance-Bypass: <token>" https://<host>/health
#   browser: add the cookie  b2b_maint_bypass=<token>  for the site (DevTools → Application → Cookies)
# API callers get JSON {"code":"MAINTENANCE"} and every response carries Retry-After.
# Even when off, nginx shows the same page while the app itself is down (502/504).
#
# A planned window: announce it first from the admin dashboard (Platform
# Announcements, with an expiry), then either run this by hand or schedule the update:
#   sudo systemd-run --unit=b2b-update --on-calendar='2026-12-28 22:00' "$PWD/deploy/podman/update.sh"
# update.sh opens a window around its restarts on its own, and leaves one you
# opened yourself open.
# ============================================================================
set -euo pipefail

[ "$EUID" -eq 0 ] || { echo "🔒 This script must be run with sudo or as root."; exit 1; }

DIR="${MAINT_DIR:-/etc/b2b/nginx/maintenance}"   # bind-mounted into b2b-nginx at /etc/nginx/maintenance
FLAG="$DIR/active.conf"

token() { sed -n 's/^if (\$http_x_maintenance_bypass = "\([0-9a-f]*\)").*/\1/p' "$FLAG" 2>/dev/null | head -n 1; }

reload_nginx() {
    if [ "$(podman inspect -f '{{.State.Running}}' b2b-nginx 2>/dev/null)" != true ]; then
        echo "  ℹ️  b2b-nginx is not running; it applies this when it starts"
        return 0
    fi
    local out
    out="$(podman exec b2b-nginx nginx -t 2>&1)" || { echo "$out" >&2; return 1; }
    podman exec b2b-nginx nginx -s reload 2>/dev/null || return 1
    sleep 1   # old workers finish in-flight requests on the previous config first
    if [ -f "$FLAG" ] && ! podman exec b2b-nginx test -f /etc/nginx/maintenance/active.conf; then
        echo "  ⚠️  the running b2b-nginx predates the maintenance mount; apply it with: sudo systemctl restart b2b-nginx"
    fi
}

case "${1:-}" in
    on)
        if [ -z "$(token)" ]; then
            mkdir -p "$DIR"
            t="$(openssl rand -hex 16)"
            (umask 077; cat > "$FLAG.tmp" <<EOF
# Written by deploy/podman/maintenance.sh; remove with \`maintenance.sh off\`.
set \$b2b_maint 1;
if (\$http_x_maintenance_bypass = "$t") { set \$b2b_maint 0; }
if (\$cookie_b2b_maint_bypass = "$t") { set \$b2b_maint 0; }
if (\$b2b_maint) { return 503; }
EOF
            )
            mv "$FLAG.tmp" "$FLAG"
        fi
        if ! reload_nginx; then
            rm -f "$FLAG"; reload_nginx || true
            echo "❌ nginx rejected the maintenance config; maintenance is OFF" >&2
            exit 1
        fi
        echo "🚧 Maintenance ON — users see the maintenance page."
        echo "   Bypass to test: header X-Maintenance-Bypass or cookie b2b_maint_bypass = $(token)"
        ;;
    off)
        rm -f "$FLAG"
        reload_nginx
        echo "✅ Maintenance OFF — the app is open."
        ;;
    status)
        if [ -n "$(token)" ]; then echo "on"; else echo "off"; exit 1; fi
        ;;
    token)
        t="$(token)"; [ -n "$t" ] || { echo "maintenance is off" >&2; exit 1; }
        echo "$t"
        ;;
    *)
        sed -n '2,22p' "${BASH_SOURCE[0]}"
        exit 2
        ;;
esac
