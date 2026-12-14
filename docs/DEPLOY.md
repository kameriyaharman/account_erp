# Deploying ClearTally on a Linux server

Tested layout: Ubuntu 22.04/24.04, Nginx, PHP 8.3-FPM, MySQL 8. One domain serves both the web app and the API (`/api`), so there are no CORS issues.

## 1. Server packages

```bash
sudo apt update
sudo apt install -y nginx mysql-server supervisor unzip git qpdf \
  php8.3-fpm php8.3-cli php8.3-mysql php8.3-mbstring php8.3-xml php8.3-curl php8.3-zip php8.3-gd php8.3-intl php8.3-bcmath
curl -sS https://getcomposer.org/installer | php && sudo mv composer.phar /usr/local/bin/composer
# Node is only needed to build the web app; you can also build on your laptop and upload frontend/dist
```

`qpdf` lets users upload password-protected bank statement PDFs.

## 2. Database

```sql
CREATE DATABASE cleartally CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'cleartally'@'localhost' IDENTIFIED BY 'change-me';
GRANT ALL ON cleartally.* TO 'cleartally'@'localhost';
```

## 3. Code

```bash
sudo mkdir -p /var/www && cd /var/www
sudo git clone https://github.com/kameriyaharman/account_erp.git cleartally
sudo chown -R $USER:www-data cleartally && cd cleartally

cd backend
composer install --no-dev --optimize-autoloader
cp .env.example .env
php artisan key:generate
```

Edit `backend/.env`:

```
APP_NAME=ClearTally
APP_ENV=production
APP_DEBUG=false
APP_URL=https://app.cleartally.in
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_DATABASE=cleartally
DB_USERNAME=cleartally
DB_PASSWORD=change-me
QUEUE_CONNECTION=database
```

```bash
php artisan migrate --force
php artisan config:cache && php artisan route:cache
sudo chown -R www-data:www-data storage bootstrap/cache

cd ../frontend
npm ci && npm run build      # creates frontend/dist
```

## 4. Nginx

`/etc/nginx/sites-available/cleartally` (also in `deploy/nginx.conf`):

```nginx
server {
    listen 80;
    server_name app.cleartally.in;
    root /var/www/cleartally/frontend/dist;
    index index.html;
    client_max_body_size 50M;   # Tally XML and bank statements

    location /api/ {
        root /var/www/cleartally/backend/public;
        try_files $uri /index.php?$query_string;
    }
    location = /index.php {
        root /var/www/cleartally/backend/public;
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root/index.php;
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        fastcgi_read_timeout 300;
    }
    location = /up { try_files /nonexistent /index.php?$query_string; root /var/www/cleartally/backend/public; }

    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }
    location = /sw.js { add_header Cache-Control "no-cache"; }
    location / { try_files $uri $uri/ /index.html; }   # React routes
}
```

```bash
sudo ln -s /etc/nginx/sites-available/cleartally /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d app.cleartally.in
```

Also raise PHP upload limits in `/etc/php/8.3/fpm/php.ini`: `upload_max_filesize = 50M`, `post_max_size = 50M`, then `sudo systemctl restart php8.3-fpm`.

## 5. Queue worker and scheduler

`/etc/supervisor/conf.d/cleartally.conf` (also in `deploy/supervisor.conf`):

```ini
[program:cleartally-queue]
command=php /var/www/cleartally/backend/artisan queue:work --sleep=3 --tries=3 --max-time=3600
user=www-data
autostart=true
autorestart=true
stdout_logfile=/var/log/cleartally-queue.log
```

```bash
sudo supervisorctl reread && sudo supervisorctl update
( sudo crontab -u www-data -l 2>/dev/null; echo "* * * * * php /var/www/cleartally/backend/artisan schedule:run >> /dev/null 2>&1" ) | sudo crontab -u www-data -
```

## 6. Backups

Daily database dump kept for 30 days:

```bash
( sudo crontab -l 2>/dev/null; echo '30 2 * * * mysqldump --single-transaction cleartally | gzip > /var/backups/cleartally-$(date +\%F).sql.gz && find /var/backups -name "cleartally-*.sql.gz" -mtime +30 -delete' ) | sudo crontab -
```

## Updating

```bash
cd /var/www/cleartally && git pull
cd backend && composer install --no-dev --optimize-autoloader && php artisan migrate --force && php artisan config:cache && php artisan route:cache
cd ../frontend && npm ci && npm run build
sudo supervisorctl restart cleartally-queue
```

## Shared hosting (cPanel)

Works too: point the domain's document root to `frontend/dist`, put `backend` outside `public_html`, and add an `api` folder that serves `backend/public/index.php` (or use a subdomain `api.` with `VITE_API_URL=https://api.yourdomain/api/v1` at build time). Queue can run with `QUEUE_CONNECTION=sync` if no Supervisor is available.

## Email (GSTR-1 to CA)

Railway's Hobby plan blocks SMTP, so ClearTally sends mail through Brevo's HTTPS API (free, 300 mails a day).
Create a free Brevo account, verify a sender email, make an API key, then set these variables on the app service:

- `BREVO_API_KEY`: the key from Brevo → SMTP & API → API keys
- Email with Resend (preferred): the master admin saves the Resend API key, From email and admin alert email in **Admin → Emails** (stored encrypted). `RESEND_API_KEY` in .env is only a fallback. Resend wins over Brevo and SMTP when set. The same screen switches each automatic email on/off, edits its words and shows the email log.
- `MAIL_FROM_ADDRESS`: the verified sender email
- `MAIL_FROM_NAME`: optional, e.g. ClearTally

Without them, the GSTR-1 page offers download + "Open my email app" instead.

On our own server (BigRock cPanel) the normal mailer works too, no Brevo needed: create the mailbox
support@cleartally.in in cPanel → Email Accounts, then in the app's `.env` set
`MAIL_MAILER=smtp`, `MAIL_HOST=mail.cleartally.in`, `MAIL_PORT=465`, `MAIL_SCHEME=smtps`,
`MAIL_USERNAME=support@cleartally.in`, `MAIL_PASSWORD=<that mailbox password>`, `MAIL_FROM_ADDRESS=support@cleartally.in`.
Client "Help & support" requests are always saved in /admin; with mail set up they are also mailed to
`SUPPORT_EMAIL` (default support@cleartally.in).

## Deleted data

Party removal, "Delete all entries" and "Delete this company" first save a copy in `storage/app/backups`.
The master admin can put it back from /admin for 30 days; `trash:purge` (in the scheduler, needs the
`php artisan schedule:run` cron) removes older copies.

## Master admin

Set `SUPER_ADMIN_EMAILS` (comma separated logins) on the app service, or run `php artisan admin:grant you@example.com`.
Those logins see "Master admin" in the sidebar (/admin): every account, its companies, users and usage.

## E-way bill API (automatic)

Each company enters its own API login in **Settings → E-way bill API**. Nothing is set on the server.

- **Test mode**: works out of the box. It checks the bill like the portal and gives a dummy 12-digit number. No real e-way bill is made.
- **NIC direct API**: needs API access from NIC for the GSTIN and a whitelisted static server IP. Enter the API username/password, client ID/secret, base URL and NIC public key.
- Adding a GSP later = one class in `backend/app/Services/Eway` that implements `EwayProvider`, plus one line in `EwayService::PROVIDERS`.
- Logins are encrypted with `APP_KEY` (do not change `APP_KEY` after users save logins, or they must re-enter them) and are never sent back to the browser.
- Generate is protected against duplicates: a lock per bill, a refusal if the bill already has an active e-way bill, and a "find by document number" before every new request.

## Master admin "Open books"

The master admin can open any user's books from /admin (button **Open books**). It gives a 2-hour login as that user, marked `admin-view:<admin id>` and written to the log. It cannot change that user's password or open another master admin. **Back to admin** (yellow bar) ends it.

## BigRock (cleartally.in), automatic

Push to `main` → GitHub Action `hosting-build.yml` builds the app into the `hosting-build` branch → a cron job on the server runs `~/cleartally-deploy.sh` (copy of `deploy/bigrock-deploy.sh`), which copies the build to `~/cleartally-app`, runs migrations and refreshes the config. The domain's document root is `~/cleartally-app/public`.

- `~/cleartally-app/.env` and `storage/` live only on the server and are never overwritten.
- Deploy right now: run `~/cleartally-deploy.sh force` in cPanel → Terminal. Log: `~/cleartally-deploy.log`.
- The server reads the repo over public HTTPS. If the repo is made private, add a read-only deploy key first, or updates stop.
- The server has no `qpdf` or `msoffcrypto-tool`, so password-protected bank statements must be unlocked before upload.
