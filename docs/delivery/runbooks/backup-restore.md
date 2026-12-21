# Backup & restore

- Daily PostgreSQL dumps + object storage versioning (UK region).
- Target: RPO ≤ 24h, RTO ≤ 8h (NFR-OPS-02).
- Quarterly restore drill on staging with synthetic data only.
- Record drill date, duration, and checksum verification of restored plan originals.

## Deleted records and backups

- Backups are kept for `BACKUP_RETENTION_DAYS` days (35 by default) and then overwritten. Every deletion certificate says the date by which older backup copies are gone.
- After any restore, and before the service is opened to users, run `npm run restore:replay-deletions -- <time the backup was taken>`. It carries out again every deletion certified since that backup and logs each one (`DELETION_REPLAYED_AFTER_RESTORE`).
- Record the replay output with the restore drill notes.
