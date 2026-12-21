/**
 * 360 feedback (video 11, and the EHC needs assessment request guide): a school's request (routes R4, R5)
 * is opened and built inside the school. The people around the child are asked by email to send their
 * evidence, and the council hears nothing until everything is collated and the parent has agreed.
 */
import type { Prisma, Pupil } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { notify } from "./notify";
import { writeAudit } from "./audit";
import { getSettings } from "./settings";
import { isSchoolRoute, missingExpected, type ReadinessItem } from "./request-rules";

type Req = { id: string; route: string; status: string; pupilId: string; tenantId: string; familyView: string | null; preSubmitJson: Prisma.JsonValue | null; contributorsNotifiedAt: Date | null };

/** The guide's pre-submission checks that eSEND cannot see for itself. The school ticks each one. */
export const PRE_SUBMIT_CHECKS: { key: string; label: string }[] = [
  { key: "metParent", label: "We have met the parent or carer to discuss the request and told them about SENDIASS (free, impartial advice)" },
  { key: "whyNotOrdinary", label: "The request explains why the child's needs cannot be met from the support normally available in school" },
  { key: "docsDated", label: "Every document is dated, shows who wrote it, and is no more than about a year old" },
  { key: "adviceFollowed", label: "Advice from outside professionals has been followed, and what difference it made is recorded" },
];

export type PreSubmit = Record<string, { done: boolean; by?: string; at?: string }>;

export const preSubmitOf = (r: { preSubmitJson: Prisma.JsonValue | null }) => ((r.preSubmitJson ?? {}) as PreSubmit) || {};

/** What still stops a school request going to the council. Empty means it may be sent. */
export async function schoolSendBlockers(r: Req, readiness: ReadinessItem[]): Promise<string[]> {
  if (!isSchoolRoute(r.route)) return [];
  const out: string[] = [];
  const settings = await getSettings(r.tenantId);
  if (settings.requestNeedsParentAgreement === 1 && r.familyView !== "AGREES") out.push("The parent or carer has not yet agreed to the request");
  if (readiness.some((i) => i.key === "consent" && i.status === "MISSING")) out.push("Consent to the request and to sharing has not been recorded");
  const missing = missingExpected(readiness).filter((i) => i.key !== "consent");
  if (missing.length) out.push(`Evidence still missing: ${missing.map((m) => m.label).join("; ")}`);
  const ticks = preSubmitOf(r);
  const unticked = PRE_SUBMIT_CHECKS.filter((c) => !ticks[c.key]?.done);
  if (unticked.length) out.push(`Pre-submission checks not ticked: ${unticked.map((c) => c.label).join("; ")}`);
  return out;
}

/** The people asked for evidence: the family, staff assigned to the child, and the school's SENCo. */
async function contributors(pupil: Pupil, exclude: string) {
  const [parents, staff] = await Promise.all([
    prisma.parentPupilLink.findMany({ where: { pupilId: pupil.id }, select: { parentUserId: true } }),
    prisma.pupilAssignment.findMany({ where: { pupilId: pupil.id, active: true }, select: { userId: true } }),
  ]);
  const ids = [...new Set([...parents.map((p) => p.parentUserId), ...staff.map((s) => s.userId)])].filter((id) => id !== exclude);
  const users = await prisma.user.findMany({ where: { id: { in: ids }, accessRevokedAt: null }, select: { id: true, name: true, role: true } });
  return users;
}

/**
 * Ask everyone around the child to send their evidence (in eSEND and by email). Called when a school opens a
 * request, and again by hand when the school wants to remind them. The council is not told.
 */
export async function askForEvidence(user: SessionUser, pupil: Pupil, r: Req) {
  if (!isSchoolRoute(r.route) || r.status !== "DRAFT") return { asked: 0 };
  const people = await contributors(pupil, user.id);
  // "request" alerts are always emailed (URGENT_KINDS), so each person also gets an email with the link.
  await notify(people.map((p) => p.id), "request", "The school is preparing a request for an EHC needs assessment. Please add your evidence and views.", `/app/pupils/${pupil.id}`);
  const at = new Date();
  await prisma.assessmentRequest.update({ where: { id: r.id }, data: { contributorsNotifiedAt: at } });
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "REQUEST_EVIDENCE_ASKED", entityType: "AssessmentRequest", entityId: r.id, after: { people: people.map((p) => p.id) } });
  return { asked: people.length, at, people: people.map((p) => ({ id: p.id, name: p.name, role: p.role })) };
}
