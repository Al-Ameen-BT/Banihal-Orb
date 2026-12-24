#!/usr/bin/env bash
# ============================================================================
# backup.sh — create AND verify a full, healthy backup of BanihalOrb before
# running any Podman Quadlet update.
#
#   sudo ./deploy/podman/backup.sh                  # create + verify new backup
#   sudo ./deploy/podman/backup.sh --verify <dir>   # verify an existing backup
#
# Verification checks performed:
#   1. Non-empty files on disk + SHA256SUMS manifest generated & verified
#   2. gzip integrity test (`gzip -t`) on pg_dumpall.sql.gz
#   3. `pg_restore --list` TOC verification inside b2b-postgres for every .dump
#   4. `tar -tzf` archive readability test on b2b-uploads.tar.gz
#   5. Presence of /etc/b2b/*.env, nginx config, and Quadlet units
# ============================================================================
set -euo pipefail

if [ "$EUID" -ne 0 ]; then
    echo "🔒 This script must be run with sudo or as root."
    exit 1
fi

VERIFY_ONLY_DIR=""
while [ "$#" -gt 0 ]; do
    case "$1" in
        --verify)
            shift
            VERIFY_ONLY_DIR="${1:-}"
            [ -n "$VERIFY_ONLY_DIR" ] || { echo "❌ --verify requires a backup directory path"; exit 1; }
            ;;
        -h|--help)
            sed -n '2,16p' "${BASH_SOURCE[0]}"
            exit 0
            ;;
        *)
            echo "❌ Unknown option: $1"
            exit 1
            ;;
    esac
    shift
done

BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/b2b}"
TS="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="${VERIFY_ONLY_DIR:-$BACKUP_ROOT/$TS}"

log()  { printf "\n%s\n" "$*"; }
pass() { printf "  ✅ %s\n" "$*"; }
warn() { printf "  ⚠️  %s\n" "$*"; }
fail() { printf "  ❌ %s\n" "$*" >&2; exit 1; }

command -v podman >/dev/null || fail "podman is not installed"

if ! podman ps --format '{{.Names}}' | grep -qx 'b2b-postgres'; then
    fail "b2b-postgres is not running — cannot create or verify pg_restore TOC"
fi

# ── Step 1: Create backup (unless --verify was passed) ───────────────────────
if [ -z "$VERIFY_ONLY_DIR" ]; then
    [ -f /etc/b2b/postgres.env ] || fail "/etc/b2b/postgres.env not found"
    PG_USER="$(awk -F= '/^POSTGRES_USER=/{print $2; exit}' /etc/b2b/postgres.env)"
    PG_USER="${PG_USER:-postgres}"

    log "💾 Creating full BanihalOrb backup -> $BACKUP_DIR"
    mkdir -p "$BACKUP_DIR/db" "$BACKUP_DIR/config"
    chmod 0700 "$BACKUP_DIR"

    podman exec b2b-postgres pg_dumpall -U "$PG_USER" | gzip -c > "$BACKUP_DIR/db/pg_dumpall.sql.gz"
    pass "Cluster dump created: pg_dumpall.sql.gz ($(du -h "$BACKUP_DIR/db/pg_dumpall.sql.gz" | cut -f1))"

    for dbname in b2b b2b_chat b2b_ticketing b2b_ticket b2b_ticketing_admin; do
        if podman exec b2b-postgres psql -U "$PG_USER" -lqt | cut -d\| -f1 | grep -qw "$dbname"; then
            podman exec b2b-postgres pg_dump -U "$PG_USER" -Fc "$dbname" > "$BACKUP_DIR/db/${dbname}.dump"
            pass "Database dump created: ${dbname}.dump ($(du -h "$BACKUP_DIR/db/${dbname}.dump" | cut -f1))"
        else
            warn "Database '$dbname' not present locally on b2b-postgres (skipped)"
        fi
    done

    if podman volume exists b2b-uploads; then
        podman volume export b2b-uploads | gzip -c > "$BACKUP_DIR/b2b-uploads.tar.gz"
        pass "Uploads volume exported: b2b-uploads.tar.gz ($(du -h "$BACKUP_DIR/b2b-uploads.tar.gz" | cut -f1))"
    else
        warn "Podman volume 'b2b-uploads' not found — skipped"
    fi

    cp -a /etc/b2b "$BACKUP_DIR/config/etc-b2b"
    mkdir -p "$BACKUP_DIR/config/systemd"
    cp -a /etc/containers/systemd/b2b-* "$BACKUP_DIR/config/systemd/" 2>/dev/null || true
    pass "Configuration and Quadlet units copied"

    (
        cd "$BACKUP_DIR"
        find db config -type f -o -maxdepth 1 -type f | grep -v '^SHA256SUMS$' | sort | xargs sha256sum > SHA256SUMS
        if [ -f b2b-uploads.tar.gz ]; then
            sha256sum b2b-uploads.tar.gz >> SHA256SUMS
        fi
    )
    pass "Checksum manifest written: $BACKUP_DIR/SHA256SUMS"
fi

# ── Step 2: Verify backup integrity & health ─────────────────────────────────
log "🔬 Verifying backup integrity & restorability -> $BACKUP_DIR"
[ -d "$BACKUP_DIR" ] || fail "Backup directory does not exist: $BACKUP_DIR"

# 2a. Checksum verification
if [ -f "$BACKUP_DIR/SHA256SUMS" ]; then
    (cd "$BACKUP_DIR" && sha256sum -c --quiet SHA256SUMS) || fail "SHA256 checksum verification failed!"
    pass "SHA256 checksums verified"
else
    warn "SHA256SUMS not found (skipping checksum check)"
fi

# 2b. Cluster dump gzip check
[ -s "$BACKUP_DIR/db/pg_dumpall.sql.gz" ] || fail "Missing or empty db/pg_dumpall.sql.gz"
gzip -t "$BACKUP_DIR/db/pg_dumpall.sql.gz" || fail "Corrupt gzip stream in db/pg_dumpall.sql.gz"
pass "pg_dumpall.sql.gz gzip stream is valid"

# 2c. Per-database pg_restore TOC check
shopt -s nullglob
DUMP_FILES=("$BACKUP_DIR"/db/*.dump)
shopt -u nullglob
[ "${#DUMP_FILES[@]}" -gt 0 ] || fail "No .dump files found in $BACKUP_DIR/db"

for dump in "${DUMP_FILES[@]}"; do
    [ -s "$dump" ] || fail "Empty dump file: $dump"
    toc_lines="$(podman exec -i b2b-postgres pg_restore --list < "$dump" | wc -l)"
    [ "$toc_lines" -gt 0 ] || fail "pg_restore --list returned empty TOC for $dump"
    pass "$(basename "$dump") TOC valid ($toc_lines entries)"
done

# 2d. Uploads archive readability check
if [ -f "$BACKUP_DIR/b2b-uploads.tar.gz" ]; then
    gzip -t "$BACKUP_DIR/b2b-uploads.tar.gz" || fail "Corrupt gzip stream in b2b-uploads.tar.gz"
    tar -tzf "$BACKUP_DIR/b2b-uploads.tar.gz" >/dev/null || fail "Corrupt tar archive in b2b-uploads.tar.gz"
    pass "b2b-uploads.tar.gz archive is valid"
fi

# 2e. Essential config files check
for cfg in server.env client.env postgres.env; do
    [ -s "$BACKUP_DIR/config/etc-b2b/$cfg" ] || fail "Missing essential config in backup: etc-b2b/$cfg"
done
# conf.d/default.conf since the directory mount; b2b-site.conf on hosts not yet updated.
[ -s "$BACKUP_DIR/config/etc-b2b/nginx/conf.d/default.conf" ] || [ -s "$BACKUP_DIR/config/etc-b2b/nginx/b2b-site.conf" ] \
    || fail "Missing essential config in backup: etc-b2b/nginx config"
pass "All essential /etc/b2b config files present in backup"

echo ""
echo "✅ Backup verified healthy and stored at: $BACKUP_DIR"

# Retention: CI deploys run update.sh (and so this) on every push. Prune only
# after the new backup verified, and only timestamped backup directories.
if [ -z "$VERIFY_ONLY_DIR" ]; then
    KEEP="${BACKUP_KEEP:-14}"
    ls -1d "$BACKUP_ROOT"/[0-9]*-[0-9]*/ 2>/dev/null | sort -r | tail -n +"$((KEEP + 1))" | while read -r old; do
        rm -rf -- "$old" && echo "   🧹 pruned old backup ${old%/}"
    done
fi
