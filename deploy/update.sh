#!/usr/bin/env bash
# Put the latest code from GitHub live. Takes a backup first.
#   sudo /var/www/crawlers-finance-os/deploy/update.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

echo "▶ Backup before updating"
"$APP_DIR/deploy/backup.sh"

echo "▶ Getting the latest code"
git pull --ff-only

echo "▶ Packages, database changes, build"
npm ci
set -a
# shellcheck source=/dev/null
. "$APP_DIR/.env"
set +a
npx prisma migrate deploy
npm run build

echo "▶ Restarting"
pm2 reload finance-os --update-env
pm2 save
echo "✓ Updated to $(git log -1 --format='%h %s')"
