/**
 * Top up expected sessions for every pupil with a current plan (C3).
 * Run nightly, e.g. `npx tsx scripts/generate-sessions.ts`, or call POST /api/cron/sessions.
 */
import { regenerateAll } from "../src/lib/provision-setup";
import { endExpiredCovers } from "../src/lib/staff";
import { notifyOverdue } from "../src/lib/notify";
import { prisma } from "../src/lib/db";
import { notifyStatutoryOverdue, queueWeeklyDigests } from "../src/lib/digest";
import { expireDocumentRequests, sendRequestPrompts } from "../src/lib/requests";
import { sendAdviceReminders } from "../src/lib/advice";
import { sendAmendmentDeadlineAlerts } from "../src/lib/amendment-proposals";
import { flagExpiredStaff, flagUnassignedProvision } from "../src/lib/accountability";
import { phaseTransferAlerts, sendAdviserNotices } from "../src/lib/review-statutory";
import { anomalyAlerts, expireUnreviewedAccess, suspendDormantAccounts } from "../src/lib/governance";

endExpiredCovers()
  .then(() => notifyOverdue())
  .then(() => notifyStatutoryOverdue())
  .then(() => sendRequestPrompts())
  .then(() => sendAdviceReminders())
  .then(() => expireDocumentRequests())
  .then(() => sendAmendmentDeadlineAlerts())
  .then(() => flagUnassignedProvision())
  .then(() => flagExpiredStaff())
  .then(() => sendAdviserNotices())
  .then(() => phaseTransferAlerts())
  .then(() => suspendDormantAccounts())
  .then(() => expireUnreviewedAccess())
  .then(() => anomalyAlerts())
  .then(() => queueWeeklyDigests())
  .then(() => regenerateAll())
  .then((r) => console.log(`Checked ${r.pupils} pupils, created ${r.created} expected sessions.`))
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
