# eSEND UAT + demo deployment

For testing and demos only: seeded demo accounts, no real pupil data.

```
 users ──https──▶ app server: nginx (host) :443                db server (private 10.0.0.3)
                   ├─ uat   container  127.0.0.1:3101 ─┐        ├─ esend-postgres :5433  (esend_uat, esend_demo)
                   └─ demo  container  127.0.0.1:3102 ─┴─ private network ─▶ └─ esend-clamav :3310
```

Both servers are shared with other projects, so eSEND keeps to its own ports, caps each app
container at 768 MB, and runs the memory-heavy parts (Postgres, ClamAV) on the DB server.

The app container starts its own built-in PostgreSQL only when `DATABASE_URL` points at
127.0.0.1 or localhost. Any other host means "use that database", so nothing local is started.

## 1. Database server

```bash
mkdir -p /opt/esend && cd /opt/esend   # copy app/deploy/uat-demo/db-server here
cp .env.example .env        # three passwords (openssl rand -hex 24), APP_SERVER_IP, DB_LISTEN_ADDRESS
docker compose up -d
ufw allow from 10.0.0.4 to any port 5433 proto tcp
ufw allow from 10.0.0.4 to any port 3310 proto tcp
```

Postgres and ClamAV use host networking so `ufw` applies (ports published by Docker bypass ufw).
`pg_hba.conf` also lets each user reach only its own database, only from the app server's IP.
The init script runs once, when the data volume is first created. ClamAV takes a few minutes
to download its virus database on first start.

## 2. App server

```bash
git clone https://github.com/murtzamalik/eSEND.git /opt/esend   # with this change applied
cd /opt/esend/app/deploy/uat-demo/app-server
cp uat.env.example uat.env      # DATABASE_URL with the esend_uat password
cp demo.env.example demo.env    # same with esend_demo
docker compose up -d --build
curl -I http://127.0.0.1:3101/login   # and 3102
```

Demo login: `senco@school.test` / `Password123!` (the demo picker is on the login page).

## 3. Domains and HTTPS

1. Add DNS A records for the two names pointing at the app server's public IP.
2. Copy `nginx-esend.conf` to `/etc/nginx/sites-available/esend`, set the two `server_name`s,
   link it into `sites-enabled`, `nginx -t && systemctl reload nginx`.
3. `certbot --nginx -d <uat-domain> -d <demo-domain>`.
4. In `uat.env` / `demo.env` set `APP_URL=https://<domain>`, then `docker compose up -d`.

## Email

Set `MAIL_PROVIDER=smtp` and the `SMTP_*` / `MAIL_FROM` values in `uat.env` and `demo.env`
(any SMTP service: Brevo, Microsoft 365, Google). `MAIL_SEND_EVERY_SECONDS=60` sends queued emails
every minute. Add the provider's SPF and DKIM records for the sending domain in DNS, or mail lands in spam.
The built-in demo accounts have made-up `.test` addresses, so emails only reach real people you invite.

## Sign-in codes on demo accounts

`DEMO_ACCOUNTS_MFA=false` loads the demo accounts without authenticator codes. For a database that was
already seeded, turn them off once on the DB server:

```bash
docker exec esend-postgres psql -U postgres -d esend_demo -c "UPDATE \"User\" SET \"mfaEnabled\"=false, \"mfaSecret\"=NULL WHERE email LIKE '%.test';"
```

## Updating

```bash
cd /opt/esend && git pull
cd app/deploy/uat-demo/app-server && docker compose up -d --build
```

## Resetting demo data

The seed only runs on an empty database. To start the demo over, on the DB server:

```bash
docker exec -it esend-postgres psql -U postgres -c "DROP DATABASE esend_demo WITH (FORCE);" -c "CREATE DATABASE esend_demo OWNER esend_demo;"
```

then `docker compose restart demo` on the app server.

Do not run `npm run db:audit-lock` on these databases: the seed refuses to run on a locked database,
so a locked demo database cannot be reset this way.

## Nightly job (optional)

Set `CRON_SECRET` in each env file, then on the app server `crontab -e`:

```
0 2 * * * curl -fsS -X POST -H "Authorization: Bearer <uat CRON_SECRET>" http://127.0.0.1:3101/api/cron/sessions
5 2 * * * curl -fsS -X POST -H "Authorization: Bearer <demo CRON_SECRET>" http://127.0.0.1:3102/api/cron/sessions
```
