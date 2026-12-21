import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});

const reviews = await import("@/app/api/reviews/route");
const questionnaires = await import("@/app/api/reviews/questionnaires/route");
const amenders = await import("@/app/api/la/amenders/route");
const decisionRoute = await import("@/app/api/reviews/[id]/decision/route");
const amendRoute = await import("@/app/api/plans/amend/route");
const councilModeRoute = await import("@/app/api/admin/council-mode/route");
const { cleanAnswers } = await import("@/lib/review-questionnaire");
const addressRoute = await import("@/app/api/pupils/[id]/address/route");
const pupilsRoute = await import("@/app/api/pupils/route");
const { pupilBundle } = await import("@/lib/export-bundle");
const { unzipSync, strFromU8 } = await import("fflate");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const pp = (id: string) => ({ params: Promise.resolve({ id }) });
const get = () => new Request("http://t/api");
const post = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.reviewPack.rows.length = 0;
  db.reviewQuestionnaire.rows.length = 0;
  db.pupilAssignment.rows.push({ id: "as0", pupilId: "jamie", userId: "taA", active: true });
  Object.assign(db.ehcpVersion.rows[0], { status: "CURRENT", issueDate: new Date("2026-01-15") });
  Object.assign(db.pupil.rows[0], { yearGroup: "Year 5", dateOfBirth: new Date("2016-05-01") });
  Object.assign(db.provisionItem.rows[0], { wordingAsIssued: "Phonics 4 x 30 minutes a week", isSchoolOnly: false });
  Object.assign(db.outcome.rows[0], { itemRef: "O-1", wording: "Read simple sentences" });
});

describe("council Decide permission (V11 part)", () => {
  it("lets an LA admin grant and withdraw Decide separately from Amend, and audits it", async () => {
    as(u.la1);
    expect((await amenders.PUT(post({ userId: "la1user", allowed: false, permission: "decide" }, "PUT"))).status).toBe(403);
    as(u.laAdmin1);
    expect((await amenders.PUT(post({ userId: "la1user", allowed: false, permission: "sign" }, "PUT"))).status).toBe(400);
    expect((await amenders.PUT(post({ userId: "la1user", allowed: false, permission: "decide" }, "PUT"))).status).toBe(200);
    const la = db.user.rows.find((x) => x.id === "la1user")!;
    expect(la.planDecideAllowed).toBe(false);
    expect(la.planAmendAllowed).not.toBe(false);
    expect(db.auditEvent.rows.some((a) => a.action === "DECIDE_PERMISSION_WITHDRAWN" && a.entityId === "la1user")).toBe(true);
    as(u.laAdmin1);
    expect((await amenders.PUT(post({ userId: "sencoA", allowed: true, permission: "decide" }, "PUT"))).status).toBe(404);
  });
});

describe("review questionnaires (O4)", () => {
  async function newPack() {
    as(u.sencoA);
    const res = await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2026-11-30", contributors: [] }));
    expect(res.status).toBe(200);
    return (await res.json()).pack.id as string;
  }

  it("checks answers against the version, with the picture scale for children", () => {
    expect(cleanAnswers("CHILD", {}).errors).toHaveLength(1);
    expect(cleanAnswers("CHILD", { school: 5 }).errors[0]).toContain("Choose one");
    expect(cleanAnswers("CHILD", { school: 4, likes: "  Lego " }).answers).toEqual({ school: 4, likes: "Lego" });
    expect(cleanAnswers("PARENT", { progress: 5, nonsense: "x" }).answers).toEqual({ progress: 5 });
  });

  it("sends a parent version to the family and a child version for school staff to complete with the child", async () => {
    const packId = await newPack();
    const qs = db.reviewQuestionnaire.rows.filter((q) => q.reviewPackId === packId);
    expect(qs.map((q) => q.version).sort()).toEqual(["CHILD", "PARENT"]);
    expect(qs.find((q) => q.version === "PARENT")!.respondentUserId).toBe("parentA");
    expect(qs.find((q) => q.version === "CHILD")!.respondentUserId).toBeNull();
    expect(db.notification.rows.some((n) => n.userId === "parentA" && n.kind === "review")).toBe(true);
  });

  it("lets the parent answer only their own, the SENCo complete the child's with who helped, and puts both in the pack", async () => {
    const packId = await newPack();
    const parentQ = db.reviewQuestionnaire.rows.find((q) => q.version === "PARENT")!;
    const childQ = db.reviewQuestionnaire.rows.find((q) => q.version === "CHILD")!;
    as(u.parentA);
    const mine = await (await questionnaires.GET(new Request("http://t/api?pupilId=jamie"))).json();
    expect(mine.questionnaires.map((q: { id: string }) => q.id)).toEqual([parentQ.id]);
    expect((await questionnaires.POST(post({ id: childQ.id, answers: { school: 4 } }))).status).toBe(404);
    const bad = await questionnaires.POST(post({ id: parentQ.id, answers: {} }));
    expect(bad.status).toBe(400);
    expect((await questionnaires.POST(post({ id: parentQ.id, answers: { progress: 4, goingWell: "Reading" } }))).status).toBe(200);
    as(u.parentB);
    expect([403, 404]).toContain((await questionnaires.POST(post({ id: parentQ.id, answers: { progress: 4 } }))).status);
    as(u.taA);
    expect((await questionnaires.POST(post({ id: childQ.id, answers: { school: 4 } }))).status).toBe(404);
    as(u.sencoA);
    expect((await questionnaires.POST(post({ id: childQ.id, answers: { school: 4 } }))).status).toBe(400);
    expect((await questionnaires.POST(post({ id: childQ.id, answers: { school: 4, tell: "I like maths" }, helpedBy: "Ms Khan, TA, read aloud", childAgrees: true }))).status).toBe(200);
    const all = await (await questionnaires.GET(new Request("http://t/api?pupilId=jamie"))).json();
    expect(all.questionnaires.every((q: { status: string }) => q.status === "RETURNED")).toBe(true);
    const frozen = (await (await reviews.POST(post({ action: "freeze", packId, redactionChecked: true }))).json()).pack;
    const snap = frozen.snapshotJson.questionnaires;
    expect(snap).toHaveLength(2);
    expect(snap.find((s: { helpedBy: string | null }) => s.helpedBy)!.lines.join(" ")).toContain("Really good");
    as(u.parentA);
    expect((await questionnaires.POST(post({ id: parentQ.id, answers: { progress: 3 } }))).status).toBe(409);
  });
});

describe("restricted address (Q3, S5)", () => {
  it("lets the SENCo record and restrict an address that the TA, parent and LA then see as restricted", async () => {
    db.pupilAssignment.rows.push({ id: "as9", pupilId: "jamie", userId: "taA", active: true });
    as(u.taA);
    expect((await addressRoute.PUT(post({ address: "1 High St" }, "PUT"), pp("jamie"))).status).toBe(403);
    as(u.sencoA);
    expect((await addressRoute.PUT(post({ address: "Refuge, 2 Hidden Rd", restricted: true }, "PUT"), pp("jamie"))).status).toBe(200);
    expect((await (await addressRoute.GET(get(), pp("jamie"))).json())).toMatchObject({ text: "Refuge, 2 Hidden Rd", restricted: true, masked: false, canRestrict: true });
    const audit = db.auditEvent.rows.find((a) => a.action === "ADDRESS_RESTRICTED")!;
    expect(JSON.stringify(audit)).not.toContain("Hidden Rd");
    for (const who of [u.taA, u.parentA, u.la1]) {
      as(who);
      const view = await (await addressRoute.GET(get(), pp("jamie"))).json();
      expect(view).toMatchObject({ text: "Restricted address", masked: true, canEdit: false });
    }
    as(u.taA);
    const list = await (await pupilsRoute.GET()).json();
    expect(JSON.stringify(list)).not.toContain("Hidden Rd");
    as(u.sencoA);
    expect(JSON.stringify(await (await pupilsRoute.GET()).json())).toContain("Hidden Rd");
  });

  it("stops a school admin seeing or changing a restricted address, and leaves it out of a transfer", async () => {
    Object.assign(db.pupil.rows[0], { address: "Refuge, 2 Hidden Rd", addressRestricted: true });
    as(u.adminA);
    const view = await (await addressRoute.GET(get(), pp("jamie"))).json();
    expect(view).toMatchObject({ masked: true, canEdit: false });
    expect((await addressRoute.PUT(post({ restricted: false }, "PUT"), pp("jamie"))).status).toBe(403);
    const out = await pupilBundle("jamie", {});
    const files = unzipSync(out.zip);
    expect(strFromU8(files["pupil.json"])).not.toContain("Hidden Rd");
    const inc = await pupilBundle("jamie", { includeRestricted: { byUserId: "dslA", reason: "Receiving DSL asked" } });
    expect(strFromU8(unzipSync(inc.zip)["pupil.json"])).toContain("Hidden Rd");
  });
});

describe("council events (X1) and each LA's mode (X5)", () => {
  const record = { heldAt: "2026-11-30", attendees: "Parent A, SENCo", childParticipation: "Drew a picture", outcomes: [{ ref: "O-1", progress: "CHANGE" }], provision: [{ ref: "F-001", effective: "PARTLY" }], recommendation: "MAINTAIN", amendments: [] };
  async function heldReview() {
    as(u.sencoA);
    const pack = (await (await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2026-11-30", contributors: [] }))).json()).pack;
    expect((await reviews.POST(post({ action: "recordMeeting", packId: pack.id, record }))).status).toBe(200);
    return pack.id as string;
  }
  const pp2 = (id: string) => ({ params: Promise.resolve({ id }) });

  it("records a native review decision as a council event, audited the same way", async () => {
    const id = await heldReview();
    as(u.la1);
    expect((await decisionRoute.POST(post({ decision: "MAINTAIN" }), pp2(id))).status).toBe(200);
    expect(db.councilEvent.rows.map((e) => [e.kind, e.implementation, e.source, e.laId])).toEqual([["REVIEW_DECISION", "NATIVE", "LA_SCREEN", "la1"]]);
    const a = db.auditEvent.rows.find((x) => x.action === "COUNCIL_REVIEW_DECISION")!;
    expect(a.afterJson).toMatchObject({ implementation: "NATIVE", decision: "MAINTAIN" });
    expect(db.auditEvent.rows.some((x) => x.action === "REVIEW_LA_DECISION")).toBe(true);
  });

  it("lets only the platform admin set an LA's mode, and turns off council screens for B and C", async () => {
    as(u.laAdmin1);
    expect((await councilModeRoute.PUT(post({ laId: "la1", mode: "OFF_PLATFORM" }, "PUT"))).status).toBe(403);
    as(u.sysadmin);
    expect((await councilModeRoute.PUT(post({ laId: "la1", mode: "D" }, "PUT"))).status).toBe(400);
    expect((await councilModeRoute.PUT(post({ laId: "schoolA", mode: "NATIVE" }, "PUT"))).status).toBe(404);
    expect((await councilModeRoute.PUT(post({ laId: "la1", mode: "OFF_PLATFORM" }, "PUT"))).status).toBe(200);
    const modes = (await (await councilModeRoute.GET()).json()).las;
    expect(modes).toEqual(expect.arrayContaining([expect.objectContaining({ id: "la1", mode: "OFF_PLATFORM" }), expect.objectContaining({ id: "la2", mode: "NATIVE" })]));
    expect(db.auditEvent.rows.some((x) => x.action === "COUNCIL_MODE_CHANGED")).toBe(true);

    const id = await heldReview();
    as(u.la1);
    expect((await (await reviews.GET(new Request("http://t/api?pupilId=jamie"))).json()).laDecide).toBe(false);
    expect((await decisionRoute.POST(post({ decision: "MAINTAIN" }), pp2(id))).status).toBe(409);
    expect((await amendRoute.POST(post({ pupilId: "jamie", reason: "x", effectiveDate: "2027-01-01", changes: [] }))).status).toBe(409);
    as(u.la2);
    expect((await decisionRoute.POST(post({ decision: "MAINTAIN" }), pp2(id))).status).toBe(403);
    // The school records the letter it received; that is still a council event, marked as recorded by the school.
    as(u.sencoA);
    expect((await reviews.POST(post({ action: "decisionLetter", packId: id, date: "2026-12-01" }))).status).toBe(200);
    expect(db.councilEvent.rows.map((e) => [e.kind, e.implementation, e.source])).toEqual([["DECISION_LETTER", "OFF_PLATFORM", "RECORDED_BY_SCHOOL"]]);
  });
});
