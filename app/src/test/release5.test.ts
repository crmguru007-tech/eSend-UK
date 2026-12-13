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

describe("T14 secure email of the request pack", () => {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  async function draft() {
    currentUser = u.parentA;
    const created = await requests.POST(new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "create", pupilId: "jamie", route: "R1" }) }));
    const newId = created.ok ? ((await created.json()).request.id as string) : "";
    const r = db.assessmentRequest.rows.find((x) => x.id === newId)!;
    r.laDirectoryId = "dir1";
    return r.id as string;
  }
  const act = (body: unknown) => requests.POST(new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const view = async () => (await (await requests.GET(new Request("http://t/api?pupilId=jamie"))).json()).requests[0];

  beforeEach(() => {
    sent.length = 0;
    db.orgSetting.rows.push({ id: "mode1", organisationId: "la1", key: "COUNCIL_MODE", value: "OFF_PLATFORM" });
    db.laDirectoryEntry.rows.push({ id: "dir1", name: "LA One SEND team", intakeChannel: "SECURE_EMAIL", intakeEmail: "send.requests@laone.gov.uk" });
    delete process.env.MAIL_SECURE_PROVIDER;
    process.env.MAIL_SECURE_HTTP_URL = "https://relay.test/send";
    process.env.MAIL_SECURE_HTTP_TOKEN = "relay-token";
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ messageId: "msg-123" });
    }));
  });

  it("is not offered until a secure relay is configured, and only to a secure public-sector domain", async () => {
    await draft();
    expect((await view()).secureEmail).toMatchObject({ available: false, reason: "NOT_CONFIGURED" });
    process.env.MAIL_SECURE_PROVIDER = "http";
    expect((await view()).secureEmail).toMatchObject({ available: true, to: "send.requests@laone.gov.uk" });
    db.laDirectoryEntry.rows[0].intakeEmail = "sendteam@gmail.com";
    expect((await view()).secureEmail).toMatchObject({ available: false, reason: "DOMAIN_NOT_SECURE" });
    vi.unstubAllGlobals();
  });

  it("sends one PDF to the published address, requires TLS, records the proof and starts the clock", async () => {
    process.env.MAIL_SECURE_PROVIDER = "http";
    const id = await draft();
    expect((await act({ action: "sendSecure", id })).status).toBe(400);
    const res = await act({ action: "sendSecure", id, confirm: true });
    vi.unstubAllGlobals();
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    const msg = sent[0].body as { to: string; requireTls: boolean; attachments: { filename: string; contentBase64: string }[] };
    expect(sent[0].url).toBe("https://relay.test/send");
    expect(msg.to).toBe("send.requests@laone.gov.uk");
    expect(msg.requireTls).toBe(true);
    expect(Buffer.from(msg.attachments[0].contentBase64, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    const r = db.assessmentRequest.rows.find((x) => x.id === id)!;
    expect(r).toMatchObject({ status: "SUBMITTED", channel: "SECURE_EMAIL", reference: "msg-123" });
    expect(String(r.deliveryNote)).toMatch(/SHA-256 [0-9a-f]{64}/);
    expect(r.decisionDueBy).toBeTruthy();
    expect(db.auditEvent.rows.some((a) => a.action === "SECURE_EMAIL_SENT")).toBe(true);
  });

  it("a relay failure leaves the request unsent and says so", async () => {
    process.env.MAIL_SECURE_PROVIDER = "http";
    const id = await draft();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    const res = await act({ action: "sendSecure", id, confirm: true });
    vi.unstubAllGlobals();
    expect(res.status).toBe(502);
    expect(db.assessmentRequest.rows.find((x) => x.id === id)!.status).toBe("DRAFT");
    expect(db.auditEvent.rows.some((a) => a.action === "SECURE_EMAIL_FAILED")).toBe(true);
  });

  it("is refused when the council is on eSEND", async () => {
    process.env.MAIL_SECURE_PROVIDER = "http";
    db.orgSetting.rows.find((x) => x.id === "mode1")!.value = "NATIVE";
    const id = await draft();
    expect((await act({ action: "sendSecure", id, confirm: true })).status).toBe(409);
    vi.unstubAllGlobals();
  });
});

describe("W6 drafts for every text box", async () => {
  const k = await import("@/lib/draft-keeper");
  it("keys by page, label and position; restores only recent drafts", () => {
    expect(k.draftKey("/app/pupils/1", "Reason", 0)).toBe("esend-draft:auto:/app/pupils/1#Reason#0");
    const now = Date.now();
    expect(k.decodeDraft(k.encodeDraft("hello", now - 1000), now)).toBe("hello");
    expect(k.decodeDraft(k.encodeDraft("old", now - k.DRAFT_MAX_AGE_MS - 1), now)).toBeNull();
    expect(k.decodeDraft("not json", now)).toBeNull();
    expect(k.decodeDraft(k.encodeDraft("", now), now)).toBeNull();
  });
  it("forgets when the app empties the box, keeps when the box goes away", () => {
    expect(k.afterChange("typed", "", true)).toBe("forget");
    expect(k.afterChange("typed", "typed", false)).toBe("keep");
    expect(k.afterChange("typ", "typed", true)).toBe("save");
    expect(k.afterChange("", "", true)).toBe("keep");
  });
});

describe("S3 timescale sign-off", () => {
  it("a council admin cannot sign off their own proposal", async () => {
    const settings = await import("@/app/api/settings/route");
    const changes = await import("@/app/api/settings/changes/route");
    currentUser = { ...u.laAdmin1, authAt: new Date() } as SessionUser;
    const put = await settings.PUT(new Request("http://t/api?tenantId=schoolA", { method: "PUT", body: JSON.stringify({ reviewAdviserNoticeWeeks: 8, reason: "Health asked for more notice" }) }));
    const id = (await put.json()).proposal.id;
    const own = await changes.POST(new Request("http://t", { method: "POST", body: JSON.stringify({ id, action: "approve", note: "fine" }) }));
    expect(own.status).toBe(403);
    expect((await own.json()).error).toBe("OWN_PROPOSAL");
    expect((await changes.POST(new Request("http://t", { method: "POST", body: JSON.stringify({ id, action: "withdraw" }) }))).status).toBe(200);
    expect(db.settingChange.rows[0].status).toBe("WITHDRAWN");
  });
});

describe("W14 first-use tour", async () => {
  const { tourFor, guidesFor } = await import("@/lib/help-guides");
  it("walks each role through its own main guide, then safeguarding and where help lives", () => {
    const ta = tourFor("TA", false);
    expect(ta[1].title).toMatch(/^Record a session: step 1 of/);
    expect(ta.at(-2)!.title).toBe("If you are worried about a child");
    expect(tourFor("PARENT", true)[1].title).toMatch(/^See and update what you share/);
    expect(tourFor("LA_ADMIN", false)[1].title).toMatch(/^Council/);
    expect(guidesFor("TA", false).some((g) => g.title === "Raise a safeguarding concern")).toBe(true);
  });
});
