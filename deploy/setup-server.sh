#!/usr/bin/env bash
# One-time setup of Finance OS on an Ubuntu VPS that already runs other sites.
# It only ADDS things (a database, a folder, one Nginx site, one PM2 app);
# it does not change your other websites.
#
#   sudo bash deploy/setup-server.sh <subdomain> <email-for-ssl-notices> [port]
#   e.g. sudo bash deploy/setup-server.sh finance.example.com you@example.com 3005
#
# Run it from inside the cloned project folder (/var/www/crawlers-finance-os).
set -euo pipefail

DOMAIN="${1:?Usage: sudo bash deploy/setup-server.sh <subdomain> <email> [port]}"
CERT_EMAIL="${2:?Give an email for SSL certificate notices}"
PORT="${3:-3005}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="/var/lib/crawlers-finance"          # uploaded bills + backups live here, outside the code
DB_NAME="crawlers_finance"
DB_USER="cfo_app"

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

say() { printf "\n\033[1;35m▶ %s\033[0m\n" "$*"; }
[ "$(id -u)" = 0 ] || { echo "Run with sudo (or as root)."; exit 1; }

say "Checking the port $PORT is free"
ALREADY_OURS=""
command -v pm2 >/dev/null && pm2 describe finance-os >/dev/null 2>&1 && ALREADY_OURS=1   # re-running the setup
if [ -z "$ALREADY_OURS" ] && grep -q LISTEN <<<"$(ss -ltn "( sport = :$PORT )")"; then
  echo "Port $PORT is already used by another app. Re-run with a different port, e.g. 3007."; exit 1
fi

say "Checking memory (the build needs about 2 GB)"
FREE_MB=$(free -m | awk '/^Mem:/{print $7}')
SWAP_MB=$(free -m | awk '/^Swap:/{print $2}')
if [ "$FREE_MB" -lt 1500 ] && [ "$SWAP_MB" -lt 1024 ]; then
  echo "Only ${FREE_MB} MB free and no swap — adding a 2 GB swap file so the build doesn't crash."
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

say "Node.js (need 20 or newer)"
NODE_MAJOR="$(node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')"
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Node.js is missing or older than 20. Your other apps may depend on the current version —"
  echo "tell Claude the output of 'node -v' before upgrading it."; exit 1
fi
node -v
command -v pm2 >/dev/null || npm install -g pm2

say "PostgreSQL"
if ! command -v psql >/dev/null; then
  apt-get update && apt-get install -y postgresql postgresql-contrib
fi
systemctl enable --now postgresql

ENV_FILE="$APP_DIR/.env"
if [ -f "$ENV_FILE" ]; then
  echo ".env already exists — keeping it (database and secrets unchanged)."
else
  say "Creating the database and secrets"
  DB_PASS="$(openssl rand -hex 24)"
  if grep -q 1 <<<"$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DB_USER'")"; then
    sudo -u postgres psql -qc "ALTER ROLE $DB_USER WITH LOGIN PASSWORD '$DB_PASS'"
  else
    sudo -u postgres psql -qc "CREATE ROLE $DB_USER WITH LOGIN PASSWORD '$DB_PASS'"
  fi
  grep -q 1 <<<"$(sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'")" \
    || sudo -u postgres psql -qc "CREATE DATABASE $DB_NAME OWNER $DB_USER"
  umask 077
  cat > "$ENV_FILE" <<EOF
DATABASE_URL="postgresql://$DB_USER:$DB_PASS@127.0.0.1:5432/$DB_NAME?schema=public"
AUTH_SECRET="$(openssl rand -base64 48 | tr -d '\n')"
SETUP_TOKEN="$(openssl rand -hex 16)"
STORAGE_DIR="$DATA_DIR/storage"
NODE_ENV=production
PORT=$PORT
EOF
  echo "Saved $ENV_FILE (only root can read it)."
fi
mkdir -p "$DATA_DIR/storage" "$DATA_DIR/backups"
chmod 700 "$DATA_DIR"

say "Installing packages and building (takes a few minutes)"
cd "$APP_DIR"
install_packages
set -a
# shellcheck source=/dev/null
. "$ENV_FILE"
set +a
npx prisma migrate deploy
npm run build

say "Starting with PM2 (restarts on crash and after reboot)"
pm2 delete finance-os >/dev/null 2>&1 || true
pm2 start npm --name finance-os --cwd "$APP_DIR" -- start -- -H 127.0.0.1 -p "$PORT"
pm2 save
pm2 startup systemd -u root --hp /root >/dev/null || true

say "Nginx site for $DOMAIN"
command -v nginx >/dev/null || { echo "Nginx is not installed — your other sites use a different web server. Stop here and tell Claude which one (e.g. OpenLiteSpeed or Apache)."; exit 1; }
sed -e "s/__DOMAIN__/$DOMAIN/g" -e "s/__PORT__/$PORT/g" "$APP_DIR/deploy/nginx-finance.conf" > "/etc/nginx/sites-available/$DOMAIN"
ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
nginx -t && systemctl reload nginx

say "HTTPS certificate (Let's Encrypt)"
command -v certbot >/dev/null || apt-get install -y certbot python3-certbot-nginx
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect -m "$CERT_EMAIL" || {
  echo "Certificate failed — usually the DNS record for $DOMAIN isn't pointing at this server yet."
  echo "Fix DNS, wait 10 minutes, then run: certbot --nginx -d $DOMAIN"; }

say "Nightly backup at 2:30 am"
chmod +x "$APP_DIR/deploy/backup.sh" "$APP_DIR/deploy/update.sh"
CRON_LINE="30 2 * * * $APP_DIR/deploy/backup.sh >> $DATA_DIR/backups/backup.log 2>&1"
EXISTING="$(crontab -l 2>/dev/null || true)"   # keeps your other cron jobs
{ grep -v 'deploy/backup.sh' <<<"$EXISTING" || true; echo "$CRON_LINE"; } | crontab -
crontab -l | grep -F 'deploy/backup.sh'

say "Done"
echo "Open https://$DOMAIN/setup and create the founder account."
echo "Setup token for that page:"
grep '^SETUP_TOKEN=' "$ENV_FILE" | cut -d'"' -f2
