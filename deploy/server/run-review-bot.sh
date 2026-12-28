#!/usr/bin/env bash
# Review bot on the server (no sudo): cron calls this every 5 minutes. If the bot is already running,
# the lock is held and this exits at once; if it stopped (crash, reboot), this starts it again.
# The bot must run in one place only: stop it on the laptop before this is in cron.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/node/bin:$PATH"
mkdir -p logs
exec 8>logs/.review-bot.lock
flock -n 8 || exit 0
echo "=== $(date -u +%FT%TZ) review-bot start" >> logs/cron-review-bot.log
exec npm run --silent agent:review-bot >> logs/cron-review-bot.log 2>&1
