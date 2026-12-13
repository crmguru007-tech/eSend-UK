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
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRef, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { prisma } from "./db";
import { readStored, sniffType } from "./storage";
import { DOC_TYPES } from "./documents";

export const PARTS: Record<number, { title: string; limit?: number; extendedOnly?: boolean }> = {
  1: { title: "Part One: Core Tribunal bundle", limit: 100 },
  2: { title: "Part Two: EHC plan and appendices", limit: 150 },
  3: { title: "Part Three: Educational information" },
  4: { title: "Part Four: Educational placement information" },
  5: { title: "Part Five: Health information", extendedOnly: true },
  6: { title: "Part Six: Social care information", extendedOnly: true },
  7: { title: "Part Seven: Final working document", limit: 25 },
};

const HEALTH_TYPES = new Set(["PAEDIATRIC", "CAMHS", "HEALTHCARE_PLAN", "OT_REPORT"]);
const CARE_TYPES = new Set(["EARLY_HELP"]);
const PART1_TYPES = new Set(["LA_LETTER", "AUTHORITY"]);
const SKIP_TYPES = new Set(["CONSENT_FORM"]);

export type BundleSource = { kind: "text"; lines: string[] } | { kind: "file"; storageKey: string };
export type BundleDoc = {
  key: string;
  part: number;
  title: string;
  author: string;
  docType: string;
  date: Date | null;
  source: BundleSource;
};
export type Excluded = { key: string; title: string; reason: string };

const fmt = (d: Date | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }) : "Undated");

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

// ---- PDF ----

const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 56;
const SIZE = 12;
const LINE = 16;

/** Helvetica in a standard PDF only carries Latin-1 and a few extras; anything else becomes "?". */
export function pdfSafe(s: string) {
  return s.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "?");
}

export function redactText(s: string, names: string[]) {
  let out = s;
  for (const n of names.map((x) => x.trim()).filter((x) => x.length >= 2)) {
    out = out.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[REDACTED]");
  }
  return out;
}

function wrap(text: string, font: PDFFont, width: number) {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (!para.trim()) { out.push(""); continue; }
    let line = "";
    for (const word of para.split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, SIZE) <= width) { line = next; continue; }
      if (line) out.push(line);
      line = word;
      while (font.widthOfTextAtSize(line, SIZE) > width) {
        let cut = line.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), SIZE) > width) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out;
}

export type BuiltDoc = BundleDoc & { firstPage: number; pages: number };
export type BundleResult = {
  bytes: Uint8Array;
  filename: string;
  totalPages: number;
  docs: BuiltDoc[];
  parts: { part: number; title: string; pages: number; limit?: number; overLimit: boolean }[];
  excluded: Excluded[];
};

/** Renders the bundle. Builds the documents first so the index can give real page numbers. */
export async function renderBundle(input: {
  childName: string;
  appealNumber: string;
  hearingDate: string;
  extended: boolean;
  redact: string[];
  docs: BundleDoc[];
  excluded: Excluded[];
}): Promise<BundleResult> {
  const out = await PDFDocument.create();
  out.setTitle(pdfSafe(`${input.appealNumber} ${input.childName} FINAL BUNDLE ${input.hearingDate}`));
  out.setProducer("eSEND");
  const font = await out.embedFont(StandardFonts.Helvetica);
  const bold = await out.embedFont(StandardFonts.HelveticaBold);
  const width = PAGE_W - MARGIN * 2;
  const clean = (s: string) => pdfSafe(redactText(s, input.redact));
  const excluded = [...input.excluded];

  // 1. Each document's pages, in a scratch document.
  const body = await PDFDocument.create();
  const bfont = await body.embedFont(StandardFonts.Helvetica);
  const bbold = await body.embedFont(StandardFonts.HelveticaBold);
  const built: { doc: BundleDoc; start: number; pages: number }[] = [];
  const included = input.docs.filter((d) => input.extended || !PARTS[d.part].extendedOnly);
  for (const d of included) {
    const start = body.getPageCount();
    if (d.source.kind === "file") {
      let bytes: Buffer;
      try {
        bytes = await readStored(d.source.storageKey);
      } catch {
        excluded.push({ key: d.key, title: d.title, reason: "File could not be read from storage" });
        continue;
      }
      const type = sniffType(bytes);
      if (type === "pdf") {
        try {
          const src = await PDFDocument.load(bytes, { ignoreEncryption: false });
          for (const p of await body.copyPages(src, src.getPageIndices())) body.addPage(p);
        } catch {
          excluded.push({ key: d.key, title: d.title, reason: "PDF is damaged or password-protected; re-save it without a password" });
          continue;
        }
      } else if (type === "png" || type === "jpeg") {
        const img = type === "png" ? await body.embedPng(bytes) : await body.embedJpg(bytes);
        const page = body.addPage([PAGE_W, PAGE_H]);
        const scale = Math.min(width / img.width, (PAGE_H - MARGIN * 2) / img.height, 1);
        page.drawImage(img, { x: MARGIN, y: PAGE_H - MARGIN - img.height * scale, width: img.width * scale, height: img.height * scale });
      } else if (type === "text") {
        writeText(body, bfont, bbold, clean(d.title), clean(bytes.toString("utf8")).split("\n"), width);
      } else {
        excluded.push({ key: d.key, title: d.title, reason: type === "docx" ? "Word file: save it as PDF and upload it again" : "File type cannot go in a PDF bundle" });
        continue;
      }
    } else {
      writeText(body, bfont, bbold, clean(d.title), [`${clean(d.author)} - ${fmt(d.date)}`, "", ...d.source.lines.map(clean)], width);
    }
    built.push({ doc: d, start, pages: body.getPageCount() - start });
  }

  // 2. The index: one row per document under its part heading.
  const rows: ({ kind: "part"; part: number } | { kind: "doc"; i: number })[] = [];
  for (const part of Object.keys(PARTS).map(Number)) {
    if (PARTS[part].extendedOnly && !input.extended) continue;
    rows.push({ kind: "part", part });
    built.forEach((b, i) => b.doc.part === part && rows.push({ kind: "doc", i }));
  }
  const titleOf = (i: number) => wrap(clean(`${built[i].doc.title} (${built[i].doc.docType})`), font, 230);
  const authorOf = (i: number) => wrap(clean(built[i].doc.author || "-"), font, 120);
  const emptyPart = (part: number) => !built.some((b) => b.doc.part === part);
  const rowHeights = rows.map((r) =>
    r.kind === "part" ? LINE * (emptyPart(r.part) ? 3 : 2) : LINE * Math.max(1, titleOf(r.i).length, authorOf(r.i).length)
  );
  const usable = PAGE_H - MARGIN * 2 - LINE * 5;
  let indexPages = 1;
  let acc = 0;
  for (const h of rowHeights) {
    if (acc + h > usable) { indexPages++; acc = 0; }
    acc += h;
  }
  const docs: BuiltDoc[] = [];
  let pageNo = indexPages + 1;
  for (const b of built) {
    docs.push({ ...b.doc, firstPage: pageNo, pages: b.pages });
    pageNo += b.pages;
  }
  const totalPages = pageNo - 1;

  // 3. Assemble: index pages, then the documents.
  const indexPageObjs: PDFPage[] = [];
  for (let i = 0; i < indexPages; i++) indexPageObjs.push(out.addPage([PAGE_W, PAGE_H]));
  for (const p of await out.copyPages(body, body.getPageIndices())) out.addPage(p);
  const pageRef = (n: number) => out.getPage(n - 1).ref;

  let pi = 0;
  let y = 0;
  const startIndexPage = () => {
    const page = indexPageObjs[pi];
    y = PAGE_H - MARGIN;
    page.drawText(pdfSafe(`Index: ${input.appealNumber}, ${input.childName}`), { x: MARGIN, y, size: 14, font: bold });
    y -= LINE * 2;
    for (const [label, x] of [["Page", MARGIN], ["Document", MARGIN + 40], ["Author and position", MARGIN + 280], ["Date", MARGIN + 410]] as const) {
      page.drawText(label, { x, y, size: SIZE, font: bold });
    }
    y -= LINE * 1.5;
  };
  startIndexPage();
  let used = 0;
  rows.forEach((r, k) => {
    if (used + rowHeights[k] > usable) { pi++; used = 0; startIndexPage(); }
    used += rowHeights[k];
    const page = indexPageObjs[pi];
    if (r.kind === "part") {
      y -= LINE * 0.5;
      page.drawText(PARTS[r.part].title, { x: MARGIN, y, size: SIZE, font: bold });
      y -= LINE * 1.5;
      if (emptyPart(r.part)) {
        page.drawText(r.part === 7 ? "To be added as the Tribunal directs." : "No documents held on eSEND for this part.", { x: MARGIN + 40, y, size: SIZE - 1, font, color: rgb(0.35, 0.35, 0.35) });
        y -= LINE;
      }
      return;
    }
    const d = docs[r.i];
    const titleLines = titleOf(r.i);
    const authorLines = authorOf(r.i);
    const top = y;
    page.drawText(String(d.firstPage), { x: MARGIN, y, size: SIZE, font });
    titleLines.forEach((t, j) => page.drawText(t, { x: MARGIN + 40, y: y - j * LINE, size: SIZE, font, color: rgb(0, 0.2, 0.6) }));
    authorLines.forEach((t, j) => page.drawText(t, { x: MARGIN + 280, y: y - j * LINE, size: SIZE, font }));
    page.drawText(fmt(d.date), { x: MARGIN + 410, y, size: SIZE - 1, font });
    y -= LINE * Math.max(titleLines.length, authorLines.length);
    addLink(out, page, [MARGIN, y + LINE - 4, MARGIN + 270, top + SIZE], pageRef(d.firstPage));
  });

  // 4. Page numbers straight through, and the header line.
  for (let n = 1; n <= totalPages; n++) {
    const page = out.getPage(n - 1);
    const { width: w } = page.getSize();
    const label = `Page ${n} of ${totalPages}`;
    page.drawText(label, { x: w / 2 - font.widthOfTextAtSize(label, 10) / 2, y: 20, size: 10, font });
    page.drawText(pdfSafe(input.appealNumber), { x: 20, y: 20, size: 8, font, color: rgb(0.3, 0.3, 0.3) });
  }

  // 5. Bookmarks: the index, each part, each document.
  const outline: Outline[] = [{ title: "Index", page: 1, children: [] }];
  for (const part of Object.keys(PARTS).map(Number)) {
    const inPart = docs.filter((d) => d.part === part);
    if (!inPart.length) continue;
    outline.push({ title: PARTS[part].title, page: inPart[0].firstPage, children: inPart.map((d) => ({ title: `${d.title}, ${d.author || "unknown"}, ${fmt(d.date)}`, page: d.firstPage, children: [] })) });
  }
  addOutline(out, outline.map((o) => ({ ...o, title: pdfSafe(o.title), children: o.children.map((c) => ({ ...c, title: clean(c.title) })) })));
  out.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
  // Para 29: open at 100%.
  out.catalog.set(PDFName.of("OpenAction"), out.context.obj([pageRef(1), PDFName.of("XYZ"), PDFNull, PDFNull, PDFNumber.of(1)]));

  const parts = Object.keys(PARTS)
    .map(Number)
    .filter((p) => input.extended || !PARTS[p].extendedOnly)
    .map((p) => {
      const pages = docs.filter((d) => d.part === p).reduce((s, d) => s + d.pages, 0);
      return { part: p, title: PARTS[p].title, pages, limit: PARTS[p].limit, overLimit: PARTS[p].limit !== undefined && pages > PARTS[p].limit! };
    });
  const safeName = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return {
    bytes: await out.save({ useObjectStreams: false }),
    filename: safeName(`${input.appealNumber} ${input.childName} FINAL BUNDLE ${input.hearingDate}.pdf`),
    totalPages,
    docs,
    parts,
    excluded,
  };
}

function writeText(doc: PDFDocument, font: PDFFont, bold: PDFFont, title: string, lines: string[], width: number) {
  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;
  for (const t of wrap(title, bold, width)) {
    page.drawText(t, { x: MARGIN, y, size: 14, font: bold });
    y -= LINE * 1.2;
  }
  y -= LINE * 0.5;
  for (const l of lines.flatMap((x) => wrap(x, font, width))) {
    if (y < MARGIN + LINE) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
    if (l) page.drawText(l, { x: MARGIN, y, size: SIZE, font });
    y -= LINE;
  }
}

function addLink(doc: PDFDocument, page: PDFPage, rect: number[], target: PDFRef) {
  const annot = doc.context.register(
    doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: rect,
      Border: [0, 0, 0],
      Dest: [target, PDFName.of("XYZ"), PDFNull, PDFNull, PDFNull],
    })
  );
  const existing = page.node.lookup(PDFName.of("Annots"));
  if (existing instanceof PDFArray) existing.push(annot);
  else page.node.set(PDFName.of("Annots"), doc.context.obj([annot]));
}

type Outline = { title: string; page: number; children: Outline[] };

function addOutline(doc: PDFDocument, items: Outline[]) {
  const ctx = doc.context;
  const rootRef = ctx.nextRef();
  const build = (list: Outline[], parent: PDFRef): { first: PDFRef; last: PDFRef; count: number } | null => {
    if (!list.length) return null;
    const refs = list.map(() => ctx.nextRef());
    const count = list.length;
    list.forEach((item, i) => {
      const kids = build(item.children, refs[i]);
      const dict: Record<string, unknown> = {
        Title: PDFHexString.fromText(item.title),
        Parent: parent,
        Dest: [doc.getPage(item.page - 1).ref, PDFName.of("XYZ"), PDFNull, PDFNull, PDFNull],
      };
      if (i > 0) dict.Prev = refs[i - 1];
      if (i < list.length - 1) dict.Next = refs[i + 1];
      if (kids) {
        dict.First = kids.first;
        dict.Last = kids.last;
        dict.Count = PDFNumber.of(-kids.count); // collapsed
      }
      ctx.assign(refs[i], ctx.obj(dict as never));
    });
    return { first: refs[0], last: refs[refs.length - 1], count };
  };
  const top = build(items, rootRef);
  if (!top) return;
  ctx.assign(rootRef, ctx.obj({ Type: "Outlines", First: top.first, Last: top.last, Count: PDFNumber.of(top.count) }));
  doc.catalog.set(PDFName.of("Outlines"), rootRef);
}
