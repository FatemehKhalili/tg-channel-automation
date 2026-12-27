#!/usr/bin/env bash
# Cron wrapper for a server without sudo (code in this checkout, Node in ~/node).
# Cron calls it every hour; it only runs channel-reader at 02, 08, 14, 20 Tehran time,
# so the server's own time zone does not matter. Pass --now to run at once.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/node/bin:$PATH"
if [ "${1:-}" != "--now" ]; then
  case "$(TZ=Asia/Tehran date +%H)" in 02|08|14|20) ;; *) exit 0 ;; esac
fi
mkdir -p logs
exec 9>logs/.pipeline.lock
flock -w 900 9
echo "=== $(date -u +%FT%TZ) cron run" >> logs/cron-channel-reader.log
npm run --silent agent:reader >> logs/cron-channel-reader.log 2>&1 || true
# konkur_in and Mrkonkori with the user account; does nothing until an account is configured
exec npm run --silent agent:user-reader >> logs/cron-user-reader.log 2>&1
