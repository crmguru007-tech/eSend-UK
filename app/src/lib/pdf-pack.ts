/**
 * One bookmarked, indexed, continuously paginated PDF built from documents eSEND holds: used for the SEND
 * Tribunal bundle (W10) and the request evidence pack (T13). Fonts are embedded (Liberation Sans, metrically
 * Arial), with an sRGB output intent and XMP metadata, so the file is written to PDF/A-2b. The PDF/A claim is
 * only made when every page is eSEND's own or comes from an image or a file that is itself PDF/A: a PDF
 * uploaded by someone else is copied as received and may not meet the standard, and then no claim is made.
 */
import { readFile } from "fs/promises";
import path from "path";
import { createHash, randomBytes } from "crypto";
import fontkit from "@pdf-lib/fontkit";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFRawStream, PDFRef, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { readStored, sniffType } from "./storage";

export type PartDef = { title: string; limit?: number; extendedOnly?: boolean; emptyText?: string };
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

export const fmtDate = (d: Date | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }) : "Undated");
const fmt = fmtDate;

const ASSETS = () => path.join(process.cwd(), "assets", "pdf");
let assetCache: Promise<{ regular: Buffer; bold: Buffer; icc: Buffer }> | null = null;
function assets() {
  assetCache ??= Promise.all([readFile(path.join(ASSETS(), "LiberationSans-Regular.ttf")), readFile(path.join(ASSETS(), "LiberationSans-Bold.ttf")), readFile(path.join(ASSETS(), "sRGB.icc"))]).then(([regular, bold, icc]) => ({ regular, bold, icc }));
  return assetCache;
}

async function fonts(doc: PDFDocument) {
  const a = await assets();
  doc.registerFontkit(fontkit);
  return { font: await doc.embedFont(a.regular, { subset: true }), bold: await doc.embedFont(a.bold, { subset: true }) };
}

/** Whether an uploaded PDF says it is PDF/A in its own metadata. */
function declaresPdfA(src: PDFDocument) {
  const m = src.catalog.lookup(PDFName.of("Metadata"));
  if (!(m instanceof PDFRawStream)) return false;
  try {
    return /pdfaid:part/.test(Buffer.from(m.getContents()).toString("latin1"));
  } catch {
    return false;
  }
}


const PAGE_W = 595.28; // A4
const PAGE_H = 841.89;
const MARGIN = 56;
const SIZE = 12;
const LINE = 16;

/** Typographic punctuation made plain; characters outside Latin-1 become "?" so every glyph is in the embedded font. */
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
export type PackResult = {
  bytes: Uint8Array;
  filename: string;
  totalPages: number;
  docs: BuiltDoc[];
  parts: { part: number; title: string; pages: number; limit?: number; overLimit: boolean }[];
  excluded: Excluded[];
  /** True when the whole file is written to PDF/A-2b (see the note at the top). */
  pdfa: boolean;
};

/** Renders the pack. Builds the documents first so the index can give real page numbers. */
export async function renderPack(input: {
  parts: Record<number, PartDef>;
  title: string;
  indexTitle: string;
  footerLabel: string;
  filename: string;
  extended?: boolean;
  redact: string[];
  docs: BundleDoc[];
  excluded: Excluded[];
}): Promise<PackResult> {
  const PARTS = input.parts;
  const now = new Date();
  const out = await PDFDocument.create();
  out.setTitle(pdfSafe(input.title), { showInWindowTitleBar: true });
  out.setProducer("eSEND");
  out.setCreator("eSEND");
  out.setCreationDate(now);
  out.setModificationDate(now);
  out.setLanguage("en-GB");
  const { font, bold } = await fonts(out);
  let allPdfA = true;
  const width = PAGE_W - MARGIN * 2;
  const clean = (s: string) => pdfSafe(redactText(s, input.redact));
  const excluded = [...input.excluded];

  // 1. Each document's pages, in a scratch document.
  const body = await PDFDocument.create();
  const { font: bfont, bold: bbold } = await fonts(body);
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
          if (!declaresPdfA(src)) allPdfA = false;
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
    r.kind === "part" ? LINE * (emptyPart(r.part) && PARTS[r.part].emptyText !== "" ? 3 : 2) : LINE * Math.max(1, titleOf(r.i).length, authorOf(r.i).length)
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
  // Save and reload first: embedded fonts are only written out on save.
  const bodyDoc = await PDFDocument.load(await body.save({ useObjectStreams: false }));
  for (const p of await out.copyPages(bodyDoc, bodyDoc.getPageIndices())) out.addPage(p);
  const pageRef = (n: number) => out.getPage(n - 1).ref;

  let pi = 0;
  let y = 0;
  const startIndexPage = () => {
    const page = indexPageObjs[pi];
    y = PAGE_H - MARGIN;
    page.drawText(pdfSafe(input.indexTitle), { x: MARGIN, y, size: 14, font: bold });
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
      if (emptyPart(r.part) && PARTS[r.part].emptyText !== "") {
        page.drawText(PARTS[r.part].emptyText ?? "No documents held on eSEND for this part.", { x: MARGIN + 40, y, size: SIZE - 1, font, color: rgb(0.35, 0.35, 0.35) });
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
    page.drawText(pdfSafe(input.footerLabel), { x: 20, y: 20, size: 8, font, color: rgb(0.3, 0.3, 0.3) });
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

  writePdfA(out, input.title, now, (await assets()).icc, allPdfA);

  const parts = Object.keys(PARTS)
    .map(Number)
    .filter((p) => input.extended || !PARTS[p].extendedOnly)
    .map((p) => {
      const pages = docs.filter((d) => d.part === p).reduce((s, d) => s + d.pages, 0);
      return { part: p, title: PARTS[p].title, pages, limit: PARTS[p].limit, overLimit: PARTS[p].limit !== undefined && pages > PARTS[p].limit! };
    });
  return {
    bytes: await out.save({ useObjectStreams: false }),
    filename: safeFilename(input.filename),
    pdfa: allPdfA,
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
      F: 4, // printable, as PDF/A requires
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

export const safeFilename = (s: string) => s.replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim();

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** PDF/A-2b: XMP metadata (claiming PDF/A only when `claim`) matching the document information, an sRGB output intent and a file identifier. */
function writePdfA(doc: PDFDocument, title: string, at: Date, icc: Buffer, claim: boolean) {
  const iso = at.toISOString().replace(/\.\d{3}Z$/, "Z");
  const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
   <dc:format>application/pdf</dc:format>
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmlEsc(pdfSafe(title))}</rdf:li></rdf:Alt></dc:title>
   <xmp:CreatorTool>eSEND</xmp:CreatorTool>
   <xmp:CreateDate>${iso}</xmp:CreateDate>
   <xmp:ModifyDate>${iso}</xmp:ModifyDate>
   <xmp:MetadataDate>${iso}</xmp:MetadataDate>
   <pdf:Producer>eSEND</pdf:Producer>
${claim ? "   <pdfaid:part>2</pdfaid:part>\n   <pdfaid:conformance>B</pdfaid:conformance>\n" : ""}  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const ctx = doc.context;
  const meta = ctx.register(ctx.stream(Buffer.from(xmp, "utf8"), { Type: "Metadata", Subtype: "XML" }));
  doc.catalog.set(PDFName.of("Metadata"), meta);
  const profile = ctx.register(ctx.flateStream(icc, { N: 3 }));
  const intent = ctx.obj({
    Type: "OutputIntent",
    S: "GTS_PDFA1",
    OutputConditionIdentifier: PDFHexString.fromText("sRGB IEC61966-2.1"),
    Info: PDFHexString.fromText("sRGB IEC61966-2.1"),
    DestOutputProfile: profile,
  });
  doc.catalog.set(PDFName.of("OutputIntents"), ctx.obj([intent]));
  const id = PDFHexString.of(createHash("md5").update(randomBytes(16)).update(title).digest("hex"));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
}
