# eSEND UAT + demo deployment

For testing and demos only: seeded demo accounts, no real pupil data.

```
 users ──https──▶ app server (Docker)                         db server (Docker)
                   caddy :80/:443 (+ :8081/:8082 by IP)       postgres:16 :5432
                     ├─ uat  ─┐                                 ├─ esend_uat
                     ├─ demo ─┴──────── port 5432 ────────────▶ └─ esend_demo
                     └─ clamav (virus scanner)                  (only the app server's IP may connect)
```

The app container starts its own built-in PostgreSQL only when `DATABASE_URL` points at
127.0.0.1 or localhost. Any other host means "use that database", so nothing local is started.

## 1. Database server

```bash
# as root, Ubuntu/Debian
curl -fsSL https://get.docker.com | sh
git clone https://github.com/murtzamalik/eSEND.git /opt/esend
cd /opt/esend/app/deploy/uat-demo/db-server
cp .env.example .env        # set the three passwords (openssl rand -hex 24) and APP_SERVER_IP
docker compose up -d

# Firewall: SSH from anywhere, Postgres only from the app server.
ufw allow OpenSSH
ufw allow from <APP_SERVER_IP> to any port 5432 proto tcp
ufw enable
```

Postgres runs with host networking so `ufw` applies (ports published by Docker bypass ufw).
`pg_hba.conf` also only lets each user reach its own database from the app server's IP.
The init script runs once, when the data volume is first created.

## 2. App server

```bash
curl -fsSL https://get.docker.com | sh
git clone https://github.com/murtzamalik/eSEND.git /opt/esend
cd /opt/esend/app/deploy/uat-demo/app-server
cp .env.example .env
cp uat.env.example uat.env      # DATABASE_URL with the DB server IP + esend_uat password
cp demo.env.example demo.env    # same with esend_demo
docker compose up -d --build

ufw allow OpenSSH
ufw allow 80,443,8081,8082/tcp
ufw enable
```

The first start takes a few minutes: ClamAV downloads its virus database before the apps start.
Until the domains exist, open `http://<app-server-ip>:8081` (UAT) and `:8082` (demo).
Demo login: `senco@school.test` / `Password123!` (the demo picker is on the login page).

## 3. Domains and HTTPS

1. Add DNS A records for the two names (for example `uat.example.co.uk`, `demo.example.co.uk`) pointing at the app server.
2. In `app-server/.env` set `UAT_DOMAIN` and `DEMO_DOMAIN`.
3. In `uat.env` / `demo.env` set `APP_URL=https://<domain>` and `COOKIE_SECURE=true`.
4. `docker compose up -d` — Caddy gets and renews the certificates itself.
5. Optionally close 8081/8082: `ufw delete allow 8081,8082/tcp`.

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
0 2 * * * curl -fsS -X POST -H "Authorization: Bearer <uat CRON_SECRET>" http://127.0.0.1:8081/api/cron/sessions
5 2 * * * curl -fsS -X POST -H "Authorization: Bearer <demo CRON_SECRET>" http://127.0.0.1:8082/api/cron/sessions
```
