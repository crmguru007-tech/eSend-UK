import { unzipSync, strFromU8 } from "fflate";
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
const decisionRoute = await import("@/app/api/reviews/[id]/decision/route");
const reportRoute = await import("@/app/api/reviews/[id]/report/route");
const workflowRoute = await import("@/app/api/reviews/[id]/workflow/route");
const concernsRoute = await import("@/app/api/concerns/route");
const observationsRoute = await import("@/app/api/observations/route");
const timelineRoute = await import("@/app/api/pupils/[id]/timeline/route");
const transferRoute = await import("@/app/api/pupils/[id]/transfer/route");
const { computeRates, deliveryRates, termFor } = await import("@/lib/delivery-rate");
const { nextReviewDue, reviewTracker, validateMeetingRecord, ReviewRuleError } = await import("@/lib/review-cycle");
const { classAccess, chooseSensitivity } = await import("@/lib/sensitivity");
const { approvalQueue } = await import("@/lib/approvals");
const { digestCounts, queueWeeklyDigests } = await import("@/lib/digest");
const { emailText } = await import("@/lib/mail");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const post = (body: unknown) => new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const mk = (id: string, role: string, organisationId: string, extra: Record<string, unknown> = {}) => {
  const user = { id, email: `${id}@test`, name: `${id} Person`, role, organisationId, identityPool: "professional", mfaEnabled: false, accessRevokedAt: null, passwordSetRequired: false, ...extra };
  db.user.rows.push(user);
  return user as unknown as SessionUser;
};

let headA: SessionUser, dslA: SessionUser, healthA: SessionUser;
beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  // This file names its own safeguarding lead, so drop the fixture's.
  for (const id of ["dslA", "dslB"]) {
    const i = db.user.rows.findIndex((r) => r.id === id);
    if (i >= 0) db.user.rows.splice(i, 1);
  }
  headA = mk("headA", "HEADTEACHER", "schoolA");
  dslA = mk("dslA", "TEACHER", "schoolA", { designatedSafeguardingLead: true });
  healthA = mk("healthA", "HEALTH_PROFESSIONAL", "schoolA");
  db.pupilAssignment.rows.push({ id: "as1", pupilId: "jamie", userId: "healthA", active: true }, { id: "as2", pupilId: "jamie", userId: "dslA", active: true }, { id: "as0", pupilId: "jamie", userId: "taA", active: true });
  db.reviewPack.rows.length = 0;
  db.deliveryRecord.rows.length = 0;
  db.concern.rows.length = 0;
  Object.assign(db.ehcpVersion.rows[0], { status: "CURRENT", issueDate: new Date("2026-01-15") });
  Object.assign(db.pupil.rows[0], { yearGroup: "Year 5", dateOfBirth: new Date("2016-05-01") });
  Object.assign(db.provisionItem.rows[0], { wordingAsIssued: "Phonics 4 x 30 minutes a week", isSchoolOnly: false });
  Object.assign(db.outcome.rows[0], { itemRef: "O-1", wording: "Read simple sentences" });
});

describe("delivered against expected (N4)", () => {
  const items = [{ id: "p1", itemRef: "F-001" }];
  const sessions = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, provisionItemId: "p1", status: "NO_RECORD" }));

  it("shows 31 of 38 as 82% with absence counted as delivered and the other reasons grouped (scenario 66, 360 feedback video 4)", () => {
    const records = [
      ...Array.from({ length: 26 }, (_, i) => ({ expectedSessionId: `s${i}`, status: "DELIVERED", reason: null, approvalStatus: "AUTO_PUBLISHED" })),
      ...Array.from({ length: 5 }, (_, i) => ({ expectedSessionId: `s${26 + i}`, status: "MISSED", reason: "PUPIL_ABSENT", approvalStatus: "AUTO_PUBLISHED" })),
      ...Array.from({ length: 4 }, (_, i) => ({ expectedSessionId: `s${31 + i}`, status: "MISSED", reason: "STAFF_ABSENT", approvalStatus: "AUTO_PUBLISHED" })),
      { expectedSessionId: "s35", status: "CANCELLED", reason: "EXTERNAL_DID_NOT_ATTEND", approvalStatus: "AUTO_PUBLISHED" },
    ];
    const [r] = computeRates(items, sessions(38), records, false);
    expect(r.text).toContain("31 of 38 sessions (82%)");
    expect(r.text).toContain("5 missed through absence");
    expect(r.absence).toEqual({ count: 5, madeUp: 0 });
    expect(r.gaps).toEqual([
      { group: "STAFF_ABSENT", label: "Staff absent or redeployed", count: 4 },
      { group: "NOT_RECORDED", label: "No record yet", count: 2 },
      { group: "EXTERNAL", label: "External service did not provide it", count: 1 },
    ]);
  });

  it("shows 34 of 38 as 89%, and families count only records the school has confirmed", () => {
    const records = Array.from({ length: 34 }, (_, i) => ({ expectedSessionId: `s${i}`, status: "DELIVERED", reason: null, approvalStatus: i < 30 ? "AUTO_PUBLISHED" : "SUBMITTED" }));
    expect(computeRates(items, sessions(38), records, false)[0].text).toBe("34 of 38 sessions (89%)");
    const family = computeRates(items, sessions(38), records, true)[0];
    expect(family.delivered).toBe(30);
    expect(family.gaps).toEqual([{ group: "NOT_CONFIRMED", label: "Not yet confirmed by the school", count: 8 }]);
  });

  it("uses this term so far, and leaves out closure days and future sessions", async () => {
    const now = new Date(2026, 10, 20, 18);
    expect(termFor(now).label).toBe("Autumn term 2026");
    expect(termFor(new Date(2027, 1, 1)).label).toBe("Spring term 2027");
    db.expectedSession.rows.push(
      { id: "e1", pupilId: "jamie", provisionItemId: "provJamie", startsAt: new Date(2026, 10, 2, 9), endsAt: new Date(2026, 10, 2, 9, 30), exceptionLabel: null, status: "NO_RECORD" },
      { id: "e2", pupilId: "jamie", provisionItemId: "provJamie", startsAt: new Date(2026, 10, 3, 9), endsAt: new Date(2026, 10, 3, 9, 30), exceptionLabel: "INSET", status: "CANCELLED" },
      { id: "e3", pupilId: "jamie", provisionItemId: "provJamie", startsAt: new Date(2026, 7, 3, 9), endsAt: new Date(2026, 7, 3, 9, 30), exceptionLabel: null, status: "NO_RECORD" },
      { id: "e4", pupilId: "jamie", provisionItemId: "provJamie", startsAt: new Date(2026, 10, 25, 9), endsAt: new Date(2026, 10, 25, 9, 30), exceptionLabel: null, status: "NO_RECORD" }
    );
    db.deliveryRecord.rows.push({ id: "r1", expectedSessionId: "e1", status: "DELIVERED", approvalStatus: "AUTO_PUBLISHED" });
    const r = await deliveryRates("jamie", "planJamie", { publishedOnly: false, now });
    expect(r.items[0].text).toBe("1 of 1 session (100%)");
  });
});

describe("review tracker and meeting record (O1, O6)", () => {
  it("is due 12 months from first issue, then from the last meeting; more often for under-5s", () => {
    const dob = new Date("2015-01-01");
    expect(nextReviewDue({ firstIssue: new Date("2026-01-15"), lastHeld: null, dateOfBirth: dob })?.toISOString().slice(0, 10)).toBe("2027-01-15");
    expect(nextReviewDue({ firstIssue: new Date("2026-01-15"), lastHeld: new Date("2026-11-01"), dateOfBirth: dob })?.toISOString().slice(0, 10)).toBe("2027-11-01");
    expect(nextReviewDue({ firstIssue: new Date("2026-01-15"), lastHeld: null, dateOfBirth: new Date("2023-01-01") }, { reviewMonthsUnder5: 6 })?.toISOString().slice(0, 10)).toBe("2026-07-15");
  });

  it("flags a review that is due soon with no meeting set, and one past its date", async () => {
    expect((await reviewTracker(["schoolA"], new Date("2026-12-01")))[0]).toMatchObject({ pupilId: "jamie", stage: "NOT_SET_UP", flags: ["Review due soon and no meeting set"] });
    expect((await reviewTracker(["schoolA"], new Date("2027-02-01")))[0].flags).toEqual(["Past the review date and no meeting set"]);
    expect(await reviewTracker(["schoolA"], new Date("2027-02-01"), ["jamie"])).toEqual([]);
  });

  const ctx = { yearGroup: "Year 9", outcomes: [{ ref: "O-1", wording: "Read" }], provision: [{ ref: "F-001", wording: "Phonics" }], recordedById: "sencoA", now: new Date("2026-12-01") };
  const good = { heldAt: "2026-11-30", attendees: "Parent, SENCo", childParticipation: "Came to the first part", outcomes: [{ ref: "O-1", progress: "CONTINUE" }], provision: [{ ref: "F-001", effective: "YES" }], recommendation: "MAINTAIN", pfaDiscussion: "Talked about college" };

  it("lists everything missing from a meeting record at once", () => {
    try {
      validateMeetingRecord({ heldAt: "2027-01-01", recommendation: "AMEND" }, ctx);
      throw new Error("should fail");
    } catch (e) {
      expect(e).toBeInstanceOf(ReviewRuleError);
      const d = (e as InstanceType<typeof ReviewRuleError>).details;
      expect(d).toContain("The meeting date cannot be in the future");
      expect(d).toContain("List who attended");
      expect(d).toContain("Record progress for outcome O-1");
      expect(d).toContain("From Year 9 the record must cover preparing for adulthood");
      expect(d).toContain("An amend recommendation needs at least one proposed change");
    }
    expect(() => validateMeetingRecord({ ...good, recommendation: "CEASE" }, ctx)).toThrow(ReviewRuleError);
    const r = validateMeetingRecord(good, ctx);
    expect(r).toMatchObject({ attendees: ["Parent", "SENCo"], recommendation: "MAINTAIN", amendments: [], outcomes: [{ ref: "O-1", wording: "Read", progress: "CONTINUE" }] });
  });
});

describe("review report and LA decision (O7, O8)", () => {
  const record = { heldAt: "2026-11-30", attendees: "Parent A, SENCo", childParticipation: "Drew a picture", outcomes: [{ ref: "O-1", progress: "CHANGE" }], provision: [{ ref: "F-001", effective: "PARTLY" }], recommendation: "AMEND", amendments: [{ section: "F", proposed: "Add speech therapy", reason: "New EP advice", evidence: "EP report" }] };

  async function heldReview() {
    as(u.sencoA);
    const pack = (await (await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2026-11-30", contributors: [{ name: "Parent A", kind: "PARENT", userId: "parentA" }] }))).json()).pack;
    const res = await reviews.POST(post({ action: "recordMeeting", packId: pack.id, record }));
    expect(res.status).toBe(200);
    return pack.id as string;
  }

  it("records the meeting, sends the report to the LA and family, and only then lets them read it", async () => {
    const id = await heldReview();
    as(u.parentA);
    expect((await reportRoute.GET(new Request(`http://t/api?format=html`), p(id))).status).toBe(403);
    as(u.taA);
    expect((await reviews.POST(post({ action: "sendReport", packId: id }))).status).toBe(403);
    as(u.sencoA);
    // 360 feedback (video 6): draft from the notes, 3 working days for comments, the head signs off, then it is sent.
    expect((await (await reviews.POST(post({ action: "sendReport", packId: id }))).json()).error).toBe("REPORT_NOT_SIGNED_OFF");
    expect((await workflowRoute.POST(post({ action: "draft" }), p(id))).status).toBe(200);
    expect((await workflowRoute.POST(post({ action: "openComments" }), p(id))).status).toBe(200);
    as(headA);
    expect((await (await workflowRoute.POST(post({ action: "signOff" }), p(id))).json()).error).toBe("COMMENT_WINDOW_OPEN");
    db.reviewPack.rows.find((x) => x.id === id)!.commentWindowEndsAt = new Date(Date.now() - 1000);
    expect((await workflowRoute.POST(post({ action: "signOff" }), p(id))).status).toBe(200);
    as(u.sencoA);
    const sent = await reviews.POST(post({ action: "sendReport", packId: id }));
    expect(sent.status).toBe(200);
    expect(db.reviewPack.rows.find((x) => x.id === id)!.reportLockedAt).toBeTruthy();
    expect(db.notification.rows.map((n) => n.userId).sort()).toEqual(expect.arrayContaining(["laAdmin1", "parentA"]));
    expect((await reviews.POST(post({ action: "recordMeeting", packId: id, record }))).status).toBe(409);
    as(u.parentA);
    const html = await (await reportRoute.GET(new Request(`http://t/api?format=html`), p(id))).text();
    expect(html).toContain("Annual review report");
    expect(html).toContain("Add speech therapy");
    expect(html).toContain("Confidential.");
    as(u.la1);
    const { packs, laDecide } = await (await reviews.GET(new Request("http://t/api?pupilId=jamie"))).json();
    expect(laDecide).toBe(true);
    expect(packs[0].meetingRecordJson.recommendation).toBe("AMEND");
  });

  it("lets only the pupil's LA with decision rights decide, once; amend opens a draft and tells the family", async () => {
    const id = await heldReview();
    as(u.sencoA);
    expect((await decisionRoute.POST(post({ decision: "MAINTAIN" }), p(id))).status).toBe(403);
    as(u.la2);
    expect((await decisionRoute.POST(post({ decision: "MAINTAIN" }), p(id))).status).toBe(403);
    db.user.rows.find((x) => x.id === "la1user")!.planDecideAllowed = false;
    as(u.la1);
    expect((await decisionRoute.POST(post({ decision: "MAINTAIN" }), p(id))).status).toBe(403);
    db.user.rows.find((x) => x.id === "la1user")!.planDecideAllowed = true;
    expect((await decisionRoute.POST(post({ decision: "NOPE" }), p(id))).status).toBe(400);
    const res = await decisionRoute.POST(post({ decision: "AMEND", note: "Proposed changes to follow" }), p(id));
    expect(res.status).toBe(200);
    const pack = (await res.json()).pack;
    expect(pack).toMatchObject({ laDecision: "AMEND", appealDeadline: null });
    const draft = db.planAmendmentDraft.rows.find((d) => d.id === pack.amendmentDraftId)!;
    expect(draft).toMatchObject({ pupilId: "jamie", status: "DRAFT", basedOnVersionId: "planJamie" });
    expect(String(draft.reason)).toContain("Add speech therapy");
    expect(db.notification.rows.some((n) => n.userId === "parentA" && n.kind === "decision")).toBe(true);
    expect((await decisionRoute.POST(post({ decision: "CEASE" }), p(id))).status).toBe(409);
  });

  it("gives maintain and cease an appeal date from the letter", async () => {
    const id = await heldReview();
    as(u.laAdmin1);
    const pack = (await (await decisionRoute.POST(post({ decision: "MAINTAIN", letterDate: "2026-12-01" }), p(id))).json()).pack;
    expect(new Date(pack.appealDeadline).toISOString().slice(0, 10)).toBe("2027-01-30");
  });
});

describe("sensitivity classes (Q1 to Q3)", () => {
  const ctx = { pupilTenantId: "schoolA" };
  it("applies the class rules per role", () => {
    const v = (x: SessionUser, isDsl = false) => ({ ...x, isDsl });
    expect(classAccess(v(u.taA), "S1", ctx)).toBe("full");
    expect(classAccess(v(u.taA), "S2", ctx)).toBe("masked");
    expect(classAccess(v(healthA), "S2", ctx)).toBe("full");
    expect(classAccess(v(u.sencoA), "S2_MH", ctx)).toBe("summary");
    expect(classAccess(v(u.sencoA), "S2_MH", { ...ctx, mhDetailConsent: true })).toBe("full");
    expect(classAccess(v(u.parentA), "S2_MH", ctx)).toBe("full");
    expect(classAccess(v(u.sencoB), "S2", ctx)).toBe("masked");
    expect(classAccess(v(u.sencoA), "S4", ctx)).toBe("none");
    expect(classAccess(v(dslA, true), "S4", ctx)).toBe("full");
    expect(classAccess(v(u.taA), "S4", { ...ctx, authorId: "taA" })).toBe("full");
    expect(classAccess(v(u.parentA), "S5", ctx)).toBe("masked");
    expect(classAccess(v(u.sencoA), "S5", ctx)).toBe("full");
  });

  it("lets authors narrow the class but never widen it", () => {
    expect(chooseSensitivity(undefined, "S2")).toBe("S2");
    expect(chooseSensitivity("S2_MH", "S2")).toBe("S2_MH");
    expect(() => chooseSensitivity("S1", "S2")).toThrow("CANNOT_WIDEN_SENSITIVITY");
    expect(() => chooseSensitivity("S3", "S2")).toThrow("CANNOT_WIDEN_SENSITIVITY");
    expect(() => chooseSensitivity("S9", "S1")).toThrow("INVALID_SENSITIVITY");
    expect(chooseSensitivity("S1", "S4")).toBe("S4");
  });

  it("shows mental health notes to the school as a summary, masks health notes for a TA, and hides safeguarding notes", async () => {
    as(healthA);
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "CAMHS detail", sensitivity: "S2_MH" }))).status).toBe(400);
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "x", sensitivity: "S1" }))).status).toBe(400);
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "CAMHS detail", sensitivity: "S2_MH", summary: "Attending CAMHS fortnightly", audience: "STAFF" }))).status).toBe(200);
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "Hearing test result", audience: "STAFF" }))).status).toBe(200);
    as(dslA);
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "Disclosure detail", sensitivity: "S4", audience: "STAFF" }))).status).toBe(200);
    const read = async (user: SessionUser) => {
      as(user);
      const res = await timelineRoute.GET(new Request("http://t/api/pupils/jamie/timeline?types=observation"), p("jamie"));
      return ((await res.json()).items as { summary: string }[]).map((i) => i.summary);
    };
    const senco = await read(u.sencoA);
    expect(senco).toContain("Summary: Attending CAMHS fortnightly");
    expect(senco).toContain("Hearing test result");
    expect(senco.join(" ")).not.toContain("Disclosure");
    expect(senco.join(" ")).not.toContain("CAMHS detail");
    const ta = await read(u.taA);
    expect(ta).toContain("Restricted (health). You do not have access to what it says.");
    expect(ta.join(" ")).not.toContain("Hearing");
    expect(await read(dslA)).toContain("Disclosure detail");
    expect(await read(healthA)).toContain("CAMHS detail");
  });

  it("keeps safeguarding notes out of the approval queue for anyone but the safeguarding lead", async () => {
    db.observation.rows.push({ id: "o4", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", authorRole: "TA", body: "Disclosure", approvalStatus: "SUBMITTED", sensitivity: "S4", createdAt: new Date() });
    expect((await approvalQueue("schoolA", { ...u.sencoA, isDsl: false })).some((i) => i.id === "o4")).toBe(false);
    expect((await approvalQueue("schoolA", { ...dslA, isDsl: true })).some((i) => i.id === "o4")).toBe(true);
  });
});

describe("safeguarding routing (R1)", () => {
  it("routes to the named DSL and the headteacher only; nothing goes to the council or outside the school", async () => {
    // 360 feedback (video 10): even with an LA case officer and a front door address, a school concern stays in school.
    db.pupilAssignment.rows.push({ id: "as3", pupilId: "jamie", userId: "la1user", active: true });
    db.orgSetting.rows.push({ id: "os1", organisationId: "la1", key: "safeguardingFrontDoorEmail", value: "mash@la1.test" });
    as(u.taA);
    const res = await concernsRoute.POST(post({ pupilId: "jamie", type: "SAFEGUARDING_ROUTE", body: "Bruise on arm, said Dad did it" }));
    expect(res.status).toBe(200);
    expect((await res.json()).routed).toEqual({ safeguardingLeads: 1, headteachers: 1, careManagers: 0, outsideTheSchool: 0 });
    const alerted = db.notification.rows.filter((n) => n.kind === "safeguarding").map((n) => n.userId).sort();
    expect(alerted).toEqual(["dslA", "headA"]);
    expect(db.emailOutbox.rows.find((m) => m.toEmail === "mash@la1.test")).toBeUndefined();
    expect(db.concern.rows[0]).toMatchObject({ sensitivity: "S4" });
    expect(db.concern.rows[0].routingJson).toMatchObject({ dsl: ["dslA"], heads: ["headA"], external: "NONE_AUTOMATIC" });
    const seen = async (user: SessionUser) => {
      as(user);
      return (await (await concernsRoute.GET(new Request("http://t/api?pupilId=jamie"))).json()).concerns.length;
    };
    expect(await seen(u.sencoA)).toBe(0);
    expect(await seen(headA)).toBe(1);
    expect(await seen(dslA)).toBe(1);
    expect(await seen(u.la1)).toBe(0);
    expect(await seen(u.taA)).toBe(1);
    expect(await seen(u.parentA)).toBe(0);
  });

  it("goes to the headteacher when no DSL is named, and records that gap", async () => {
    db.user.rows.find((x) => x.id === "dslA")!.designatedSafeguardingLead = false;
    as(u.parentA);
    expect((await concernsRoute.POST(post({ pupilId: "jamie", type: "SAFEGUARDING_ROUTE", body: "Worried" }))).status).toBe(200);
    expect(db.concern.rows[0].routingJson).toMatchObject({ dsl: [], heads: ["headA"], noDslNamed: true });
    as(headA);
    expect((await (await concernsRoute.GET(new Request("http://t/api?pupilId=jamie"))).json()).concerns).toHaveLength(1);
  });
});

describe("weekly digest (S1)", () => {
  it("counts what is waiting for each person and sends numbers and a first name only, once a week", async () => {
    db.observation.rows.push({ id: "o1", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", authorRole: "TA", body: "Jamie read well", approvalStatus: "SUBMITTED", createdAt: new Date() });
    db.actionItem.rows.push({ id: "a1", pupilId: "jamie", tenantId: "schoolA", title: "Call Jamie's mum", ownerUserId: "sencoA", dueDate: new Date("2020-01-01"), status: "OPEN" });
    const counts = await digestCounts(u.sencoA, new Date("2026-12-07"));
    expect(counts).toMatchObject({ approvals: 1, actionsOverdue: 1, reviewsDue: 1 });
    expect(await queueWeeklyDigests(new Date("2026-12-08"))).toBe(0); // a Tuesday
    const n = await queueWeeklyDigests(new Date("2026-12-07"), { force: true });
    expect(n).toBeGreaterThan(0);
    const mine = db.emailOutbox.rows.find((m) => m.toUserId === "sencoA")!;
    expect(mine.template).toBe("weeklyDigest");
    expect(db.emailOutbox.rows.some((m) => m.toUserId === "parentA")).toBe(false);
    const text = emailText("weeklyDigest", mine.valuesJson);
    expect(text).toContain("Hello sencoA,");
    expect(text).toContain("Records waiting for approval: 1");
    expect(text).toContain("Reviews due in the next 12 weeks with no meeting set: 1");
    expect(text).toContain("Your actions past their due date: 1");
    expect(text).not.toContain("Jamie");
    expect(emailText("weeklyDigest", { firstName: "<b>Jo</b>", pupil: "Jamie Smith", approvals: 1 })).not.toContain("Jamie");
    expect(await queueWeeklyDigests(new Date("2026-12-09"), { force: true })).toBe(0);
  });
});

describe("follow-up: exports, delivery notes and attendance (R2, Q1, O5)", () => {
  it("leaves safeguarding records out of a transfer unless the safeguarding lead includes them with a reason", async () => {
    db.ehcpVersion.rows.forEach((v) => delete v.originalFileKey);
    db.attachment.rows.length = 0;
    db.concern.rows.push({ id: "sg1", pupilId: "jamie", tenantId: "schoolA", type: "SAFEGUARDING_ROUTE", body: "Disclosure", sensitivity: "S4" }, { id: "c2", pupilId: "jamie", tenantId: "schoolA", type: "CONCERN", body: "Homework" });
    db.observation.rows.push({ id: "os4", pupilId: "jamie", tenantId: "schoolA", authorId: "dslA", body: "DSL note", sensitivity: "S4" });
    const files = async (url: string) => unzipSync(new Uint8Array(await (await transferRoute.GET(new Request(url), p("jamie"))).arrayBuffer()));
    as(u.sencoA);
    const plain = await files("http://t/api");
    expect(strFromU8(plain["records/concern.json"])).not.toContain("Disclosure");
    expect(strFromU8(plain["records/concern.json"])).toContain("Homework");
    expect(strFromU8(plain["records/observation.json"] ?? new Uint8Array())).not.toContain("DSL note");
    expect(JSON.parse(strFromU8(plain["manifest.json"])).restricted).toMatchObject({ included: false, withheld: { concern: 1, observation: 1 } });
    expect((await transferRoute.GET(new Request("http://t/api?includeSafeguarding=1&reason=x"), p("jamie"))).status).toBe(403);
    db.user.rows.find((x) => x.id === "sencoA")!.designatedSafeguardingLead = true;
    expect((await transferRoute.GET(new Request("http://t/api?includeSafeguarding=1"), p("jamie"))).status).toBe(400);
    const full = await files("http://t/api?includeSafeguarding=1&reason=Receiving%20DSL%20asked");
    expect(strFromU8(full["records/concern.json"])).toContain("Disclosure");
    expect(JSON.parse(strFromU8(full["manifest.json"])).restricted).toMatchObject({ included: true, reason: "Receiving DSL asked" });
  });

  it("keeps a health professional's session status visible but restricts their note", async () => {
    db.deliveryRecord.rows.push({ id: "dh", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provJamie", authorId: "healthA", authorRole: "HEALTH_PROFESSIONAL", status: "DELIVERED", note: "Audiology results", sensitivity: "S2", occurredAt: new Date(), approvalStatus: "APPROVED", audience: "STAFF" });
    const read = async (user: SessionUser) => {
      as(user);
      const res = await timelineRoute.GET(new Request("http://t/api/pupils/jamie/timeline?types=delivery"), p("jamie"));
      return ((await res.json()).items as { summary: string }[]).map((i) => i.summary).join(" | ");
    };
    const ta = await read(u.taA);
    expect(ta).toContain("DELIVERED");
    expect(ta).not.toContain("Audiology");
    expect(ta).toContain("Restricted (health)");
    expect(await read(u.sencoA)).toContain("Audiology results");
  });

  it("puts attendance in the circulated pack and the report", async () => {
    as(u.sencoA);
    const pack = (await (await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2026-11-30", contributors: [] }))).json()).pack;
    expect((await reviews.POST(post({ action: "setAttendance", packId: pack.id, percent: 120, period: "x" }))).status).toBe(400);
    expect((await reviews.POST(post({ action: "setAttendance", packId: pack.id, percent: 93.46, period: "Sept to Nov 2026" }))).status).toBe(200);
    const frozen = (await (await reviews.POST(post({ action: "freeze", packId: pack.id, redactionChecked: true }))).json()).pack;
    expect(frozen.snapshotJson.attendance).toMatchObject({ percent: 93.5, period: "Sept to Nov 2026" });
    expect((await reviews.POST(post({ action: "setAttendance", packId: pack.id, percent: 90, period: "x" }))).status).toBe(409);
  });
});
