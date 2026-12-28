#!/usr/bin/env bash
# Review bot on the server (no sudo): cron calls this every 5 minutes.
# - Not running (crash, reboot): starts it.
# - Running on the current code: does nothing.
# - Running on older code (the code was updated since it started): stops it, and the next run starts it on the
#   new code. So after an update no one has to stop the bot by hand.
# The bot must run in one place only: never on the laptop while this is in cron.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/node/bin:$PATH"
mkdir -p logs
LOG=logs/cron-review-bot.log
code_version() { find src config channels prompts package.json -type f -print0 | sort -z | xargs -0 cat | sha1sum | cut -d' ' -f1; }

exec 8>logs/.review-bot.lock
if ! flock -n 8; then
  # a bot is running: is it on the current code?
  if [ "$(cat logs/.review-bot.version 2>/dev/null)" != "$(code_version)" ]; then
    echo "=== $(date -u +%FT%TZ) code changed since the bot started; stopping it, the next run starts the new code" >> "$LOG"
    pkill -u "$(id -u)" -f "agent:review-bot" >> "$LOG" 2>&1 || echo "could not stop the old bot" >> "$LOG"
  fi
  exit 0
fi
code_version > logs/.review-bot.version
echo "=== $(date -u +%FT%TZ) review-bot start" >> "$LOG"
exec npm run --silent agent:review-bot >> "$LOG" 2>&1
