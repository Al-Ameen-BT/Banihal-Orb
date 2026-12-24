#!/usr/bin/env bash
# check-leaked-secrets.sh — which LIVE secrets still equal the ones leaked in git?
#
#   sudo ./deploy/podman/check-leaked-secrets.sh <leaked.env> [live.env ...]
#
# <leaked.env> is the file that was committed (server/.env.bak-20260907-112932 —
# see docs/security/secret-rotation-2026-12.md for how to extract it from the
# pre-rewrite backup bundle). Live files default to /etc/b2b/server.env and, if
# present, /opt/B2B-Site/server/.env (the bare-metal deploy).
#
# Values are compared by SHA-256 only and never printed. Besides same-name keys it
# checks the keys env.ts told deployments to set to "the CURRENT JWT_ACCESS_SECRET"
# when they stopped falling back to it — those may hold the leaked JWT secret under
# another name.
#
# Exit 0 = nothing leaked is still live; 1 = at least one LEAKED; 2 = usage error.
set -euo pipefail

if [[ $# -lt 1 || ! -r "$1" ]]; then
  echo "usage: $0 <leaked.env> [live.env ...]" >&2
  exit 2
fi
LEAKED="$1"; shift
LIVE=("$@")
if [[ ${#LIVE[@]} -eq 0 ]]; then
  LIVE=(/etc/b2b/server.env)
  [[ -r /opt/B2B-Site/server/.env ]] && LIVE+=(/opt/B2B-Site/server/.env)
fi

# KEY's value from an env file: last assignment wins, optional `export`, surrounding
# quotes stripped (bare-metal .env files quote; /etc/b2b files must not).
value_of() { # $1 file, $2 key
  awk -v k="$2" '
    { sub(/\r$/, "") }
    /^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=/ {
      line = $0; sub(/^[[:space:]]*(export[[:space:]]+)?/, "", line)
      eq = index(line, "="); key = substr(line, 1, eq - 1)
      if (key == k) { v = substr(line, eq + 1); found = 1 }
    }
    END {
      if (!found) exit 1
      if (v ~ /^".*"$/ || v ~ /^\047.*\047$/) v = substr(v, 2, length(v) - 2)
      printf "%s", v
    }' "$1"
}
digest() { printf '%s' "$1" | sha256sum | cut -d' ' -f1; }
# Password part of scheme://user:PASSWORD@host… ("" when there is none). A URL can
# change host or database while keeping a leaked password, so it is checked alone.
url_password() { printf '%s' "$1" | sed -nE 's#^[a-zA-Z][a-zA-Z0-9+.-]*://[^:/@]*:([^@]*)@.*#\1#p'; }

KEYS=$(grep -oE '^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=' "$LEAKED" \
  | sed -E 's/^[[:space:]]*(export[[:space:]]+)?//; s/=$//' | sort -u)
# Keys whose live value may be the leaked JWT secret under another name.
FALLBACK_KEYS="SLACK_TOKEN_SECRET PASSWORD_PEPPER WEBHOOK_HMAC_SECRET ORB_TOKEN_SECRET"

leaked_count=0
report() { # $1 file, $2 live key, $3 leaked key
  local live leaked
  live=$(value_of "$1" "$2") || { printf '  %-28s absent\n' "$2"; return; }
  leaked=$(value_of "$LEAKED" "$3") || return
  [[ -z "$leaked" ]] && return
  if [[ "$(digest "$live")" == "$(digest "$leaked")" ]]; then
    if [[ "$2" == "$3" ]]; then printf '  %-28s LEAKED\n' "$2"; else printf '  %-28s LEAKED (equals leaked %s)\n' "$2" "$3"; fi
    leaked_count=$((leaked_count + 1))
  elif [[ "$2" == "$3" ]]; then
    local lp kp
    lp=$(url_password "$live"); kp=$(url_password "$leaked")
    if [[ -n "$kp" && "$(digest "$lp")" == "$(digest "$kp")" ]]; then
      printf '  %-28s LEAKED (password unchanged)\n' "$2"
      leaked_count=$((leaked_count + 1))
    else
      printf '  %-28s changed\n' "$2"
    fi
  fi
}

for f in "${LIVE[@]}"; do
  if [[ ! -r "$f" ]]; then echo "⚠️  cannot read $f (run with sudo?) — skipped"; continue; fi
  echo "── $f"
  for k in $KEYS; do report "$f" "$k" "$k"; done
  for k in $FALLBACK_KEYS; do report "$f" "$k" JWT_ACCESS_SECRET; done
done

echo
if [[ $leaked_count -gt 0 ]]; then
  echo "❌ $leaked_count live value(s) still equal a leaked secret — rotate them (docs/security/secret-rotation-2026-12.md)."
  exit 1
fi
echo "✅ no live value matches a leaked secret."
