#!/usr/bin/env bash
# Review bot on the server (no sudo): cron calls this every 5 minutes.
# - Not running (crash, reboot, or it stopped itself after a code update): starts it.
# - Running: the lock is held and this exits at once, silently.
# The bot notices a code update by itself (each minute) and exits cleanly; no signal is ever sent, because
# this server does not allow it. Only one bot can run: the second start finds the lock held.
# Never run the bot on the laptop while this is in cron.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/node/bin:$PATH"
mkdir -p logs
exec 8>logs/.review-bot.lock
flock -n 8 || exit 0
echo "=== $(date -u +%FT%TZ) review-bot start" >> logs/cron-review-bot.log
exec npm run --silent agent:review-bot >> logs/cron-review-bot.log 2>&1
