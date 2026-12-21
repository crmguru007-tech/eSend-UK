import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** W10: the SEND Tribunal bundle. */
const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers(),
}));

const route = await import("@/app/api/pupils/[id]/tribunal-bundle/route");
const { redactText, pdfSafe } = await import("@/lib/tribunal-bundle");

const store = mkdtempSync(join(tmpdir(), "bundle-"));
process.env.STORAGE_LOCAL_PATH = store;
let u: ReturnType<typeof seedTwoSchools>;
const p = { params: Promise.resolve({ id: "jamie" }) };
const post = (body: unknown) => route.POST(new Request("http://t", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), p);

/** The text on the pages, through poppler's pdftotext when it is installed (the fonts are embedded subsets). */
function pageText(bytes: Buffer): string | null {
  const f = join(store, `t-${Date.now()}.pdf`);
  writeFileSync(f, bytes);
  const r = spawnSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout : null;
}

async function pdfOf(pages: number) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage().drawText(`EP report page ${i + 1}`, { x: 50, y: 700, font: f, size: 12 });
  return Buffer.from(await d.save());
}

beforeEach(async () => {
  u = seedTwoSchools(db);
  Object.assign(db.ehcpVersion.rows.find((r) => r.id === "planJamie")!, { versionNumber: 2, status: "CURRENT", issueDate: new Date("2026-02-01"), ehcpReference: "EHC-1" });
  Object.assign(db.outcome.rows.find((r) => r.id === "outJamie")!, { itemRef: "E1", wording: "Jamie will read with his sister Ella" });
  Object.assign(db.provisionItem.rows.find((r) => r.id === "provJamie")!, { section: "F", wordingAsIssued: "Weekly speech therapy", frequencyText: "weekly" });
  Object.assign(db.reviewPack.rows.find((r) => r.id === "packJamie")!, { reportSentAt: new Date("2026-06-01"), meetingRecordJson: { progress: "Good progress" } });
  writeFileSync(join(store, "ep.pdf"), await pdfOf(3));
  writeFileSync(join(store, "word.docx"), Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]));
  db.attachment.rows.push(
    { id: "a1", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "ep.pdf", storageKey: "ep.pdf", docType: "EP_REPORT", authorName: "Dr Ed Psych", reportDate: new Date("2026-01-10"), sensitivity: "S2", uploadedById: "sencoA" },
    { id: "a2", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "notes.docx", storageKey: "word.docx", docType: "OTHER", sensitivity: "S2", uploadedById: "sencoA" },
    { id: "a3", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "dsl.pdf", storageKey: "ep.pdf", sensitivity: "S4", uploadedById: "sencoA" },
    { id: "a4", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "sibling.pdf", storageKey: "ep.pdf", thirdParty: true, sensitivity: "S2", uploadedById: "sencoA" },
    { id: "a5", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "paed.pdf", storageKey: "ep.pdf", docType: "PAEDIATRIC", sensitivity: "S2", uploadedById: "sencoA", reportDate: new Date("2025-11-01") }
  );
  db.caseHold.rows.push({ id: "h1", pupilId: "jamie", tenantId: "schoolA", kind: "APPEAL", reason: "Appeal against Section I", reference: "SE123/26/00001", openedById: "la1user", openedAt: new Date("2026-03-01") });
  currentUser = { ...u.la1, authAt: new Date() } as SessionUser;
});

describe("W10 Tribunal bundle", () => {
  it("only the LA for the child's area can build it", async () => {
    currentUser = u.sencoA;
    expect((await post({ preview: true })).status).toBe(403);
    currentUser = { ...u.la2, authAt: new Date() } as SessionUser;
    expect([403, 404]).toContain((await post({ preview: true })).status);
  });

  it("preview sorts documents into parts, in date order, numbered straight through after the index", async () => {
    const r = await post({ preview: true, appealNumber: "SE123/26/00001", hearingDate: "2027-02-10" });
    expect(r.status).toBe(200);
    const m = await r.json();
    expect(m.filename).toBe("SE123 26 00001 Jamie Smith FINAL BUNDLE 2027-02-10.pdf");
    const byKey = Object.fromEntries(m.documents.map((d: { key: string }) => [d.key, d]));
    expect(byKey["hold:h1"].part).toBe(1);
    expect(byKey["plan:planJamie"].part).toBe(2);
    expect(byKey["file:a1"]).toMatchObject({ part: 3, pages: 3, author: "Dr Ed Psych" });
    // Not an extended appeal: health goes with the educational information.
    expect(byKey["file:a5"].part).toBe(3);
    const part3 = m.documents.filter((d: { part: number }) => d.part === 3);
    const dates = part3.map((d: { date: string | null }) => (d.date ? +new Date(d.date) : 0));
    expect([...dates].sort((a, b) => a - b)).toEqual(dates);
    // Continuous pagination: each document starts where the previous ended.
    for (let i = 1; i < m.documents.length; i++) expect(m.documents[i].firstPage).toBe(m.documents[i - 1].firstPage + m.documents[i - 1].pages);
    expect(m.documents[0].firstPage).toBe(2);
    const reasons = m.excluded.map((e: { key: string; reason: string }) => `${e.key} ${e.reason}`).join("|");
    expect(reasons).toContain("file:a2 Word file");
    expect(reasons).toContain("file:a3 Restricted safeguarding");
    expect(reasons).toContain("file:a4 About someone else");
    expect(m.parts.map((x: { part: number }) => x.part)).toEqual([1, 2, 3, 4, 7]);
  });

  it("extended appeals put health in Part Five", async () => {
    const m = await (await post({ preview: true, extended: true })).json();
    expect(m.documents.find((d: { key: string }) => d.key === "file:a5").part).toBe(5);
    expect(m.parts.map((x: { part: number }) => x.part)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("the LA can leave a document out", async () => {
    const m = await (await post({ preview: true, exclude: ["file:a1"] })).json();
    expect(m.documents.some((d: { key: string }) => d.key === "file:a1")).toBe(false);
    expect(m.leftOutByYou).toEqual([{ key: "file:a1", title: "ep.pdf" }]);
  });

  it("download needs the appeal number, hearing date and a recent sign-in", async () => {
    expect((await post({ hearingDate: "2027-02-10" })).status).toBe(400);
    currentUser = { ...u.la1, authAt: new Date(Date.now() - 60 * 60 * 1000) } as SessionUser;
    expect((await post({ appealNumber: "SE1", hearingDate: "2027-02-10" })).status).toBe(401);
  });

  it("builds a real PDF: index, page numbers, bookmarks, opens at 100%, redacts names, audited", async () => {
    const r = await post({ appealNumber: "SE123/26/00001", hearingDate: "2027-02-10", redact: ["Ella"] });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toContain("FINAL BUNDLE 2027-02-10.pdf");
    const bytes = Buffer.from(await r.arrayBuffer());
    if (process.env.BUNDLE_OUT) writeFileSync(process.env.BUNDLE_OUT, bytes); // to look at it by eye
    const doc = await PDFDocument.load(bytes);
    const meta = await (await post({ preview: true, appealNumber: "SE123/26/00001", hearingDate: "2027-02-10", redact: ["Ella"] })).json();
    expect(doc.getPageCount()).toBe(meta.totalPages);
    expect(doc.catalog.get(PDFName.of("Outlines"))).toBeTruthy();
    expect(doc.catalog.get(PDFName.of("OpenAction"))).toBeTruthy();
    expect(doc.isEncrypted).toBe(false);
    const text = pageText(bytes);
    if (text !== null) {
      expect(text).toContain(`Page 1 of ${meta.totalPages}`);
      expect(text).toContain("Index: SE123/26/00001, Jamie Smith");
      expect(text).toContain("Part Two: EHC plan and appendices");
      expect(text).toMatch(/E1\. Jamie will read with his sister \[REDACTED\]/);
      expect(text).not.toContain("sister Ella");
      expect(text).toContain("EP report page 3");
    }
    // Fonts are embedded (no standard 14 fonts) and the PDF/A parts are there.
    const raw = bytes.toString("latin1");
    expect(raw).toContain("/FontFile2");
    expect(raw).toContain("/GTS_PDFA1");
    // The uploaded EP report is not itself PDF/A, so no PDF/A claim is made for the whole file.
    expect(meta.pdfa).toBe(false);
    expect(raw).not.toContain("pdfaid:part");
    // Without uploaded PDFs every page is eSEND's own and the file says it is PDF/A-2b.
    const own = await post({ appealNumber: "SE1", hearingDate: "2027-02-10", exclude: ["file:a1", "file:a5"] });
    const ownBytes = Buffer.from(await own.arrayBuffer());
    if (process.env.BUNDLE_OUT) writeFileSync(process.env.BUNDLE_OUT.replace(/\.pdf$/, "-own.pdf"), ownBytes);
    const ownRaw = ownBytes.toString("latin1");
    expect(ownRaw).toContain("<pdfaid:part>2</pdfaid:part>");
    expect(ownRaw).not.toMatch(/\/BaseFont \/Helvetica/);
    const audit = db.auditEvent.rows.find((a) => a.action === "TRIBUNAL_BUNDLE_BUILT")!;
    expect(audit.afterJson).toMatchObject({ appealNumber: "SE123/26/00001", redactedNames: 1 });
  });

  it("redaction and text cleaning", () => {
    expect(redactText("Ella and ELLA went", ["ella"])).toBe("[REDACTED] and [REDACTED] went");
    expect(redactText("a.b", ["."])).toBe("a.b");
    expect(pdfSafe("“Hi” – ok ✓ 中")).toBe('"Hi" - ok ? ?');
  });
});
