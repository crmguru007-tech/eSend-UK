# Real database test (9 December 2026)

The app was run against PostgreSQL 17 on this machine, in production mode (`next start`), with the demo seed.

**Result: 73 of 73 checks passed** after three fixes (below). The script is `app/scripts/smoke-real-db.mjs`.

What it covered:
- `prisma db push` of the full schema, the audit lock (`npm run db:audit-lock`) and the demo seed.
- Sign-in for nine roles, including first-time MFA enrolment with a real TOTP code.
- 25 pages rendered for their roles, and 23 read APIs across SENCo, headteacher, DPO, LA, platform admin and TA.
- Writes on the new tables: observation, settings, breach, subject access request (draft and release), media consent, review created, circulated and exported (Word and HTML), pupil transfer zip, whole-school export, creating an LA.
- Refusals: TA kept out of DPO data, parent kept out of the staff list.
- The nightly job (sessions, alerts, reminders, mail).
- The audit lock refused a direct `UPDATE` and `DELETE` on the audit table.
- Contract-end deletion: an open subject access request blocked it; once released, a second person approved, every pupil record was deleted without breaking a database link, a certificate was issued and the accounts stopped working.

Fixes made from this run:
1. The nightly job failed outright when one step failed (here a mail setting meant for development only). Each step now runs separately and failures are reported.
2. Families got an empty list from `/api/pupils`; it now returns their linked children.
3. The demo seed tried to wipe a database with the audit lock and crashed. It now refuses with a clear message, because the lock means the history must be kept.

As designed, uploads are refused in production until a virus scanner is configured (`SCANNER=clamav`). This includes plan imports, so a scanner is needed before go-live.

To repeat: start Postgres, set `DATABASE_URL`, run `npx prisma db push --force-reset`, `DEMO_MFA_OUT=demo-mfa.json npm run db:seed`, `npm run db:audit-lock`, `npm run build`, start with `next start` and `CRON_SECRET=smoke-cron-secret`, then run the script with `DEMO_MFA_FILE=demo-mfa.json`. It deletes everything at the end, so use a throwaway database.

## Release 3 (December 2026)

`app/scripts/smoke-release3.mjs`: **50 of 50 checks passed** on Postgres 16 (typed evidence and third-party review, costed map, attainment, council directory, document request and advice by secure link with the one-time code, statutory advice and services, locked advice, chronology, LA letters and re-request off eSEND, amendment proposals with the 15-day window and issue, legal hold, nightly job). On the same build the release 1 smoke passed 40 of 40, release 2 33 of 33 and this original smoke 74 of 74 (one more than before, as the photo download now runs when a scanner is set).

Uploads in production need a scanner, so these runs started the server with `SCANNER=clamav` pointing at a small stand-in that speaks the clamd INSTREAM protocol and answers clean (EICAR is still refused). The real ClamAV check is in `scanner.test.ts` and `runbooks/virus-scanning.md`. Reseed between scripts, and wait about 30 seconds between them so login codes are not reused.

## 360 feedback changes (21 December 2026)

After the changes from the stakeholder's 360 feedback on the demo videos (`FEEDBACK_360_DEC_2026.md`), on Postgres 16
with the clamd stand-in and the secure-mail stand-in: original smoke 76 of 76, release 1 41 of 41, release 2 33 of 33,
release 3 50 of 50, release 4 29 of 29, release 5 20 of 20. The scripts were updated where the feedback changed
behaviour on purpose: the review report is signed off by the head after the comment window before it is sent, the pack
is circulated only with the redaction check, a safeguarding concern goes to the DSLs and head with nothing to the
council, the LADO is no longer emailed automatically, and a school request is sent only once collated and agreed.
