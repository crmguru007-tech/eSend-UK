import { officialPlanLine } from "./plan-banner";
import { PFA_LABELS } from "./outcome-progress-labels";
import { strToU8, zipSync } from "fflate";
import { ratingLabel } from "./ratings";
import { DECISION_RIGHTS, OUTCOME_PROGRESS, PROVISION_EFFECTIVE, RECOMMENDATION_LABELS, type MeetingRecord, type Recommendation } from "./review-rules";

/**
 * I5: the circulated (frozen) review pack as a Word document and as an accessible web page that can be
 * printed or saved as PDF. Layout is a neutral placeholder until the LA's template is agreed (Q12); the
 * content comes only from the frozen snapshot, so every copy matches what was circulated.
 * Accessibility: real headings in order, a document language, table header rows that repeat, no text in images.
 */
export type Block = { h: 1 | 2 | 3; text: string } | { p: string } | { table: { headers: string[]; rows: string[][] } };

type Snapshot = {
  pupil?: { name?: string; yearGroup?: string | null };
  plan?: { version?: number; issueDate?: string | null; localAuthority?: string | null } | null;
  pfaDue?: boolean;
  meetingDate?: string | null;
  frozenAt?: string;
  label?: string;
  aboutMe?: string | null;
  provision?: { ref: string; wording: string; frequency: string | null; delivered: number; notDelivered: number; reasons: string[]; rateText?: string | null; gapGroups?: string[] }[];
  outcomes?: { ref: string; wording: string; baseline: string | null; target: string | null; latestRating: string | null; childViews?: { at: string; body: string; helpedBy: string | null }[]; pfaTags?: string[] }[];
  observations?: { at: string; body: string }[];
  pupilVoice?: { at: string; body: string; method?: string; helpedBy?: string | null }[];
  contributions?: { from: string; kind: string; receivedAt: string | null; body: string | null }[];
  outstanding?: string[];
  unrecordedSessions?: number;
  attendance?: { percent: number; period: string; source: string } | null;
  questionnaires?: { title: string; from: string; returnedAt: string | null; helpedBy: string | null; childAgrees?: boolean | null; lines: string[] }[];
};

const day = (d?: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "not set");

export function packBlocks(s: Snapshot): Block[] {
  const b: Block[] = [{ h: 1, text: `Annual review pack: ${s.pupil?.name ?? "pupil"}` }];
  b.push({ p: `Year group: ${s.pupil?.yearGroup ?? "not recorded"}. Review meeting: ${day(s.meetingDate)}. Plan version ${s.plan?.version ?? "unknown"}, issued ${day(s.plan?.issueDate)}.` });
  b.push({ p: `Circulated ${day(s.frozenAt)}. ${s.label ?? ""}`.trim() });
  if (s.plan?.version) b.push({ p: `${officialPlanLine({ versionNumber: s.plan.version, issueDate: s.plan.issueDate, localAuthority: s.plan.localAuthority })} Sections B, F and I are legally binding.` });
  if (s.aboutMe) b.push({ h: 2, text: "About me" }, { p: s.aboutMe });
  if (s.pupilVoice?.length) {
    b.push({ h: 2, text: "My views" });
    for (const v of s.pupilVoice) b.push({ p: `${day(v.at)}${v.helpedBy ? ` (with help from ${v.helpedBy})` : ""}: ${v.body}` });
  }
  b.push({ h: 2, text: "Provision and how much was delivered" });
  b.push({
    table: {
      headers: ["Ref", "Provision as written", "How often", "Delivered against expected", "Reasons for the rest"],
      rows: (s.provision ?? []).map((p) => [
        p.ref,
        p.wording,
        p.frequency ?? "",
        p.rateText ?? `${p.delivered} delivered, ${p.notDelivered} not delivered`,
        (p.gapGroups?.length ? p.gapGroups : p.reasons).join("; "),
      ]),
    },
  });
  if (s.unrecordedSessions) b.push({ p: `${s.unrecordedSessions} expected sessions have no record.` });
  b.push({ h: 2, text: "Attendance" });
  b.push({ p: s.attendance ? `${s.attendance.percent}% attendance, ${s.attendance.period} (${s.attendance.source}).` : "Attendance was not entered before the pack was circulated." });
  b.push({ h: 2, text: "Outcomes and progress" });
  b.push({
    table: {
      headers: ["Ref", "Outcome", "Starting point", "Target", "Latest approved rating"],
      rows: (s.outcomes ?? []).map((o) => [o.ref, o.wording, o.baseline ?? "", o.target ?? "", o.latestRating ? ratingLabel(o.latestRating) : "not yet rated"]),
    },
  });
  const views = (s.outcomes ?? []).filter((o) => o.childViews?.length);
  if (views.length) {
    b.push({ h: 3, text: "What I think about my progress" });
    for (const o of views) for (const v of o.childViews ?? []) b.push({ p: `${o.ref}, ${day(v.at)}${v.helpedBy ? ` (with help from ${v.helpedBy})` : ""}: ${v.body}` });
  }
  if (s.pfaDue) {
    b.push({ h: 3, text: "Preparing for adulthood" });
    for (const [tag, label] of Object.entries(PFA_LABELS)) {
      const mine = (s.outcomes ?? []).filter((o) => o.pfaTags?.includes(tag));
      b.push({ p: `${label}: ${mine.length ? mine.map((o) => o.ref).join(", ") : "no outcomes yet. The review should discuss this area."}` });
    }
    const untagged = (s.outcomes ?? []).filter((o) => !o.pfaTags?.length);
    if (untagged.length) b.push({ p: `Not yet linked to a preparing-for-adulthood area: ${untagged.map((o) => o.ref).join(", ")}.` });
  }
  if (s.observations?.length) {
    b.push({ h: 2, text: "Approved observations" });
    for (const o of s.observations) b.push({ p: `${day(o.at)}: ${o.body}` });
  }
  if (s.questionnaires?.length) {
    b.push({ h: 2, text: "Questionnaires" });
    for (const q of s.questionnaires) {
      b.push({ h: 3, text: `${q.title}: ${q.from}` });
      if (!q.lines.length) b.push({ p: "Not returned before the pack was circulated." });
      else {
        if (q.helpedBy) b.push({ p: `Completed with help from ${q.helpedBy}${q.childAgrees === false ? "; the child did not agree it says what they meant" : q.childAgrees ? "; the child agreed it says what they meant" : ""}.` });
        b.push({ p: q.lines.join("\n") });
      }
    }
  }
  b.push({ h: 2, text: "Contributions" });
  if (!s.contributions?.length) b.push({ p: "No contributions were received before the pack was circulated." });
  for (const c of s.contributions ?? []) b.push({ h: 3, text: `${c.from} (received ${day(c.receivedAt)})` }, { p: c.body ?? "" });
  if (s.outstanding?.length) b.push({ p: `Not received when circulated: ${s.outstanding.join(", ")}.` });
  b.push({ p: CONFIDENTIAL_FOOTER });
  return b;
}

/** Q7: every export of the plan, the pack or the report carries this. */
export const CONFIDENTIAL_FOOTER =
  "Confidential. This document contains personal information about a child or young person. Do not share it further without consent or a lawful reason.";

/**
 * O7: the review report, from the meeting record (MGT-03 order). Delivery figures come from the circulated
 * pack when there is one, so the report and the pack agree.
 */
export function reportBlocks(
  r: MeetingRecord,
  ctx: { pupilName: string; yearGroup: string | null; planVersion: number | null; snapshot?: Snapshot | null; adviceReceived: { from: string; receivedAt: string | null }[]; decision?: { decision: string; at: string | null; note: string | null } | null }
): Block[] {
  const b: Block[] = [{ h: 1, text: `Annual review report: ${ctx.pupilName}` }];
  b.push({ p: `Year group: ${ctx.yearGroup ?? "not recorded"}. Meeting held ${day(r.heldAt)}. Plan version ${ctx.planVersion ?? "unknown"}.` });
  b.push({ p: "This report records the annual review meeting. The local authority decides whether to maintain, amend or cease the plan." });
  b.push({ h: 2, text: "Who took part" }, { p: `Attended: ${r.attendees.join(", ")}.` });
  if (r.invitedAbsent.length) b.push({ p: `Invited but did not attend: ${r.invitedAbsent.join(", ")}.` });
  b.push({ h: 2, text: "Advice and information received" });
  b.push({ p: ctx.adviceReceived.length ? ctx.adviceReceived.map((a) => `${a.from} (${day(a.receivedAt)})`).join("; ") : "None received before the meeting." });
  b.push({ h: 2, text: "The child or young person's views" }, { p: `How they took part: ${r.childParticipation}` });
  if (r.childViews) b.push({ p: r.childViews });
  b.push({ h: 2, text: "The parents' or carers' views" }, { p: r.parentViews || "Not recorded." });
  b.push({ h: 2, text: "Progress towards outcomes" });
  b.push({ table: { headers: ["Ref", "Outcome", "Decision", "Notes"], rows: r.outcomes.map((o) => [o.ref, o.wording, OUTCOME_PROGRESS[o.progress], o.note]) } });
  b.push({ h: 2, text: "Provision delivered and whether it was effective" });
  const rate = new Map((ctx.snapshot?.provision ?? []).map((p) => [p.ref, p.rateText ?? `${p.delivered} delivered`]));
  b.push({ table: { headers: ["Ref", "Provision", "Delivered against expected", "Effective?", "Notes"], rows: r.provision.map((p) => [p.ref, p.wording, rate.get(p.ref) ?? "", PROVISION_EFFECTIVE[p.effective], p.note]) } });
  if (ctx.snapshot?.attendance) b.push({ h: 2, text: "Attendance" }, { p: `${ctx.snapshot.attendance.percent}% attendance, ${ctx.snapshot.attendance.period} (${ctx.snapshot.attendance.source}).` });
  if (r.pfaDiscussion) b.push({ h: 2, text: "Preparing for adulthood" }, { p: r.pfaDiscussion });
  b.push({ h: 2, text: "Recommendation" }, { p: RECOMMENDATION_LABELS[r.recommendation] });
  if (r.amendments.length) {
    b.push({ table: { headers: ["Section", "Proposed change", "Reason", "Evidence"], rows: r.amendments.map((a) => [a.section, a.proposed, a.reason, a.evidence]) } });
  }
  if (r.ceaseReasons) b.push({ p: `Reasons: ${r.ceaseReasons}` });
  if (ctx.decision) {
    const d = ctx.decision.decision as Recommendation;
    b.push({ h: 2, text: "Local authority decision" }, { p: `${RECOMMENDATION_LABELS[d] ?? d}, recorded ${day(ctx.decision.at)}.${ctx.decision.note ? ` ${ctx.decision.note}` : ""}` });
    if (DECISION_RIGHTS[d]) b.push({ p: DECISION_RIGHTS[d] });
  }
  b.push({ p: CONFIDENTIAL_FOOTER });
  return b;
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function toHtml(blocks: Block[], title: string) {
  const body = blocks
    .map((x) => {
      if ("h" in x) return `<h${x.h}>${esc(x.text)}</h${x.h}>`;
      if ("p" in x) return x.p.split(/\n+/).map((l) => `<p>${esc(l)}</p>`).join("");
      return `<table><thead><tr>${x.table.headers.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${x.table.rows
        .map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`)
        .join("")}</tbody></table>`;
    })
    .join("\n");
  return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{font:12pt/1.5 Arial,sans-serif;color:#0b0c0c;max-width:50rem;margin:2rem auto;padding:0 1rem}h1{font-size:20pt}h2{font-size:15pt;margin-top:1.5em}h3{font-size:12.5pt}
table{border-collapse:collapse;width:100%;margin:.5em 0}th,td{border:1px solid #505a5f;padding:.3em .5em;text-align:left;vertical-align:top}thead th{background:#f3f2f1}
thead{display:table-header-group}tr{page-break-inside:avoid}@media print{body{margin:0}.no-print{display:none}}</style></head>
<body><p class="no-print">To make a PDF, use your browser's Print option and choose Save as PDF.</p>
<main>${body}</main></body></html>`;
}

export function toDocx(blocks: Block[], title: string): Uint8Array {
  const x = (t: string) => esc(t).replace(/\n/g, "</w:t><w:br/><w:t xml:space=\"preserve\">");
  const para = (t: string, style?: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t xml:space="preserve">${x(t)}</w:t></w:r></w:p>`;
  const cell = (t: string, header: boolean) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr><w:p><w:r>${header ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${x(t)}</w:t></w:r></w:p></w:tc>`;
  const body = blocks
    .map((b) => {
      if ("h" in b) return para(b.text, `Heading${b.h}`);
      if ("p" in b) return para(b.p);
      const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${b.table.headers.map((h) => cell(h, true)).join("")}</w:tr>`;
      const rows = b.table.rows.map((r) => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r.map((c) => cell(c, false)).join("")}</w:tr>`).join("");
      return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblCaption w:val="${esc(b.table.headers.join(", "))}"/></w:tblPr>${head}${rows}</w:tbl>${para("")}`;
    })
    .join("");
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const heading = (n: number, size: number) =>
    `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
    ),
    "docProps/core.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:language>en-GB</dc:language></cp:coreProperties>`
    ),
    "word/styles.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="24"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr></w:style>${heading(1, 36)}${heading(2, 30)}${heading(3, 26)}<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr></w:style></w:styles>`
    ),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`),
  };
  return zipSync(files);
}
