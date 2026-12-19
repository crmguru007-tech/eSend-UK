#!/bin/bash
# Runs once, when the data volume is first created.
set -euo pipefail
: "${ESEND_UAT_PASSWORD:?set ESEND_UAT_PASSWORD}"
: "${ESEND_DEMO_PASSWORD:?set ESEND_DEMO_PASSWORD}"
: "${APP_SERVER_IP:?set APP_SERVER_IP}"

psql -v ON_ERROR_STOP=1 -U postgres \
  -v uat_pw="$ESEND_UAT_PASSWORD" -v demo_pw="$ESEND_DEMO_PASSWORD" <<'SQL'
CREATE ROLE esend_uat LOGIN PASSWORD :'uat_pw';
CREATE ROLE esend_demo LOGIN PASSWORD :'demo_pw';
CREATE DATABASE esend_uat OWNER esend_uat;
CREATE DATABASE esend_demo OWNER esend_demo;
REVOKE CONNECT ON DATABASE esend_uat FROM PUBLIC;
REVOKE CONNECT ON DATABASE esend_demo FROM PUBLIC;
SQL

# Only local connections and the app server, each user to its own database.
cat > "$PGDATA/pg_hba.conf" <<HBA
local   all          all                          trust
host    all          all         127.0.0.1/32     scram-sha-256
host    esend_uat    esend_uat   ${APP_SERVER_IP}/32  scram-sha-256
host    esend_demo   esend_demo  ${APP_SERVER_IP}/32  scram-sha-256
HBA
