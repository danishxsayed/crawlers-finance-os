# Putting Finance OS live on the Hostinger VPS

Where it runs: on the existing Hostinger VPS (Ubuntu), next to the other sites, at a subdomain such as `finance.crawlerstechnologies.com`.

The pieces:
- **PostgreSQL** on the same server. Only the server itself can reach it.
- **PM2** keeps the app running and restarts it after a crash or reboot.
- **Nginx** answers the subdomain.
- **Let's Encrypt** gives free HTTPS.
- A **nightly backup** at 2:30 am.

Nothing here changes the other websites on the VPS.

Total time: about 30 minutes, most of it waiting for DNS and the build.

---

## Step 1: Point the subdomain at the VPS (Hostinger panel)

1. Find the VPS IP address: **hPanel → VPS → (your server) → Overview**. It looks like `82.112.x.x`.
2. Open the DNS records for the domain: **hPanel → Domains → crawlerstechnologies.com → DNS / Nameservers → DNS records**.
3. Add a record:

   | Type | Name | Points to | TTL |
   |---|---|---|---|
   | **A** | `finance` | *the VPS IP* | 300 |

4. Save.

**Don't** use "Create subdomain" under the Cloud hosting website. That points the subdomain at the Cloud plan, not the VPS. A DNS **A record** is all you need.

If the domain's nameservers are somewhere else (for example Cloudflare or GoDaddy), add the same A record there instead. If you use Cloudflare, set it to "DNS only" (grey cloud) until HTTPS is working.

Check it after 5–15 minutes. On your Mac:
```bash
nslookup finance.crawlerstechnologies.com
```
It should show the VPS IP.

## Step 2: Log in to the VPS and check what's there

```bash
ssh root@YOUR_VPS_IP
node -v          # needs v20 or newer
nginx -v         # the other sites' web server
pm2 ls           # apps already running (note their ports)
free -h          # memory
df -h /          # disk space (need ~3 GB free)
```

- **No `nginx`**, because the other sites use OpenLiteSpeed or Apache? Stop and send the output to Claude. The web server step is different.
- **`node -v` below 20?** Stop and send it to Claude. Upgrading Node can affect the other apps, so it's handled carefully.
- **Less than 2 GB free memory?** That's fine. The setup script adds swap space so the build doesn't run out of memory.

## Step 3: Give the server read-only access to the private GitHub repo

On the VPS:
```bash
ssh-keygen -t ed25519 -f ~/.ssh/finance_os_deploy -N "" -C "finance-os-vps"
cat ~/.ssh/finance_os_deploy.pub
```
Copy the line it prints. On GitHub: **repo → Settings → Deploy keys → Add deploy key**. Paste it, title it "Hostinger VPS", and leave **Allow write access unticked**.

Back on the VPS:
```bash
cat >> ~/.ssh/config <<'EOF'
Host github-finance
  HostName github.com
  User git
  IdentityFile ~/.ssh/finance_os_deploy
EOF
mkdir -p /var/www && cd /var/www
git clone github-finance:danishxsayed/crawlers-finance-os.git
cd crawlers-finance-os
```
The first time, it asks whether to trust github.com. Type `yes`.

## Step 4: Run the setup script

```bash
sudo bash deploy/setup-server.sh finance.crawlerstechnologies.com YOUR_EMAIL 3005
```
- **First argument:** the subdomain from Step 1.
- **Second argument:** an email for SSL renewal notices.
- **Third argument:** the port the app uses inside the server. `3005` is fine unless `pm2 ls` showed another app on it. The script checks and stops if the port is taken.

What it does:
1. Installs PostgreSQL if it's missing, and creates the `crawlers_finance` database with a random password.
2. Writes `.env` with new random secrets. Only root can read the file.
3. Installs packages, builds the app and creates the tables.
4. Starts the app with PM2. It listens on 127.0.0.1 only, so it can't be reached directly from outside.
5. Adds the Nginx site and an HTTPS certificate.
6. Schedules the nightly backup.

At the end it prints a **setup token**. Copy it.

It's safe to run the script again: it keeps the existing database and `.env`.

## Step 5: Create the founder account

1. Open `https://finance.crawlerstechnologies.com/setup`.
2. Paste the setup token, enter your name, email and a strong password.
3. Scan the QR code with Google Authenticator and enter the 6-digit code.
4. **Save the recovery codes** somewhere safe, offline.

Then, on the VPS, add the standard expense categories and default accounts:
```bash
cd /var/www/crawlers-finance-os && set -a && . ./.env && set +a && npm run db:seed
```

In the app:
- **Settings:** company details, bank details for invoices, UPI ID, signature, and each bank account's **real opening balance on your start date**.
- **Team:** invite the finance manager and accountant. Send each their invite link on WhatsApp.

## Step 6: Keep copies of the backups off the server

The nightly backups are saved in `/var/lib/crawlers-finance/backups/` (30 days kept). If the whole VPS were lost, those copies would go with it, so copy them somewhere else once a week. From your Mac:
```bash
scp root@YOUR_VPS_IP:'/var/lib/crawlers-finance/backups/db_*.dump' ~/Documents/FinanceOS-backups/
```
Also turn on **Hostinger VPS weekly backups/snapshots** in hPanel.

Never lose the `.env` file. Without its `AUTH_SECRET`, nobody's Google Authenticator works. Keep a copy in your password manager:
```bash
cat /var/www/crawlers-finance-os/.env
```

## Putting updates live later

On your Mac: commit and push to GitHub as usual. Then on the VPS:
```bash
sudo /var/www/crawlers-finance-os/deploy/update.sh
```
It backs up first, pulls the code, applies database changes, rebuilds and restarts. That takes about 2–3 minutes. Users may see a short blip.

## Day-to-day commands (on the VPS)

| What | Command |
|---|---|
| Is it running? | `pm2 ls` |
| App errors | `pm2 logs finance-os --lines 100` |
| Restart | `pm2 restart finance-os` |
| Back up now | `sudo /var/www/crawlers-finance-os/deploy/backup.sh` |
| Someone locked out / lost phone | `cd /var/www/crawlers-finance-os && npm run reset-login` |

## If something goes wrong

| You see | Usually means | Fix |
|---|---|---|
| "Certificate failed" in Step 4 | DNS not pointing at the VPS yet | Wait 15 min, check `nslookup`, then `certbot --nginx -d finance.crawlerstechnologies.com` |
| 502 Bad Gateway | App not running | `pm2 logs finance-os`, then `pm2 restart finance-os` |
| Build stops with "killed" / out of memory | Not enough RAM | Run the setup script again (it adds swap) |
| Site opens but login loops back | HTTPS not active yet (secure cookies) | Finish the certificate step. Never set `COOKIE_SECURE=false` on the server |
| `/setup` says the token isn't configured | `.env` missing SETUP_TOKEN | `grep SETUP_TOKEN .env`. Run setup again if missing |

## Security notes

- The database only listens on the server itself. The app only listens on 127.0.0.1; Nginx is the only way in, over HTTPS.
- Search engines are told not to index the site, and other sites can't frame it.
- `.env`, uploaded bills and backups are readable by root only.
- After the founder account is created, `/setup` closes for good. The setup token can then be removed from `.env`, but that's optional.
