/**
 * W10: the Tribunal bundle for a SEND appeal, prepared by the local authority, to the First-tier Tribunal (HESC)
 * Practice Direction on bundles in SEND (April 2025), Schedule One:
 *   Part One  core Tribunal bundle (limit 100 pages)      Part Two  EHC plan and appendices (limit 150)
 *   Part Three educational information                     Part Four educational placement information
 *   Part Five health information (extended appeals)        Part Six  social care information (extended appeals)
 *   Part Seven final working document (limit 25)
 * Rules applied: one PDF, pages numbered from 1 straight through (parts are not paginated separately, para 37),
 * documents in date order within each part (para 36), an index giving page, author and position, type and date
 * for every document (paras 32 and 34) with links, bookmarks for each part and document (para 33), 12-point
 * Helvetica (the standard PDF equivalent of Arial, para 30), file named with the appeal number, the child's
 * name, "FINAL BUNDLE" and the hearing date (para 27), and no password (para 52).
 *
 * What eSEND leaves out by default, and says so in the preview: restricted safeguarding material (S4), files
 * about someone else that the LA has not reviewed (T21), photos and media, files hidden after consent was
 * withdrawn, and Word files (convert to PDF and upload). Names listed for redaction are blacked out of the pages
 * eSEND writes itself; uploaded files cannot be redacted here, so the preview asks the LA to check them.
 */
import { prisma } from "./db";
import { DOC_TYPES } from "./documents";
import { fmtDate as fmt, renderPack, type BundleDoc, type Excluded, type PartDef } from "./pdf-pack";
export { pdfSafe, redactText } from "./pdf-pack";
export type { BundleDoc, Excluded } from "./pdf-pack";

export const PARTS: Record<number, PartDef> = {
  1: { title: "Part One: Core Tribunal bundle", limit: 100 },
  2: { title: "Part Two: EHC plan and appendices", limit: 150 },
  3: { title: "Part Three: Educational information" },
  4: { title: "Part Four: Educational placement information" },
  5: { title: "Part Five: Health information", extendedOnly: true },
  6: { title: "Part Six: Social care information", extendedOnly: true },
  7: { title: "Part Seven: Final working document", limit: 25, emptyText: "To be added as the Tribunal directs." },
};

const HEALTH_TYPES = new Set(["PAEDIATRIC", "CAMHS", "HEALTHCARE_PLAN", "OT_REPORT"]);
const CARE_TYPES = new Set(["EARLY_HELP"]);
const PART1_TYPES = new Set(["LA_LETTER", "AUTHORITY"]);
const SKIP_TYPES = new Set(["CONSENT_FORM"]);



function flatten(v: unknown, prefix = ""): string[] {
  if (v === null || v === undefined || v === "") return [];
  if (Array.isArray(v)) return v.flatMap((x, i) => flatten(x, `${prefix}${prefix ? " " : ""}${i + 1}`));
  if (typeof v === "object" && !(v instanceof Date)) return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => flatten(x, prefix ? `${prefix}, ${k}` : k));
  return [`${prefix ? `${prefix}: ` : ""}${v instanceof Date ? fmt(v) : String(v)}`];
}

/** Everything eSEND holds that belongs in the bundle, sorted into parts. */
export async function collectBundle(pupilId: string, opts: { extended?: boolean } = {}) {
  const docs: BundleDoc[] = [];
  const excluded: Excluded[] = [];
  const users = new Map<string, { name: string; role: string }>();
  const who = async (id?: string | null) => {
    if (!id) return "";
    if (!users.has(id)) {
      const u = await prisma.user.findUnique({ where: { id } });
      users.set(id, { name: u?.name ?? "", role: u?.role ?? "" });
    }
    const u = users.get(id)!;
    return u.name ? `${u.name}${u.role ? `, ${u.role.replaceAll("_", " ").toLowerCase()}` : ""}` : "";
  };

  // Part One: the appeal on record and the LA's decision letters.
  for (const h of await prisma.caseHold.findMany({ where: { pupilId, kind: "APPEAL" } })) {
    docs.push({ key: `hold:${h.id}`, part: 1, title: "Appeal recorded", author: await who(h.openedById), docType: "Appeal record", date: h.openedAt, source: { kind: "text", lines: flatten({ Reference: h.reference, Reason: h.reason, Opened: h.openedAt, Lifted: h.liftedAt }) } });
  }
  const letterAttachments = new Set<string>();
  for (const l of await prisma.laLetter.findMany({ where: { pupilId } })) {
    if (l.attachmentId) letterAttachments.add(l.attachmentId);
    const label = `Local authority letter (${l.kind.replaceAll("_", " ").toLowerCase()})`;
    if (l.attachmentId) continue; // the file itself is picked up below as Part One
    docs.push({ key: `letter:${l.id}`, part: 1, title: label, author: "Local authority", docType: "Letter", date: l.letterDate, source: { kind: "text", lines: flatten({ Kind: l.kind, Date: l.letterDate, Note: l.note }) } });
  }
  for (const e of await prisma.councilEvent.findMany({ where: { pupilId, kind: { in: ["TRIBUNAL_ORDER", "DECISION_LETTER"] } } })) {
    docs.push({ key: `event:${e.id}`, part: 1, title: e.kind === "TRIBUNAL_ORDER" ? "Tribunal order recorded" : "Decision letter recorded", author: await who(e.actorId), docType: "Record", date: e.occurredAt, source: { kind: "text", lines: flatten(e.detailJson) } });
  }

  // Part Two: the plan in force and the advice behind it.
  const plans = await prisma.ehcpVersion.findMany({ where: { pupilId }, orderBy: { versionNumber: "desc" } });
  const plan = plans.find((p) => p.status === "CURRENT") ?? plans[0];
  if (plan) {
    const date = plan.issueDate ?? plan.effectiveDate ?? plan.importedAt ?? plan.createdAt;
    if (plan.originalFileKey && !plan.differsFromOriginal) {
      docs.push({ key: `plan:${plan.id}`, part: 2, title: `EHC plan, version ${plan.versionNumber}`, author: plan.localAuthority || "Local authority", docType: "EHC plan", date, source: { kind: "file", storageKey: plan.originalFileKey } });
    } else {
      const outcomes = await prisma.outcome.findMany({ where: { planVersionId: plan.id } });
      const provision = await prisma.provisionItem.findMany({ where: { planVersionId: plan.id } });
      const lines = [
        `Reference: ${plan.ehcpReference ?? ""}`,
        `Issued: ${fmt(plan.issueDate)}`,
        "",
        "Outcomes (Section E)",
        ...outcomes.map((o) => `${o.itemRef}. ${o.wording}`),
        "",
        "Provision",
        ...provision.map((p) => `Section ${p.section}, ${p.itemRef}. ${p.wordingAsIssued}${p.frequencyText ? ` (${p.frequencyText})` : ""}${p.providedByText ? `. Provided by ${p.providedByText}` : ""}`),
      ];
      docs.push({ key: `plan:${plan.id}`, part: 2, title: `EHC plan, version ${plan.versionNumber} (as held on eSEND)`, author: plan.localAuthority || "Local authority", docType: "EHC plan", date, source: { kind: "text", lines } });
    }
  }
  const adviceReqs = await prisma.adviceRequest.findMany({ where: { pupilId } });
  for (const r of adviceReqs) {
    const versions = (await prisma.adviceVersion.findMany({ where: { adviceRequestId: r.id } })).sort((a, b) => b.version - a.version);
    const v = versions[0];
    if (!v) continue;
    const part = opts.extended && r.adviceType === "HEALTH" ? 5 : opts.extended && r.adviceType === "SOCIAL_CARE" ? 6 : 2;
    docs.push({
      key: `advice:${v.id}`,
      part,
      title: `${r.adviceType.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())} advice`,
      author: r.adviserName,
      docType: "Advice (appendix)",
      date: v.submittedAt,
      source: { kind: "text", lines: [...flatten(v.sectionsJson), ...(v.outcomesJson ? ["", "Suggested outcomes", ...flatten(v.outcomesJson)] : [])] },
    });
  }

  // Part Three: reviews and attainment.
  for (const p of await prisma.reviewPack.findMany({ where: { pupilId } })) {
    if (!p.reportSentAt) continue;
    docs.push({ key: `review:${p.id}`, part: 3, title: "Annual review report", author: await who(p.reportSentById), docType: "Review report", date: p.reportSentAt, source: { kind: "text", lines: [...flatten(p.meetingRecordJson), ...(p.attendanceJson ? ["", ...flatten({ Attendance: p.attendanceJson })] : [])] } });
  }
  const att = await prisma.attainmentSummary.findUnique({ where: { pupilId } });
  if (att) {
    docs.push({
      key: `attainment:${att.id}`,
      part: 3,
      title: "Attainment, progress and attendance summary",
      author: await who(att.updatedById),
      docType: "Summary",
      date: att.updatedAt ?? null,
      source: { kind: "text", lines: flatten({ Subjects: att.subjectsJson, Attendance: att.attendancePercent != null ? `${att.attendancePercent}% (${att.attendancePeriod ?? ""})` : null, "Unauthorised absences": att.unauthorisedAbsences, Suspensions: att.suspensions, Exclusions: att.exclusions, "Part-time timetable": att.partTimeTimetable ? att.partTimeNote || "Yes" : null }) },
    });
  }

  // Part Four: what the settings consulted said.
  for (const c of await prisma.amendmentConsultation.findMany({ where: { pupilId } })) {
    if (!c.responseText) continue;
    docs.push({ key: `consultation:${c.id}`, part: 4, title: `Consultation response from ${c.settingName}`, author: c.settingName, docType: "Consultation response", date: c.respondedAt ?? c.sentAt, source: { kind: "text", lines: [c.responseText] } });
  }

  // Uploaded documents, by type.
  for (const a of await prisma.attachment.findMany({ where: { pupilId } })) {
    const title = a.caption || a.filename;
    const key = `file:${a.id}`;
    if (a.kind === "MEDIA") continue;
    if (a.hiddenAt) { excluded.push({ key, title, reason: "Hidden after consent was withdrawn" }); continue; }
    if (a.sensitivity === "S4") { excluded.push({ key, title, reason: "Restricted safeguarding material" }); continue; }
    if (a.thirdParty && !a.thirdPartyReviewedAt) { excluded.push({ key, title, reason: "About someone else and not yet reviewed by the LA" }); continue; }
    if (a.docType && SKIP_TYPES.has(a.docType)) continue;
    const t = a.docType ?? "OTHER";
    let part = letterAttachments.has(a.id) || PART1_TYPES.has(t) ? 1 : 3;
    if (HEALTH_TYPES.has(t)) part = opts.extended ? 5 : 3;
    if (CARE_TYPES.has(t)) part = opts.extended ? 6 : 3;
    docs.push({ key, part, title, author: a.authorName || (await who(a.uploadedById)), docType: DOC_TYPES[t]?.label ?? "Document", date: a.reportDate ?? (a as { createdAt?: Date }).createdAt ?? null, source: { kind: "file", storageKey: a.storageKey } });
  }

  docs.sort((x, y) => x.part - y.part || (x.date ? +new Date(x.date) : 0) - (y.date ? +new Date(y.date) : 0));
  return { docs, excluded };
}


/** The Tribunal bundle PDF, named and labelled as the Practice Direction asks (para 27). */
export function renderBundle(input: { childName: string; appealNumber: string; hearingDate: string; extended: boolean; redact: string[]; docs: BundleDoc[]; excluded: Excluded[] }) {
  return renderPack({
    parts: PARTS,
    title: `${input.appealNumber} ${input.childName} FINAL BUNDLE ${input.hearingDate}`,
    indexTitle: `Index: ${input.appealNumber}, ${input.childName}`,
    footerLabel: input.appealNumber,
    filename: `${input.appealNumber} ${input.childName} FINAL BUNDLE ${input.hearingDate}.pdf`,
    extended: input.extended,
    redact: input.redact,
    docs: input.docs,
    excluded: input.excluded,
  });
}
