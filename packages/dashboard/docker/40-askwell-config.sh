#!/bin/sh
# Write config.json for team mode from ASKWELL_API_BASE at container start (spec §12.2), so one image works for
# every team. nginx serves it from /tmp because the html folder is read-only for the unprivileged user.
set -eu
api="${ASKWELL_API_BASE:-}"
# http:// only for this computer: compare the whole host (with an optional port), not a prefix.
host="${api#http://}"
host="${host%%[/?#]*}"
case "$api" in
  https://*) ;;
  http://*)
    case "$host" in
      localhost|localhost:*|127.0.0.1|127.0.0.1:*|'[::1]'|'[::1]':*) ;;
      *) echo "askwell-dashboard: ASKWELL_API_BASE must be https:// (http:// only for localhost; got '${api}')." >&2; exit 1 ;;
    esac ;;
  *) echo "askwell-dashboard: set ASKWELL_API_BASE to the team server's https:// URL (got '${api}')." >&2; exit 1 ;;
esac
case "$api" in
  *'"'*|*'\'*|*' '*|*[[:cntrl:]]*) echo "askwell-dashboard: ASKWELL_API_BASE must not contain quotes, backslashes, spaces or control characters." >&2; exit 1 ;;
esac
api="${api%/}"
mkdir -p /tmp/askwell
printf '{"mode":"team","apiBase":"%s"}\n' "$api" > /tmp/askwell/config.json
echo "askwell-dashboard: team server is $api"
