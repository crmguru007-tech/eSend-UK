import { createHash } from "crypto";
import { strToU8, zipSync } from "fflate";
import { prisma } from "./db";
import { readStored } from "./storage";

/**
 * K10 and K11: a complete, self-describing export of a pupil's record (and, at contract end, of a whole
 * school). PLACEHOLDER format until the receiving format and channel are agreed (Q17, for example CTF):
 * a zip with a manifest, every table as JSON and CSV, the original plan files and uploads, and a list of
 * the people referred to. Every file's SHA-256 is in the manifest so the receiver can check nothing changed.
 */
export const BUNDLE_FORMAT = "esend-record-bundle/1";

/** Tables keyed by pupilId, in the same list the disposal code uses. */
const PUPIL_TABLES = [
  "ehcpVersion", "provisionItem", "outcome", "expectedSession", "deliveryRecord", "observation", "comment", "report",
  "concern", "actionItem", "pupilVoice", "aboutMeProfile", "consentRecord", "accessBlock", "pupilAssignment",
  "parentPupilLink", "dualRegistration", "reviewPack", "reviewReportComment", "reviewQuestionnaire", "planAmendmentDraft", "amendmentResponse", "amendmentConsultation", "caseHold", "outcomeStep", "breakGlassAccess", "accessChangeRequest", "dataComplaint", "reviewInvitation", "earlyReviewRequest", "recordHold", "safeguardingShare", "providerNote", "fullRecordGrant", "sarRequest", "attachment", "councilEvent", "sendCase", "assessmentRequest", "graduatedCycle", "familyView", "attainmentSummary", "laLetter", "documentRequest", "adviceRequest", "adviceVersion", "caseLink", "chronologyEntry", "safeguardingNotification", "supportClaim",
] as const;

type Row = Record<string, unknown>;
type Table = { findMany(args: unknown): Promise<Row[]> };
const table = (name: string) => (prisma as unknown as Record<string, Table>)[name];

function csv(rows: Row[]) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
    // Leading = + - @ would run as a formula in a spreadsheet: prefix with an apostrophe.
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n");
}

/** R2: restricted safeguarding content (S4), withheld from a transfer unless a safeguarding lead includes it with a reason. */
export function isRestrictedRow(t: string, r: Row) {
  if (r.sensitivity === "S4") return true;
  // R3 and R7: holds and safeguarding sharing decisions are safeguarding records too.
  if (t === "recordHold" || t === "safeguardingShare" || t === "safeguardingNotification") return true;
  return t === "concern" && r.type === "SAFEGUARDING_ROUTE";
}

async function pupilFiles(pupilId: string, prefix: string, files: Record<string, Uint8Array>, people: Set<string>, opts: { withholdRestricted?: boolean; withheld?: Record<string, number> } = {}) {
  const row = await prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } });
  // Q3: a restricted address goes with restricted content, so a transfer leaves it out unless included.
  const pupil = opts.withholdRestricted && row.addressRestricted ? { ...row, address: row.address ? "Restricted address (withheld)" : null } : row;
  if (opts.withheld && pupil !== row && row.address) opts.withheld.address = 1;
  files[`${prefix}pupil.json`] = strToU8(JSON.stringify(pupil, null, 2));
  const counts: Record<string, number> = {};
  const data: Record<string, Row[]> = {};
  for (const t of PUPIL_TABLES) {
    const all = await table(t).findMany({ where: { pupilId } });
    const rows = opts.withholdRestricted ? all.filter((r) => !isRestrictedRow(t, r)) : all;
    if (opts.withheld && rows.length < all.length) opts.withheld[t] = all.length - rows.length;
    data[t] = rows;
    counts[t] = rows.length;
    if (!rows.length) continue;
    files[`${prefix}records/${t}.json`] = strToU8(JSON.stringify(rows, null, 2));
    files[`${prefix}records/${t}.csv`] = strToU8(csv(rows));
    for (const r of rows) for (const k of ["authorId", "recordedById", "raisedById", "createdById", "uploadedById", "userId", "parentUserId", "assigneeUserId", "contributorUserId"]) if (typeof r[k] === "string") people.add(r[k] as string);
  }
  const ids = (t: string) => data[t].map((r) => r.id as string);
  const children: [string, Row[]][] = [
    ["recordHistory", await prisma.recordHistory.findMany({ where: { OR: [{ deliveryRecordId: { in: ids("deliveryRecord") } }, { observationId: { in: ids("observation") } }] } })],
    ["outcomeRating", await prisma.outcomeRating.findMany({ where: { outcomeId: { in: ids("outcome") } } })],
    ["reviewContribution", await prisma.reviewContribution.findMany({ where: { reviewPackId: { in: ids("reviewPack") } } })],
    ["planAmendment", await prisma.planAmendment.findMany({ where: { planVersionId: { in: ids("ehcpVersion") } } })],
  ];
  for (const [t, rows] of children) {
    counts[t] = rows.length;
    if (rows.length) {
      files[`${prefix}records/${t}.json`] = strToU8(JSON.stringify(rows, null, 2));
      files[`${prefix}records/${t}.csv`] = strToU8(csv(rows));
    }
  }
  for (const p of data.ehcpVersion) {
    if (typeof p.originalFileKey === "string") files[`${prefix}files/plans/v${p.versionNumber}-${String(p.originalFileKey).split(/[\\/]/).pop()}`] = new Uint8Array(await readStored(p.originalFileKey));
  }
  for (const a of data.attachment) {
    if (!a.hiddenAt) files[`${prefix}files/uploads/${a.id}-${String(a.filename).replace(/[^A-Za-z0-9._-]/g, "_")}`] = new Uint8Array(await readStored(a.storageKey as string));
  }
  return counts;
}

async function finish(files: Record<string, Uint8Array>, people: Set<string>, meta: Row) {
  const users = await prisma.user.findMany({ where: { id: { in: [...people] } }, select: { id: true, name: true, role: true } });
  files["people.json"] = strToU8(JSON.stringify(users, null, 2));
  files["README.txt"] = strToU8(
    [
      "eSEND record export",
      `Format: ${BUNDLE_FORMAT}`,
      "pupil.json holds identity details. records/ holds every table as JSON and CSV (same data).",
      "files/ holds original plan documents and uploaded files. people.json names the staff and family members referred to by id.",
      "manifest.json lists every file with its SHA-256 so you can check nothing has changed.",
      "This contains special category personal data. Store and send it securely.",
      "Confidential. Do not share it further without consent or a lawful reason.",
      "Restricted safeguarding records are not included unless the manifest says so; ask the sending school's safeguarding lead.",
    ].join("\r\n")
  );
  const manifest = {
    format: BUNDLE_FORMAT,
    ...meta,
    generatedAt: new Date().toISOString(),
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, createHash("sha256").update(v).digest("hex")])),
  };
  files["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  return { zip: zipSync(files), manifest };
}

/**
 * K10: one pupil, for the receiving school or LA. Restricted safeguarding content (S4) is left out and
 * counted in the manifest (R2), unless `includeRestricted` names the safeguarding lead and their reason;
 * safeguarding files normally travel DSL to DSL by the safeguarding route.
 */
export async function pupilBundle(pupilId: string, opts: { includeRestricted?: { byUserId: string; reason: string } } = {}) {
  const files: Record<string, Uint8Array> = {};
  const people = new Set<string>();
  const withheld: Record<string, number> = {};
  const counts = await pupilFiles(pupilId, "", files, people, { withholdRestricted: !opts.includeRestricted, withheld });
  return finish(files, people, { scope: "PUPIL_TRANSFER", counts, restricted: opts.includeRestricted ? { included: true, ...opts.includeRestricted } : { included: false, withheld } });
}

/** K11: everything a school holds, one folder per pupil, plus its staff list. */
export async function schoolBundle(tenantId: string) {
  const files: Record<string, Uint8Array> = {};
  const people = new Set<string>();
  const pupils = await prisma.pupil.findMany({ where: { tenantId } });
  const counts: Record<string, Record<string, number>> = {};
  for (const p of pupils) counts[p.id] = await pupilFiles(p.id, `pupils/${p.id}/`, files, people);
  const staff = await prisma.user.findMany({ where: { organisationId: tenantId }, select: { id: true, name: true, email: true, role: true, accessRevokedAt: true } });
  files["staff.json"] = strToU8(JSON.stringify(staff, null, 2));
  return finish(files, people, { scope: "CONTRACT_END", tenantId, pupils: pupils.length, counts });
}
