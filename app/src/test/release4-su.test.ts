import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** Release 4, epics S (clocks and notifications) and U (oversight and delegation). */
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

const { addWorkingDays } = await import("@/lib/request-rules");
const { closedDays } = await import("@/lib/accountability");
const mail = await import("@/lib/mail");
const { DUE_RULES } = await import("@/lib/due-rules");
const ma = await import("@/lib/multi-agency");
const { requirePupilAccess } = await import("@/lib/authz");
const { buildTimeline } = await import("@/lib/timeline");
const delivery = await import("@/app/api/delivery/log/route");
const prefs = await import("@/app/api/notifications/delivery/route");
const comms = await import("@/app/api/pupils/[id]/communications/route");
const cal = await import("@/app/api/calendar/exceptions/route");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const json = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const DAY = 86_400_000;
const head = { id: "headA", email: "head@a.test", name: "Head A", role: "HEADTEACHER", organisationId: "schoolA", identityPool: "professional", mfaEnabled: false } as SessionUser;
const mk = (id: string, role: string, organisationId: string) => ({ id, email: `${id}@t`, name: id, role, organisationId, identityPool: "professional", mfaEnabled: false, accessRevokedAt: null, passwordSetRequired: false }) as SessionUser & { accessRevokedAt: null };

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.user.rows.push({ ...head, accessRevokedAt: null, passwordSetRequired: false });
});

describe("working days and term dates (S4)", () => {
  it("skips England and Wales bank holidays", () => {
    // Thursday 24 Dec 2026 + 2 working days: 25 and 28 Dec are bank holidays, so Wednesday 30 Dec.
    expect(addWorkingDays(new Date("2026-12-24T12:00:00Z"), 2).toISOString().slice(0, 10)).toBe("2026-12-30");
  });
  it("takes the council's term holidays unless the school sets its own", async () => {
    db.calendarException.rows.push({ id: "x1", tenantId: "la1", date: new Date("2027-02-15T00:00:00Z"), type: "TERM_HOLIDAY", createdById: "laAdmin1" });
    expect((await closedDays("schoolA")).has("2027-02-15")).toBe(true);
    expect((await closedDays("schoolA")).has("2026-12-25")).toBe(true);
    as(head);
    expect((await cal.PUT(json({ ownTermDates: true }, "PUT"))).status).toBe(200);
    expect((await closedDays("schoolA")).has("2027-02-15")).toBe(false);
  });
  it("lets the LA admin add only area-wide kinds of day", async () => {
    as(u.laAdmin1);
    expect((await cal.POST(json({ date: "2027-03-01", type: "INSET" }))).status).toBe(400);
    expect((await cal.POST(json({ date: "2027-03-01", type: "LA_CLOSURE" }))).status).toBe(200);
  });
});

describe("why this date (S5)", () => {
  it("every rule names its source and family windows are minimums", () => {
    for (const r of Object.values(DUE_RULES)) {
      expect(r.source.length).toBeGreaterThan(5);
      expect(r.url).toMatch(/^https:\/\/www\.legislation\.gov\.uk\//);
    }
    expect(DUE_RULES.DRAFT_RESPONSE.familyMinimum).toBe(true);
  });
});

describe("quiet hours and channel (S2, S6)", () => {
  it("works out when quiet hours end, across midnight", () => {
    // 22:30 UTC in winter is 22:30 UK time.
    const end = mail.quietUntil(new Date("2026-12-10T22:30:00Z"), 21, 7);
    expect(end?.toISOString()).toBe("2026-12-11T07:00:00.000Z");
    expect(mail.quietUntil(new Date("2026-12-10T12:00:00Z"), 21, 7)).toBeNull();
  });
  it("holds routine emails in quiet hours but never safeguarding ones", async () => {
    Object.assign(db.user.rows.find((x) => x.id === "parentA")!, { quietFromHour: 21, quietToHour: 7, notifyChannel: "EMAIL" });
    const now = new Date("2026-12-10T22:30:00Z");
    const held = await mail.queueEmail({ toEmail: "p@a.test", toUserId: "parentA", template: "alert", link: "/x", now });
    expect(held?.notBefore).toBeInstanceOf(Date);
    const urgent = await mail.queueEmail({ toEmail: "p@a.test", toUserId: "parentA", template: "safeguardingAlert", link: "/x", now });
    expect(urgent?.notBefore ?? null).toBeNull();
    const statutory = await mail.queueEmail({ toEmail: "p@a.test", toUserId: "parentA", template: "alert", link: "/x", now, urgent: true });
    expect(statutory?.notBefore ?? null).toBeNull();
  });
  it("sends no routine email to someone who chose in-app only", async () => {
    as(u.parentA);
    expect((await prefs.PUT(json({ notifyChannel: "SMS" }, "PUT"))).status).toBe(400);
    expect((await prefs.PUT(json({ notifyChannel: "IN_APP", language: "pl" }, "PUT"))).status).toBe(200);
    expect(await mail.queueEmail({ toEmail: "p@a.test", toUserId: "parentA", template: "alert", link: "/x" })).toBeNull();
    expect(await mail.queueEmail({ toEmail: "p@a.test", toUserId: "parentA", template: "reset", link: "/x" })).not.toBeNull();
  });
  it("shows the communications log to the SENCo with language needs, and not to a TA", async () => {
    db.user.rows.find((x) => x.id === "parentA")!.language = "pl";
    db.notification.rows.push({ id: "n1", userId: "parentA", kind: "review", title: "Review", link: "/app/pupils/jamie", createdAt: new Date(), readAt: null });
    db.pupilAssignment.rows.push({ id: "asTa", pupilId: "jamie", userId: "taA", active: true });
    as(u.sencoA);
    const d = await (await comms.GET(new Request("http://t"), p("jamie"))).json();
    expect(d.notifications.length).toBe(1);
    expect(d.familyNeeds[0].needsLanguageSupport).toBe(true);
    as(u.taA);
    expect((await comms.GET(new Request("http://t"), p("jamie"))).status).toBe(403);
  });
});

describe("designated officers (U5, U6)", () => {
  it("are named by the LA admin and see their kind of advice in the area", async () => {
    const dmo = mk("dmo", "HEALTH_PROFESSIONAL", "icb1");
    const hp = mk("hp2", "HEALTH_PROFESSIONAL", "icb1");
    db.user.rows.push(dmo, hp);
    db.adviceRequest.rows.push(
      { id: "ar1", caseId: "c1", pupilId: "jamie", tenantId: "schoolA", adviceType: "HEALTH", adviserName: "Dr X", status: "REQUESTED", dueBy: new Date(Date.now() - DAY), requestedById: "la1user", requestedAt: new Date() },
      { id: "ar2", caseId: "c1", pupilId: "jamie", tenantId: "schoolA", adviceType: "SOCIAL_CARE", adviserName: "SW", status: "REQUESTED", dueBy: new Date(), requestedById: "la1user", requestedAt: new Date() },
      { id: "ar3", caseId: "c2", pupilId: "bea", tenantId: "schoolB", adviceType: "HEALTH", adviserName: "Dr Y", status: "SUBMITTED", dueBy: new Date(), requestedById: "la2user", requestedAt: new Date() }
    );
    await expect(ma.oversightView(dmo)).rejects.toMatchObject({ status: 403 });
    await expect(ma.setOversight(u.la1, "dmo", "HEALTH")).rejects.toMatchObject({ status: 403 });
    await ma.setOversight(u.laAdmin1, "dmo", "HEALTH");
    const v = await ma.oversightView(dmo);
    expect(v.advice.map((a) => a.id)).toEqual(["ar1"]);
    expect(v.advice[0].overdue).toBe(true);
    expect(v.canOpen).toBe(false);
    await ma.reassignAdvice(dmo, "ar1", "hp2", "Dr X is on long-term leave");
    expect(db.adviceRequest.rows[0].adviserUserId).toBe("hp2");
    await expect(ma.signOffAdvice(dmo, "ar1")).rejects.toMatchObject({ code: "NOT_SUBMITTED" });
    await expect(ma.signOffAdvice(dmo, "ar3")).rejects.toMatchObject({ status: 404 });
  });
});

describe("acting for a colleague (U11)", () => {
  it("lets a colleague in the same service record for the assignee, with both names", async () => {
    const ot1 = mk("ot1", "OTHER_PROVIDER", "schoolA");
    const ot2 = mk("ot2", "OTHER_PROVIDER", "schoolA");
    db.user.rows.push(ot1, ot2);
    db.pupilAssignment.rows.push({ id: "asOt", pupilId: "jamie", userId: "ot1", active: true });
    Object.assign(db.provisionItem.rows[0], { assigneeUserId: "ot1", scheduleJson: null });
    await expect(requirePupilAccess(ot2, "jamie", "record")).rejects.toMatchObject({ status: 403 });
    await expect(ma.createDelegation(ot1, "taA", new Date(), new Date(Date.now() + DAY), "leave")).rejects.toMatchObject({ code: "NOT_SAME_SERVICE" });
    await expect(ma.createDelegation(ot1, "ot2", new Date(), new Date(Date.now() + 100 * DAY), "leave")).rejects.toMatchObject({ code: "TOO_LONG" });
    await ma.createDelegation(ot1, "ot2", new Date(Date.now() - 1000), new Date(Date.now() + 7 * DAY), "Annual leave");
    await requirePupilAccess(ot2, "jamie", "record");
    as(ot2);
    const r = await delivery.POST(json({ pupilId: "jamie", provisionItemId: "provJamie", status: "DELIVERED", occurredAt: new Date().toISOString() }));
    expect(r.status).toBe(200);
    const rec = (await r.json()).record;
    expect(rec.onBehalfOfUserId).toBe("ot1");
    db.deliveryRecord.rows[0].occurredAt = new Date(Date.now() - DAY);
    const items = await buildTimeline(u.sencoA, "jamie", { types: ["delivery"] });
    expect(items.find((i) => i.id === rec.id)?.authorName).toBe("ot2 for ot1");
  });
});

describe("outage list (W7)", () => {
  it("lists only this council's open steps, with sources and the confidentiality footer", async () => {
    const { contingencyRows, contingencyCsv } = await import("@/lib/contingency");
    db.adviceRequest.rows.push(
      { id: "a1", caseId: "c", pupilId: "jamie", tenantId: "schoolA", adviceType: "HEALTH", adviserName: "x", status: "REQUESTED", dueBy: new Date(Date.now() + DAY), requestedById: "la1user", requestedAt: new Date() },
      { id: "a2", caseId: "c", pupilId: "bea", tenantId: "schoolB", adviceType: "HEALTH", adviserName: "x", status: "REQUESTED", dueBy: new Date(Date.now() + DAY), requestedById: "la2user", requestedAt: new Date() }
    );
    const rows = await contingencyRows("la1");
    expect(rows.map((r) => r.child)).toEqual(["Jamie Smith"]);
    expect(rows[0].rule).toContain("regulation 8");
    expect(contingencyCsv(rows)).toMatch(/OFFICIAL-SENSITIVE|Confidential|confidential/);
  });
});

describe("commissioned provider view (U9) and private notes (U10)", () => {
  it("sees only their own provision's sessions, and none of the wider record", async () => {
    const { requirePupilAccess: rpa } = await import("@/lib/authz");
    const ot = mk("ot9", "OTHER_PROVIDER", "schoolA");
    db.user.rows.push(ot);
    db.pupilAssignment.rows.push({ id: "as9", pupilId: "jamie", userId: "ot9", active: true });
    db.provisionItem.rows.push({ id: "provOther", pupilId: "jamie", tenantId: "schoolA", planVersionId: "planJamie", itemRef: "F-002", assigneeUserId: "taA" });
    Object.assign(db.provisionItem.rows[0], { assigneeUserId: "ot9" });
    db.deliveryRecord.rows.length = 0;
    db.deliveryRecord.rows.push(
      { id: "d1", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provJamie", authorId: "taA", authorRole: "TA", status: "DELIVERED", approvalStatus: "APPROVED", audience: "STAFF", occurredAt: new Date() },
      { id: "d2", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provOther", authorId: "taA", authorRole: "TA", status: "DELIVERED", approvalStatus: "APPROVED", audience: "STAFF", occurredAt: new Date() }
    );
    await rpa(ot, "jamie", "read");
    await expect(rpa(ot, "jamie", "full")).rejects.toMatchObject({ code: "PROVIDER_LIMITED_VIEW" });
    const items = await buildTimeline(ot, "jamie", { types: ["delivery"] });
    expect(items.map((i) => i.id)).toEqual(["d1"]);
    // Other staff still see both.
    expect((await buildTimeline(u.sencoA, "jamie", { types: ["delivery"] })).length).toBe(2);
  });
  it("keeps provider notes private until one is shared with the SENCo", async () => {
    const hp = mk("hp9", "HEALTH_PROFESSIONAL", "schoolA");
    db.user.rows.push(hp);
    const note = await ma.addProviderNote(hp, { id: "jamie", tenantId: "schoolA" }, "Working hypothesis");
    expect((await ma.providerNotes(u.sencoA, "jamie")).length).toBe(0);
    await expect(ma.shareProviderNote(u.sencoA, note.id)).rejects.toMatchObject({ status: 404 });
    const obs = await ma.shareProviderNote(hp, note.id);
    expect(obs.audience).toBe("SENCO_ONLY");
    await expect(ma.shareProviderNote(hp, note.id)).rejects.toMatchObject({ code: "ALREADY_SHARED" });
  });
  it("records an incident as restricted to the safeguarding lead", async () => {
    const obsRoute = await import("@/app/api/observations/route");
    db.pupilAssignment.rows.push({ id: "asTa2", pupilId: "jamie", userId: "taA", active: true });
    as(u.taA);
    const r = await obsRoute.POST(json({ pupilId: "jamie", body: "Restraint used", incident: true, audience: "SENCO_ONLY" }));
    expect(r.status).toBe(200);
    expect(db.observation.rows.at(-1)?.sensitivity).toBe("S4");
  });
});

describe("the record on a date (W10)", () => {
  it("shows the plan in force then and entries as they were, for leads only", async () => {
    const asAt = await import("@/app/api/pupils/[id]/as-at/route");
    Object.assign(db.ehcpVersion.rows[0], { status: "SUPERSEDED", versionNumber: 1, effectiveDate: new Date("2026-01-01"), createdAt: new Date("2026-01-01") });
    db.ehcpVersion.rows.push({ id: "planJamie2", pupilId: "jamie", tenantId: "schoolA", status: "CURRENT", versionNumber: 2, effectiveDate: new Date("2026-09-01"), createdAt: new Date("2026-09-01") });
    db.deliveryRecord.rows.length = 0;
    db.report.rows.length = 0;
    db.concern.rows.length = 0;
    db.observation.rows.push({ id: "ob1", pupilId: "jamie", tenantId: "schoolA", authorId: "sencoA", authorRole: "SENCO", body: "Now", audience: "STAFF", approvalStatus: "APPROVED", sensitivity: "S1", createdAt: new Date("2026-03-01") });
    db.recordHistory.rows.push({ id: "h1", observationId: "ob1", version: 1, snapshotJson: { body: "Then" }, editedById: "sencoA", editedAt: new Date("2026-05-01") });
    as(u.sencoA);
    const d = await (await asAt.GET(new Request("http://t/x?date=2026-04-01"), p("jamie"))).json();
    expect(d.plan.versionNumber).toBe(1);
    const e = d.entries.find((x: { id: string }) => x.id === "ob1");
    expect(e.summary).toBe("Then");
    expect(e.changedSince).toBe(true);
    db.pupilAssignment.rows.push({ id: "asTa3", pupilId: "jamie", userId: "taA", active: true });
    as(u.taA);
    expect((await asAt.GET(new Request("http://t/x?date=2026-04-01"), p("jamie"))).status).toBe(403);
  });
});

describe("health and social care see only what they are involved in (L38)", () => {
  it("narrows a health professional until the SENCo grants the whole record", async () => {
    const { requirePupilAccess: rpa } = await import("@/lib/authz");
    const fr = await import("@/app/api/pupils/[id]/full-record/route");
    const hp = mk("hpL", "HEALTH_PROFESSIONAL", "schoolA");
    db.user.rows.push(hp);
    db.pupilAssignment.rows.push({ id: "asHp", pupilId: "jamie", userId: "hpL", active: true });
    await expect(rpa(hp, "jamie", "full")).rejects.toMatchObject({ code: "PROVIDER_LIMITED_VIEW" });
    as(u.taA);
    expect((await fr.POST(json({ action: "grant", userId: "hpL", reason: "x" }), p("jamie"))).status).toBe(403);
    as(u.sencoA);
    expect((await fr.POST(json({ action: "grant", userId: "hpL", reason: "" }), p("jamie"))).status).toBe(400);
    expect((await fr.POST(json({ action: "grant", userId: "hpL", reason: "Leads the health plan" }), p("jamie"))).status).toBe(200);
    await rpa(hp, "jamie", "full");
    const list = await (await fr.GET(new Request("http://t"), p("jamie"))).json();
    await fr.POST(json({ action: "end", grantId: list.people[0].grant.id }), p("jamie"));
    await expect(rpa(hp, "jamie", "full")).rejects.toMatchObject({ code: "PROVIDER_LIMITED_VIEW" });
  });
});
