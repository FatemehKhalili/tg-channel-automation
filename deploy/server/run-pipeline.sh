#!/usr/bin/env bash
# Filtering, classification and scoring on the server (no sudo, user crontab).
# cron calls this every hour at minute 15 UTC, which is minute 45 in Tehran:
#   02:45, 08:45, 14:45, 20:45 Tehran  -> post-filter, then scorer without selection (15 minutes after each read)
#   07:45 Tehran                       -> post-classifier (model, once a day), then scorer with the day's selection
#   after the daily selection -> fact-extractor and channel-writer: drafts for the review group
#   every hour, after the above   -> metrics-collector (views, reactions, members) and dashboard-builder
# Review (run-review-bot.sh) and publishing (run-publisher.sh) have their own cron lines.
# bash run-pipeline.sh --now-filter | --now-daily | --now-metrics runs one part at once, whatever the hour.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="$HOME/node/bin:$PATH"
mkdir -p logs
LOG=logs/cron-pipeline.log

case "${1:-}" in
  --now-filter) part=filter ;;
  --now-daily) part=daily ;;
  --now-metrics) part=metrics ;;
  *)
    case "$(TZ=Asia/Tehran date +%H)" in
      02|08|14|20) part=filter ;;
      07) part=daily ;;
      *) part=metrics ;;
    esac ;;
esac

# one run at a time, and never during a reader run
exec 9>logs/.pipeline.lock
flock -w 900 9

echo "=== $(date -u +%FT%TZ) $part" >> "$LOG"
if [ "$part" = filter ]; then
  npm run --silent agent:filter >> "$LOG" 2>&1
  npm run --silent agent:scorer -- --no-select >> "$LOG" 2>&1
elif [ "$part" = daily ]; then
  # if the model fails (free limit reached, network), the scorer still runs on the rule types
  npm run --silent agent:classifier >> "$LOG" 2>&1 || echo "post-classifier failed, scoring with rule types" >> "$LOG"
  npm run --silent agent:scorer >> "$LOG" 2>&1
  # drafts for the day's selection; posts older than 7 days are left alone
  npm run --silent agent:fact-extractor -- --since-days=7 >> "$LOG" 2>&1 || echo "fact-extractor failed" >> "$LOG"
  npm run --silent agent:channel-writer >> "$LOG" 2>&1 || echo "channel-writer failed" >> "$LOG"
  npm run --silent agent:predictor >> "$LOG" 2>&1 || echo "reach-predictor failed" >> "$LOG"
  # daily copy of every tg_ table in backups/, seven days kept (no pg_dump on this server)
  npm run --silent backup >> "$LOG" 2>&1 || echo "backup failed" >> "$LOG"
fi
npm run --silent agent:metrics >> "$LOG" 2>&1 || echo "metrics-collector failed" >> "$LOG"
npm run --silent agent:dashboard >> "$LOG" 2>&1 || echo "dashboard-builder failed" >> "$LOG"
