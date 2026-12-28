#!/usr/bin/env bash
# Publisher on the server: cron calls this every 15 minutes. It posts one approved draft per channel in each
# charter slot (Tehran time). With TELEGRAM_PUBLISH_CHAT_ID in .env everything goes to the test channel;
# real channels stay closed unless PUBLISH_TO_REAL_CHANNELS=yes is in .env.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/node/bin:$PATH"
mkdir -p logs
exec 7>logs/.publisher.lock
flock -n 7 || exit 0
npm run --silent agent:publisher >> logs/cron-publisher.log 2>&1
