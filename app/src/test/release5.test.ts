import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { spawnSync } from "child_process";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** Finishing our side: R7 paper requests and the one-PDF evidence pack (T13). */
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

const store = mkdtempSync(join(tmpdir(), "r5-"));
process.env.STORAGE_LOCAL_PATH = store;
const paper = await import("@/app/api/requests/paper/route");
const requests = await import("@/app/api/requests/route");
const pack = await import("@/app/api/requests/[id]/pack/route");
const { decisionDue } = await import("@/lib/request-rules");
const { sectionsFromBlocks } = await import("@/lib/evidence-pack");

let u: ReturnType<typeof seedTwoSchools>;
const DAY = 86_400_000;

async function pdfBytes(text: string) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage().drawText(text, { x: 50, y: 700, font: f, size: 12 });
  return Buffer.from(await d.save());
}

async function paperForm(fields: Record<string, string>, file?: Buffer) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  if (file) fd.append("file", new Blob([new Uint8Array(file)], { type: "application/pdf" }), "scan.pdf");
  return paper.POST(new Request("http://t/api/requests/paper", { method: "POST", body: fd }));
}

beforeEach(() => {
  u = seedTwoSchools(db);
  Object.assign(db.pupil.rows.find((p) => p.id === "jamie")!, { dateOfBirth: new Date("2016-05-01") });
  currentUser = null;
});

describe("R7 paper requests", () => {
  const received = new Date(Date.now() - 10 * DAY).toISOString().slice(0, 10);

  it("only council staff for the child's area can enter one, and the scan is required", async () => {
    currentUser = u.sencoA;
    expect((await paperForm({ pupilId: "jamie", route: "R1", requesterName: "Pat Smith", receivedOn: received }, await pdfBytes("x"))).status).toBe(403);
    currentUser = u.la2;
    expect([403, 404]).toContain((await paperForm({ pupilId: "jamie", route: "R1", requesterName: "Pat Smith", receivedOn: received }, await pdfBytes("x"))).status);
    currentUser = u.la1;
    expect((await paperForm({ pupilId: "jamie", route: "R1", requesterName: "Pat Smith", receivedOn: received })).status).toBe(400);
    expect((await paperForm({ pupilId: "jamie", route: "R6", requesterName: "Pat Smith", receivedOn: received }, await pdfBytes("x"))).status).toBe(400);
    const future = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    expect((await paperForm({ pupilId: "jamie", route: "R1", requesterName: "Pat Smith", receivedOn: future }, await pdfBytes("x"))).status).toBe(400);
    expect(db.attachment.rows).toHaveLength(0);
  });

  it("runs the 6-week clock from the day it arrived, keeps the scan, and tells the family and school", async () => {
    currentUser = u.la1;
    const res = await paperForm({ pupilId: "jamie", route: "R1", requesterName: "Pat Smith", receivedOn: received, note: "Letter from mum" }, await pdfBytes("Dear council"));
    expect(res.status).toBe(200);
    const r = db.assessmentRequest.rows[0];
    expect(r).toMatchObject({ intake: "PAPER", route: "R1", status: "SUBMITTED", requesterName: "Pat Smith", channel: "PAPER" });
    expect(+(r.submittedAt as Date)).toBe(+new Date(received));
    expect(+(r.decisionDueBy as Date)).toBe(+decisionDue(new Date(received)));
    expect(db.attachment.rows[0]).toMatchObject({ id: r.paperAttachmentId, caption: "Paper request as received" });
    expect(db.sendCase.rows[0].status).toBe("SUBMITTED");
    expect(db.councilEvent.rows.some((e) => e.kind === "REQUEST_RECEIVED" && +(e.occurredAt as Date) === +new Date(received))).toBe(true);
    expect(db.notification.rows.some((n) => n.userId === "parentA")).toBe(true);
    expect(db.auditEvent.rows.some((a) => a.action === "REQUEST_PAPER_RECORDED")).toBe(true);
    // The family sees it with the tracker.
    currentUser = u.parentA;
    const list = await (await requests.GET(new Request("http://t/api?pupilId=jamie"))).json();
    expect(list.requests[0].intake).toBe("PAPER");
    // A second one is refused while this is open, before any file is stored.
    currentUser = u.la1;
    const again = await paperForm({ pupilId: "jamie", route: "R1", requesterName: "Pat Smith", receivedOn: received }, await pdfBytes("x"));
    expect(again.status).toBe(409);
    expect(db.attachment.rows).toHaveLength(1);
  });
});

describe("T13 evidence pack as one PDF", () => {
  it("splits the request into bookmarked sections", () => {
    const s = sectionsFromBlocks([{ p: "Dear SEND team" }, { h: 2, text: "The request" }, { h: 3, text: "Needs" }, { p: "Reading" }, { h: 2, text: "Consent" }, { table: { headers: ["A", "B"], rows: [["1", "2"]] } }], "Covering letter");
    expect(s.map((x) => x.title)).toEqual(["Covering letter", "The request", "Consent"]);
    expect(s[1].lines).toContain("Reading");
    expect(s[2].lines[0]).toBe("A | B");
  });

  it("builds one PDF with the request and evidence, withholds restricted files, and claims PDF/A only when true", async () => {
    currentUser = u.parentA;
    const created = await requests.POST(new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", pupilId: "jamie", route: "R1" }) }));
    const id = (await created.json()).request.id as string;
    writeFileSync(join(store, "ep.pdf"), await pdfBytes("EP report body"));
    db.attachment.rows.push(
      { id: "e1", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "ep.pdf", storageKey: "ep.pdf", fileType: "pdf", docType: "EP_REPORT", authorName: "Dr Psych", reportDate: new Date("2026-01-01"), sensitivity: "S2", createdAt: new Date() },
      { id: "e2", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "dsl.pdf", storageKey: "ep.pdf", fileType: "pdf", sensitivity: "S4", createdAt: new Date() }
    );
    const res = await pack.GET(new Request(`http://t/api/requests/${id}/pack?format=pdf`), { params: Promise.resolve({ id }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("x-esend-pdfa")).toBe("none");
    const bytes = Buffer.from(await res.arrayBuffer());
    const doc = await PDFDocument.load(bytes);
    expect(doc.catalog.get(PDFName.of("Outlines"))).toBeTruthy();
    expect(doc.getPageCount()).toBe(Number(res.headers.get("x-esend-pages")));
    const f = join(store, "pack.pdf");
    writeFileSync(f, bytes);
    const t = spawnSync("pdftotext", ["-layout", f, "-"], { encoding: "utf8" });
    if (t.status === 0) {
      expect(t.stdout).toContain("Part One: The request");
      expect(t.stdout).toContain("EP report body");
      expect(t.stdout).not.toContain("dsl.pdf");
    }
    // Without the uploaded PDF, the whole file is eSEND's own and is PDF/A-2b.
    db.attachment.rows.length = 0;
    const own = await pack.GET(new Request(`http://t/api/requests/${id}/pack?format=pdf`), { params: Promise.resolve({ id }) });
    expect(own.headers.get("x-esend-pdfa")).toBe("2b");
    if (process.env.PACK_OUT) writeFileSync(process.env.PACK_OUT, Buffer.from(await own.arrayBuffer()));
  });
});
