#!/usr/bin/env bash
# Nightly backup: the whole database + uploaded bills, kept 30 days.
# Run by cron at 2:30 am (set up by setup-server.sh). Run by hand any time:
#   sudo /var/www/crawlers-finance-os/deploy/backup.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
set -a
# shellcheck source=/dev/null
. "$APP_DIR/.env"
set +a
OUT="/var/lib/crawlers-finance/backups"
STAMP="$(date +%Y-%m-%d_%H%M)"
mkdir -p "$OUT"
umask 077

pg_dump --format=custom --no-owner "${DATABASE_URL%%\?*}" > "$OUT/db_$STAMP.dump"
tar -czf "$OUT/bills_$STAMP.tar.gz" -C "$(dirname "$STORAGE_DIR")" "$(basename "$STORAGE_DIR")"

# keep 30 days
find "$OUT" -name 'db_*.dump' -mtime +30 -delete
find "$OUT" -name 'bills_*.tar.gz' -mtime +30 -delete
echo "$(date '+%F %T') backup ok: db_$STAMP.dump ($(du -h "$OUT/db_$STAMP.dump" | cut -f1))"

# Restore (only if ever needed — overwrites the database):
#   pg_restore --clean --no-owner -d "postgresql://..." db_YYYY-MM-DD_HHMM.dump
