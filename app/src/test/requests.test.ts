import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";
import { readyToSend } from "./request-ready";

const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});

const requests = await import("@/app/api/requests/route");
const pack = await import("@/app/api/requests/[id]/pack/route");
const graduated = await import("@/app/api/graduated/route");
const views = await import("@/app/api/pupils/[id]/views/route");
const consent = await import("@/app/api/pupils/[id]/consent/route");
const { sendRequestPrompts } = await import("@/lib/requests");
const { readiness, addWorkingDays, requestPrompts } = await import("@/lib/request-rules");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const post = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const list = async () => (await requests.GET(new Request("http://t/api?pupilId=jamie"))).json();
const act = (body: Record<string, unknown>) => requests.POST(post(body));
const setMode = (laId: string, mode: string) => db.orgSetting.rows.push({ id: `m-${laId}`, organisationId: laId, key: "COUNCIL_MODE", value: mode });

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  Object.assign(db.pupil.rows[0], { dateOfBirth: new Date("2016-05-01"), upn: "A123" });
  Object.assign(db.pupil.rows[1], { dateOfBirth: new Date("2015-02-01") });
  db.pupilAssignment.rows.push({ id: "as0", pupilId: "jamie", userId: "taA", active: true });
  db.user.rows.push({ id: "headA", email: "headA@test", name: "Head A", role: "HEADTEACHER", organisationId: "schoolA", accessRevokedAt: null });
});

async function parentDraft() {
  as(u.parentA);
  const res = await act({ action: "create", pupilId: "jamie", route: "R1" });
  expect(res.status).toBe(200);
  return (await res.json()).request.id as string;
}

describe("one child, one case (T1, T18)", () => {
  it("opens one case per child, reuses an open request and refuses a request when a plan is in place", async () => {
    const id = await parentDraft();
    expect(db.sendCase.rows).toHaveLength(1);
    expect(db.sendCase.rows[0].status).toBe("READINESS_DRAFT");
    const again = await act({ action: "create", pupilId: "jamie", route: "R1" });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ error: "REQUEST_EXISTS", existingId: id });
    db.ehcpVersion.rows.push({ id: "planBeaCur", pupilId: "bea", tenantId: "schoolB", status: "CURRENT", versionNumber: 1 });
    as(u.parentB);
    expect((await (await requests.POST(post({ action: "create", pupilId: "bea", route: "R1" }))).json()).error).toBe("PLAN_IN_PLACE");
    expect(db.sendCase.rows.find((c) => c.pupilId === "bea")!.status).toBe("FINAL_ISSUED");
  });

  it("flags another child in the same LA with the same name and date of birth, to the school but not the family", async () => {
    db.pupil.rows.push({ id: "jamie2", tenantId: "schoolA", legalName: "jamie  SMITH", dateOfBirth: new Date("2016-05-01"), status: "ACTIVE" });
    await parentDraft();
    const r = db.assessmentRequest.rows[0];
    expect(r.possibleDuplicatesJson).toEqual([{ pupilId: "jamie2", schoolId: "schoolA", why: ["same name and date of birth"] }]);
    expect((await list()).requests[0].possibleDuplicatesJson).toBeNull();
  });
});

describe("who can start which route (T7, T9)", () => {
  it("lets the parent use R1 but not the school route, the SENCo R4, and nobody else", async () => {
    as(u.parentA);
    expect((await list()).routes).toEqual(["R1", "R9"]);
    expect((await act({ action: "create", pupilId: "jamie", route: "R4" })).status).toBe(403);
    as(u.taA);
    expect((await list()).routes).toEqual([]);
    expect((await act({ action: "create", pupilId: "jamie", route: "R4" })).status).toBe(403);
    as(u.sencoA);
    expect((await list()).routes).toContain("R4");
  });

  it("lets the SENCo submit on behalf of a parent, who stays the rights-holder and can work on the draft", async () => {
    as(u.sencoA);
    expect((await act({ action: "create", pupilId: "jamie", route: "R1" })).status).toBe(400);
    const r = (await (await act({ action: "create", pupilId: "jamie", route: "R1", onBehalfOfUserId: "parentA" })).json()).request;
    expect(r).toMatchObject({ onBehalfOfUserId: "parentA", requesterUserId: "sencoA" });
    as(u.parentA);
    const mine = await list();
    expect(mine.requests[0].editable).toBe(true);
    expect((await act({ action: "save", id: r.id, sections: { needs: "Reading" } })).status).toBe(200);
  });
});

describe("building and sending a parent request to an LA on eSEND (T5, T6, T7, T11, T14)", () => {
  it("autosaves, shows what is missing without blocking, and sends it to the LA once confirmed", async () => {
    const id = await parentDraft();
    expect((await act({ action: "save", id, sections: { needs: "Reading and speech", why: "Little progress after two years", junk: "x" } })).status).toBe(200);
    expect(db.assessmentRequest.rows[0].sectionsJson).toEqual({ needs: "Reading and speech", why: "Little progress after two years" });
    let r = (await list()).requests[0];
    const status = (k: string) => r.readiness.find((i: { key: string }) => i.key === k).status;
    expect(status("request")).toBe("PRESENT");
    expect(status("consent")).toBe("MISSING");
    expect(status("parentViews")).toBe("MISSING");
    expect((await views.PUT(post({ answers: { worries: "Falling behind" } }, "PUT"), p("jamie"))).status).toBe(200);
    expect((await consent.POST(post({ purpose: "ASSESSMENT_REQUEST", granted: true }), p("jamie"))).status).toBe(200);
    expect((await consent.POST(post({ purpose: "ASSESSMENT_REQUEST", granted: true, method: "PAPER", evidenceNote: "x" }), p("jamie"))).status).toBe(400);
    expect((await act({ action: "save", id, evidence: { ep: { status: "HELD_ELSEWHERE", note: "EP report from 2025" } } })).status).toBe(200);
    r = (await list()).requests[0];
    expect(status("consent")).toBe("PRESENT");
    expect(status("parentViews")).toBe("PRESENT");
    expect(status("ep")).toBe("HELD_ELSEWHERE");
    expect(status("apdr")).toBe("MISSING");

    // The LA cannot see a draft.
    as(u.la1);
    expect((await list()).requests).toHaveLength(0);
    as(u.parentA);
    expect((await act({ action: "submit", id })).status).toBe(400);
    expect((await act({ action: "submit", id, confirm: true })).status).toBe(200);
    const sent = db.assessmentRequest.rows[0];
    expect(sent).toMatchObject({ status: "SUBMITTED", channel: "ESEND", laMode: "NATIVE" });
    expect(sent.acknowledgedAt).toEqual(sent.submittedAt);
    expect(new Date(sent.decisionDueBy as Date).getTime() - new Date(sent.submittedAt as Date).getTime()).toBe(42 * 86_400_000);
    expect(db.sendCase.rows[0].status).toBe("SUBMITTED");
    expect(db.councilEvent.rows.map((e) => [e.kind, e.source])).toEqual([["REQUEST_RECEIVED", "LA_SCREEN"]]);
    const told = db.notification.rows.filter((n) => n.kind === "request").map((n) => n.userId);
    expect(told).toEqual(expect.arrayContaining(["parentA", "sencoA", "la1user", "laAdmin1"]));
    expect(told).not.toContain("la2user");
    expect((await act({ action: "save", id, sections: { needs: "changed" } })).status).toBe(403);

    as(u.la1);
    const la = await list();
    expect(la.requests[0].tracker.stage).toBe("Request sent");
    as(u.la2);
    expect((await requests.GET(new Request("http://t/api?pupilId=jamie"))).status).toBe(403);
  });
});

describe("a school request to an LA off eSEND (T8, T13, T14, T15, T17)", () => {
  async function schoolDraft() {
    setMode("la1", "OFF_PLATFORM");
    as(u.sencoA);
    const r = (await (await act({ action: "create", pupilId: "jamie", route: "R4" })).json()).request;
    expect((await act({ action: "save", id: r.id, sections: { needs: "Speech", why: "No progress" }, familyInformed: true, familyInformedAt: "2026-12-01", familyView: "DISAGREES" })).status).toBe(200);
    return r.id as string;
  }

  it("records the family's disagreement, and builds a pack that leaves restricted items out", async () => {
    const id = await schoolDraft();
    db.attachment.rows.push(
      { id: "f1", pupilId: "jamie", tenantId: "schoolA", filename: "salt-report.pdf", kind: "EVIDENCE", fileType: "pdf", checksum: "abc", sensitivity: "S1", hiddenAt: null, createdAt: new Date("2026-10-01") },
      { id: "f2", pupilId: "jamie", tenantId: "schoolA", filename: "safeguarding-note.pdf", kind: "EVIDENCE", fileType: "pdf", checksum: "def", sensitivity: "S4", hiddenAt: null, createdAt: new Date("2026-10-02") }
    );
    Object.assign(db.pupil.rows[0], { address: "Refuge, 2 Hidden Rd", addressRestricted: true });
    as(u.parentA);
    expect((await list()).requests).toHaveLength(0);
    as(u.sencoA);
    const html = await (await pack.GET(new Request("http://t/api?format=html"), p(id))).text();
    expect(html).toContain("section 36 of the Children and Families Act 2014");
    expect(html).toContain("THEY DO NOT AGREE");
    expect(html).toContain("salt-report.pdf");
    expect(html).not.toContain("safeguarding-note.pdf");
    expect(html).not.toContain("Hidden Rd");
    const manifest = await (await pack.GET(new Request("http://t/api?format=manifest"), p(id))).json();
    expect(manifest).toMatchObject({ route: "R4", withheld: { restrictedSafeguardingFiles: 1, restrictedAddress: true }, familyView: { view: "DISAGREES" } });
    expect(manifest.letterSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("needs the channel, recipient and a tracking reference for post, then shows the family the tracker and chases", async () => {
    const id = await schoolDraft();
    as(u.sencoA);
    // 360 feedback (video 11): the council hears nothing until the evidence is collated and the parent agrees.
    const blocked = await (await act({ action: "submit", id, confirm: true })).json();
    expect(blocked.error).toBe("NOT_READY_TO_SEND");
    expect(blocked.blockers[0]).toContain("parent or carer has not yet agreed");
    expect(blocked.blockers.some((b: string) => b.startsWith("Pre-submission checks not ticked"))).toBe(true);
    expect(db.councilEvent.rows).toHaveLength(0);
    expect((await act(readyToSend(id))).status).toBe(200);
    expect((await (await act({ action: "submit", id, confirm: true })).json()).error).toBe("CHANNEL_REQUIRED");
    expect((await (await act({ action: "submit", id, confirm: true, channel: "POST", recipient: "SEN Team, LA One" })).json()).error).toBe("TRACKING_REFERENCE_REQUIRED");
    const sentAt = new Date(Date.now() - 10 * 86_400_000).toISOString();
    expect((await act({ action: "submit", id, confirm: true, channel: "POST", recipient: "SEN Team, LA One", reference: "RR123GB", sentAt })).status).toBe(200);
    expect(db.sendCase.rows[0].status).toBe("SUBMITTED_EXTERNAL");
    expect(db.councilEvent.rows.map((e) => [e.kind, e.implementation, e.source])).toEqual([["REQUEST_RECEIVED", "OFF_PLATFORM", "RECORDED_BY_SCHOOL"]]);
    as(u.la1);
    expect((await list()).requests).toHaveLength(0);
    as(u.parentA);
    const fam = (await list()).requests[0];
    expect(fam.tracker).toMatchObject({ stage: "Request sent", who: "The council" });
    expect(fam.tracker.prompts.map((x: { kind: string }) => x.kind)).toEqual(["CHASE"]);
    expect(fam.tracker.prompts[0].message).toContain("Please confirm you received it");

    expect(await sendRequestPrompts()).toEqual({ chased: 1, week6: 0 });
    expect(await sendRequestPrompts()).toEqual({ chased: 0, week6: 0 });
    expect(await sendRequestPrompts(new Date(Date.now() + 40 * 86_400_000))).toEqual({ chased: 0, week6: 1 });
    expect(db.notification.rows.some((n) => n.userId === "parentA" && n.kind === "statutory")).toBe(true);

    as(u.sencoA);
    expect((await act({ action: "acknowledge", id, at: new Date().toISOString() })).status).toBe(200);
    as(u.parentA);
    expect((await list()).requests[0].tracker.prompts).toEqual([]);
  });
});

describe("graduated approach record (T2)", () => {
  it("lets the SENCo write cycles, staff add what they saw, and families see only reviewed cycles", async () => {
    as(u.sencoA);
    const c = (await (await graduated.POST(post({ action: "save", pupilId: "jamie", startDate: "2026-09-01", needsSummary: "Phonics", provision: [{ what: "Phonics group", who: "TA", frequency: "4 x 30 min", groupSize: "4", weeks: "10" }] }))).json()).cycle;
    expect(c.cycleNumber).toBe(1);
    expect((await graduated.POST(post({ action: "save", pupilId: "jamie", id: c.id, reviewed: true }))).status).toBe(400);
    as(u.taA);
    expect((await graduated.POST(post({ action: "save", pupilId: "jamie", startDate: "2026-09-01" }))).status).toBe(403);
    expect((await graduated.POST(post({ action: "contribute", id: c.id, text: "Blending improving" }))).status).toBe(200);
    as(u.parentA);
    expect((await (await graduated.GET(new Request("http://t/api?pupilId=jamie"))).json()).cycles).toHaveLength(0);
    as(u.sencoA);
    expect((await graduated.POST(post({ action: "save", pupilId: "jamie", id: c.id, reviewDate: "2026-11-30", reviewNotes: "Some progress", nextStep: "ADJUST", reviewed: true }))).status).toBe(200);
    as(u.parentA);
    expect((await (await graduated.GET(new Request("http://t/api?pupilId=jamie"))).json()).cycles).toHaveLength(1);
  });
});

describe("request rules", () => {
  it("counts working days and keeps the readiness list advisory", () => {
    expect(addWorkingDays(new Date("2026-12-11T10:00:00Z"), 5).toISOString().slice(0, 10)).toBe("2026-12-18");
    const items = readiness({ route: "R3", age: 17, sectionsDone: false, assessmentConsent: false, authorityGiven: true, aboutMe: false, parentViews: 1, linkedParents: 2, youngPersonViews: false, reviewedCycles: 0, files: 0, manual: {}, documents: ["authority"] });
    expect(items.find((i) => i.key === "authority")!.status).toBe("PRESENT");
    expect(items.find((i) => i.key === "parentViews")!.note).toBe("1 of 2 parents have given views");
    expect(items.some((i) => i.key === "post16")).toBe(true);
    expect(items.some((i) => i.key === "earlyYears")).toBe(false);
    expect(requestPrompts({ status: "DRAFT", submittedAt: null, acknowledgedAt: null, decisionDueBy: null }, "READINESS_DRAFT")).toEqual([]);
  });
});
