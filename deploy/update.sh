#!/usr/bin/env bash
# Put the latest code from GitHub live. Takes a backup first.
#   sudo /var/www/crawlers-finance-os/deploy/update.sh
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

# Install exactly what package-lock.json lists. A lock file written on a Mac can
# miss Linux-only optional packages, which makes `npm ci` refuse; then fall back
# to `npm install` and put the lock file back so `git pull` stays clean.
install_packages() {
  if ! npm ci --no-audit --no-fund; then
    echo "npm ci refused the lock file (made on another OS) — using npm install instead."
    npm install --no-audit --no-fund
    git checkout -- package-lock.json 2>/dev/null || true
  fi
}

echo "▶ Backup before updating"
"$APP_DIR/deploy/backup.sh"

echo "▶ Getting the latest code"
git pull --ff-only

echo "▶ Packages, database changes, build"
install_packages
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
