# eSEND

Live operational record of **EHCP** provision and impact for UK schools — not the legal plan itself, not safeguarding software, not a MIS.

**Two-layer model:** Layer 1 = official EHCP (immutable for school users; LA issues new versions). Layer 2 = school delivery, observations, approvals, gaps, and impact — linked by reference.

## For AI / Cursor (teammate handoff)

Read these first before changing code or scope:

1. [`docs/knowledge/SYSTEM_KNOWLEDGE.md`](./docs/knowledge/SYSTEM_KNOWLEDGE.md) — full system bible  
2. [`docs/knowledge/CONVERSATION_HISTORY.md`](./docs/knowledge/CONVERSATION_HISTORY.md) — decisions timeline, included / excluded  
3. [`docs/eSEND_Solution_Lock_v1.md`](./docs/eSEND_Solution_Lock_v1.md) — locked product baseline  

Docs index: [`docs/README.md`](./docs/README.md)

> **Important:** `docs/user-stories.md` is a lean subset. The canonical backlog is `docs/eSEND_User_Stories_v3.docx` (85 stories).

## Repository layout

```text
eSEND/
  docs/     product specs, knowledge books, delivery, QA
  app/      Next.js 15 + Prisma + PostgreSQL application
  website/  eSEND 360 public website (static); its contact form posts to the app (see website/README.md)
```

## Quick start

```bash
git clone https://github.com/murtzamalik/eSEND.git
cd eSEND/app
cp .env.example .env
npm install
npm run db:push
npm run db:seed
npm run dev
```

Demo login (local seed only): `senco@school.test` / `Password123!`. Each seeded staff account gets its own random authenticator (TOTP) secret: run the seed with `DEMO_MFA_OUT=demo-mfa.json` to save them, then add one to an authenticator app as a setup key. Real accounts set up MFA only through their one-time invite or set-up link, never at first sign-in. Set `NEXT_PUBLIC_DEMO_MODE=true` to show the demo account picker on the login page.

Parents are never given a shared password: linking a parent email creates a single-use, 7-day set-password link shown to the SENCo on the pupil page. To clean up a database created before this change, run `npx tsx scripts/rotate-default-passwords.ts` (dry run) and then with `--apply`.

Docker (all-in-one, port 3005):

```bash
cd app
npm run docker:deploy
```

More detail: [`app/README.md`](./app/README.md) and System Knowledge §11.

## Invariants (do not break)

1. Non-LA cannot mutate Layer 1 plan content  
2. Layer 2 links to a plan version  
3. Expected sessions auto-generated; gaps show as `NO_RECORD`  
4. Delivery ≠ observation  
5. Parent sees approved / auto-published only  
6. Server stamps  
7. Tenant isolation  

## Status

Pilot-demo vertical slice is implemented and browser-QA’d for auth/RBAC/Jamie path. Live pupil data still requires legal, DPIA, pen-test, restore, accessibility, and champion gates — see `docs/delivery/pilot/`.
