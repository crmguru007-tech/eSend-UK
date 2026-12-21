import { NextResponse } from "next/server";
import { syncAllSchools } from "@/lib/mis";
import { notifyOverdue } from "@/lib/notify";
import { runActionEscalations } from "@/lib/oversight";
import { timingSafeEqual } from "crypto";
import { regenerateAll } from "@/lib/provision-setup";
import { endExpiredCovers } from "@/lib/staff";
import { deliverQueued, queueReviewReminders } from "@/lib/mail";
import { notifyRightsDue } from "@/lib/rights";
import { notifyStatutoryOverdue, queueWeeklyDigests } from "@/lib/digest";
import { expireDocumentRequests, sendRequestPrompts } from "@/lib/requests";
import { sendAdviceReminders } from "@/lib/advice";
import { sendAmendmentDeadlineAlerts } from "@/lib/amendment-proposals";
import { flagExpiredStaff, flagUnassignedProvision } from "@/lib/accountability";
import { phaseTransferAlerts, sendAdviserNotices } from "@/lib/review-statutory";
import { anomalyAlerts, expireUnreviewedAccess, suspendDormantAccounts } from "@/lib/governance";

/**
 * Nightly top-up of expected sessions (C3). Call with header `Authorization: Bearer $CRON_SECRET`
 * from the host's scheduler. Disabled when CRON_SECRET is not set.
 */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const given = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const ok = Boolean(secret) && given.length === secret!.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret!));
  if (!ok) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  // Each step runs on its own, so one failure (for example a mis-set mail provider) does not stop the rest.
  const errors: string[] = [];
  const step = async <T,>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      console.error(`[cron] ${name} failed`, e);
      errors.push(`${name}: ${(e as Error).message}`);
      return null;
    }
  };
  const sessions = await step("sessions", () => regenerateAll());
  const coversEnded = await step("covers", () => endExpiredCovers());
  const overdueAlerts = await step("overdue", () => notifyOverdue());
  // 360 feedback: overdue actions to the SENCo and SLT lead for SEND, then the headteacher if not acted on.
  const actionEscalations = await step("actionEscalations", () => runActionEscalations());
  const reviewReminders = await step("reviewReminders", () => queueReviewReminders());
  const rightsAlerts = await step("rightsAlerts", () => notifyRightsDue());
  const statutoryAlerts = await step("statutoryAlerts", () => notifyStatutoryOverdue());
  const requestPrompts = await step("requestPrompts", () => sendRequestPrompts());
  const adviceReminders = await step("adviceReminders", () => sendAdviceReminders());
  const documentRequests = await step("documentRequests", () => expireDocumentRequests());
  const amendmentDeadlines = await step("amendmentDeadlines", () => sendAmendmentDeadlineAlerts());
  const unassignedProvision = await step("unassignedProvision", () => flagUnassignedProvision());
  const staffingFlags = await step("staffingFlags", () => flagExpiredStaff());
  const adviserNotices = await step("adviserNotices", () => sendAdviserNotices());
  const phaseTransfers = await step("phaseTransfers", () => phaseTransferAlerts());
  const dormantSuspended = await step("dormantAccounts", () => suspendDormantAccounts());
  const accessExpired = await step("accessReview", () => expireUnreviewedAccess());
  const anomalies = await step("anomalyAlerts", () => anomalyAlerts());
  const digests = await step("weeklyDigest", () => queueWeeklyDigests());
  const mis = await step("misLink", () => syncAllSchools());
  const mail = await step("mail", () => deliverQueued());
  return NextResponse.json({ ...(sessions ?? {}), coversEnded, overdueAlerts, actionEscalations, reviewReminders, rightsAlerts, statutoryAlerts, requestPrompts, adviceReminders, documentRequests, amendmentDeadlines, unassignedProvision, staffingFlags, adviserNotices, phaseTransfers, dormantSuspended, accessExpired, anomalies, digests, mis, mail, errors }, { status: errors.length ? 207 : 200 });
}
