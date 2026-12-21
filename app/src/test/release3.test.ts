import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";
import { readyToSend } from "./request-ready";

/** Release 3: the rest of the request journey (epic T) and multi-agency advice (epic U). */
const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n)! } : undefined), set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers(),
}));

const requests = await import("@/app/api/requests/route");
const letters = await import("@/app/api/requests/letters/route");
const pack = await import("@/app/api/requests/[id]/pack/route");
const attainment = await import("@/app/api/pupils/[id]/attainment/route");
const chronology = await import("@/app/api/pupils/[id]/chronology/route");
const directory = await import("@/app/api/admin/la-directory/route");
const docRequests = await import("@/app/api/document-requests/route");
const secure = await import("@/app/api/secure/route");
const advice = await import("@/app/api/advice/route");
const services = await import("@/app/api/services/route");
const caseLinks = await import("@/app/api/case-links/route");
const { costRow, provisionMap } = await import("@/lib/provision-map");
const { attainmentGaps, cleanSubjects } = await import("@/lib/attainment");
const { requiredAdvice, dueReminder } = await import("@/lib/advice-rules");
const { addWorkingDays } = await import("@/lib/request-rules");
const { sendAdviceReminders } = await import("@/lib/advice");
const { expireDocumentRequests } = await import("@/lib/requests");
const { createHash } = await import("node:crypto");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const json = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const act = (body: Record<string, unknown>) => requests.POST(json(body));
const setMode = (laId: string, mode: string) => db.orgSetting.rows.push({ id: `m-${laId}`, organisationId: laId, key: "COUNCIL_MODE", value: mode });
const rates = { rateTa: 18, rateTeacher: 45, rateSenco: 50, rateSpecialist: 60, notionalThreshold: 6000 };
const health = { id: "nurse", email: "nurse@nhs.test", name: "Nurse N", role: "HEALTH_PROFESSIONAL", organisationId: null, identityPool: "professional", mfaEnabled: false, accessRevokedAt: null, passwordSetRequired: false } as unknown as SessionUser;
const ep = { ...health, id: "epUser", email: "ep@la1.test", name: "Dr EP", role: "EXTERNAL_PROFESSIONAL" } as unknown as SessionUser;
const head = { ...health, id: "headA", email: "headA@school.test", name: "Head A", role: "HEADTEACHER", organisationId: "schoolA" } as unknown as SessionUser;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  jar.clear();
  Object.assign(db.pupil.rows[0], { dateOfBirth: new Date("2016-05-01"), upn: "A123", yearGroup: "Year 5" });
  Object.assign(db.pupil.rows[1], { dateOfBirth: new Date("2015-02-01") });
  db.user.rows.push(health, ep, head);
  db.pupilAssignment.rows.push({ id: "asN", pupilId: "jamie", userId: "nurse", active: true });
});

async function sentSchoolRequest(mode = "OFF_PLATFORM") {
  setMode("la1", mode);
  as(u.sencoA);
  const r = (await (await act({ action: "create", pupilId: "jamie", route: "R4" })).json()).request;
  await act({ action: "save", id: r.id, sections: { needs: "Speech", why: "No progress" }, familyInformed: true, familyInformedAt: "2026-12-01", familyView: "AGREES" });
  await act(readyToSend(r.id));
  const body = mode === "NATIVE" ? { action: "submit", id: r.id, confirm: true } : { action: "submit", id: r.id, confirm: true, channel: "SECURE_EMAIL", recipient: "SEN Team", sentAt: "2026-11-20T09:00:00Z" };
  expect((await act(body)).status).toBe(200);
  return r.id as string;
}

describe("provision map and attainment (T3, T4)", () => {
  it("costs a row as hours x rate / group size plus bought-in cost, and flags the threshold", () => {
    const row = costRow(1, { what: "Speech group", role: "TA", sessionsPerWeek: "3", minutes: "30", weeks: "12", groupSize: "3" }, rates);
    expect(row).toMatchObject({ hours: 18, hourlyRate: 18, costPerPupil: 108, complete: true });
    expect(costRow(1, { role: "EXTERNAL", externalCost: "£1,200" }, rates)).toMatchObject({ costPerPupil: 1200, complete: true });
    expect(costRow(1, { what: "Something" }, rates).complete).toBe(false);
    const map = provisionMap([{ cycleNumber: 1, provisionJson: [{ role: "SPECIALIST", sessionsPerWeek: "5", minutes: "60", weeks: "39", groupSize: "1" }] }], rates);
    expect(map).toMatchObject({ totalHours: 195, totalCost: 11700, overThreshold: true, costed: true });
  });

  it("shows a gap only with three or more points, and keeps physical interventions to the safeguarding lead", async () => {
    const { subjects } = cleanSubjects([{ subject: "Reading", points: [{ date: "2026-01-01", value: "2" }, { date: "2026-04-01", value: "2" }] }]);
    expect(attainmentGaps(subjects)).toEqual(["Reading has 2 of 3 data points"]);
    as(u.sencoA);
    expect((await attainment.PUT(json({ subjects: [], physicalInterventions: "Held once" }, "PUT"), p("jamie"))).status).toBe(403);
    expect((await attainment.PUT(json({ attendancePercent: 140 }, "PUT"), p("jamie"))).status).toBe(400);
    expect((await attainment.PUT(json({ subjects: [{ subject: "Maths", points: [] }], attendancePercent: 91.5, suspensions: 1 }, "PUT"), p("jamie"))).status).toBe(200);
    as(u.taA);
    db.pupilAssignment.rows.push({ id: "asT", pupilId: "jamie", userId: "taA", active: true });
    expect((await attainment.PUT(json({ attendancePercent: 90 }, "PUT"), p("jamie"))).status).toBe(403);
    as(u.parentA);
    const got = await (await attainment.GET(new Request("http://t"), p("jamie"))).json();
    expect(got.summary).toMatchObject({ attendancePercent: 91.5, suspensions: 1 });
    expect(got.summary.physicalInterventions).toBeUndefined();
  });
});

describe("professional referral (T10)", () => {
  it("lets a professional bring a child to the LA's attention, without starting the statutory clock", async () => {
    setMode("la1", "OFF_PLATFORM");
    as(health);
    const res = await act({ action: "create", pupilId: "jamie", route: "R4" });
    expect(res.status).toBe(403);
    const r = (await (await act({ action: "create", pupilId: "jamie", route: "R6" })).json()).request;
    expect(r.route).toBe("R6");
    await act({ action: "save", id: r.id, sections: { concern: "Not talking at clinic", familyTold: "Yes, on 1 Dec" } });
    expect((await act({ action: "submit", id: r.id, confirm: true, channel: "SECURE_EMAIL", recipient: "Front door", sentAt: "2026-11-20T09:00:00Z" })).status).toBe(200);
    const saved = db.assessmentRequest.rows.find((x) => x.id === r.id)!;
    expect(saved.decisionDueBy).toBeNull();
    expect(db.sendCase.rows[0].status).toBe("REFERRAL");
    const html = await (await pack.GET(new Request("http://t/api?format=html"), p(r.id))).text();
    expect(html).toContain("section 24");
    // The school can still start its own request while the referral is open.
    as(u.sencoA);
    expect((await act({ action: "create", pupilId: "jamie", route: "R4" })).status).toBe(200);
    // The referrer sees only their own referral's progress.
    as(health);
    const mine = await (await requests.GET(new Request("http://t/api?pupilId=jamie"))).json();
    expect(mine.requests).toHaveLength(1);
    expect(mine.requests[0].tracker.plain).toContain("Not yet acknowledged");
  });
});

describe("LA letters (T16) and re-requests (T19)", () => {
  it("records letters reported by the requester and moves the case on; the LA on eSEND records its own", async () => {
    const id = await sentSchoolRequest();
    expect((await (await letters.POST(json({ requestId: id, kind: "ACKNOWLEDGEMENT" }))).json()).error).toBe("DATE_REQUIRED");
    expect((await letters.POST(json({ requestId: id, kind: "ACKNOWLEDGEMENT", letterDate: "2026-11-01" }))).status).toBe(400);
    expect((await letters.POST(json({ requestId: id, kind: "ACKNOWLEDGEMENT", letterDate: "2026-11-22" }))).status).toBe(200);
    expect(db.assessmentRequest.rows.find((x) => x.id === id)!.acknowledgedAt).toBeTruthy();
    as(u.la1);
    expect((await (await letters.POST(json({ requestId: id, kind: "DECISION_NOT_ASSESS", letterDate: "2026-12-01" }))).json()).error).toBeDefined();
    as(u.sencoA);
    expect((await letters.POST(json({ requestId: id, kind: "DECISION_NOT_ASSESS", letterDate: "2026-12-01" }))).status).toBe(200);
    expect(db.sendCase.rows[0].status).toBe("NOT_ASSESSING");
    expect(db.assessmentRequest.rows.find((x) => x.id === id)!.status).toBe("DECIDED");
    expect(db.councilEvent.rows.map((e) => e.kind)).toEqual(expect.arrayContaining(["ACKNOWLEDGED", "ASSESSMENT_DECISION"]));
    expect(db.laLetter.rows.every((l) => l.source === "RECORDED_BY_SCHOOL")).toBe(true);

    // A fresh request after a refusal links to the earlier one and asks what is new first.
    const again = (await (await act({ action: "create", pupilId: "jamie", route: "R4" })).json()).request;
    expect(again.previousRequestId).toBe(id);
    const got = await (await requests.GET(new Request("http://t/api?pupilId=jamie"))).json();
    const fresh = got.requests.find((x: { id: string }) => x.id === again.id);
    expect(fresh.sections[0]).toMatchObject({ id: "whatIsNew", required: true });
  });

  it("refuses requester-reported letters where the LA works in eSEND", async () => {
    const id = await sentSchoolRequest("NATIVE");
    expect((await (await letters.POST(json({ requestId: id, kind: "ACKNOWLEDGEMENT", letterDate: new Date().toISOString().slice(0, 10) }))).json()).error).toBe("LA_RECORDS_ITS_OWN");
    as(u.la1);
    expect((await letters.POST(json({ requestId: id, kind: "DECISION_ASSESS", letterDate: new Date().toISOString().slice(0, 10) }))).status).toBe(200);
    expect(db.sendCase.rows[0].status).toBe("ASSESSING");
  });
});

describe("LA directory (T8)", () => {
  it("is kept by the system admin and suggests the LA from the postcode", async () => {
    as(u.sencoA);
    expect((await directory.PUT(json({ name: "LA One", intakeChannel: "POST" }, "PUT"))).status).toBe(403);
    as(u.sysadmin);
    expect((await directory.PUT(json({ name: "LA One", intakeChannel: "FAX" }, "PUT"))).status).toBe(400);
    expect((await directory.PUT(json({ name: "LA One", intakeChannel: "PORTAL", portalUrl: "http://insecure" }, "PUT"))).status).toBe(400);
    const res = await directory.PUT(json({ name: "LA One", organisationId: "la1", intakeChannel: "PORTAL", portalUrl: "https://la1.example/send", expectedEvidence: ["ep"], postcodes: ["AT1"], sendiassName: "LA1 SENDIASS", verified: true }, "PUT"));
    expect(res.status).toBe(200);
    Object.assign(db.pupil.rows[0], { address: "1 High St, AT1 2BB" });
    setMode("la1", "OFF_PLATFORM");
    as(u.parentA);
    const r = (await (await act({ action: "create", pupilId: "jamie", route: "R1" })).json()).request;
    expect(r.laDirectoryId).toBe(db.laDirectoryEntry.rows[0].id);
  });
});

describe("documents by secure link (T22)", () => {
  it("asks someone without an account for a document; the code is needed, limited and spent", async () => {
    as(u.taA);
    expect((await docRequests.POST(json({ action: "ask", pupilId: "jamie", recipientName: "Ms SALT", recipientEmail: "salt@nhs.test", docType: "SALT_REPORT" }))).status).toBe(403);
    as(u.sencoA);
    const res = await docRequests.POST(json({ action: "ask", pupilId: "jamie", recipientName: "Ms SALT", recipientEmail: "salt@nhs.test", docType: "SALT_REPORT", message: "Latest report please" }));
    expect(res.status).toBe(200);
    const mail = db.emailOutbox.rows.find((m) => m.template === "secureLink")!;
    const token = decodeURIComponent(String(mail.link).split("token=")[1]);
    const link = db.secureLink.rows[0];
    expect(link.tokenHash).toBe(sha(token));
    const before = await (await secure.GET(new Request(`http://t/api?token=${encodeURIComponent(token)}`))).json();
    expect(before).toMatchObject({ purpose: "DOCUMENT", verified: false, task: null });
    expect((await secure.GET(new Request("http://t/api?token=wrong"))).status).toBe(404);
    expect((await secure.POST(json({ token, action: "code" }))).status).toBe(200);
    expect((await secure.POST(json({ token, action: "code" }))).status).toBe(429);
    const code = String((db.emailOutbox.rows.find((m) => m.template === "secureCode")!.valuesJson as { code: string }).code);
    expect(link.otpHash).toBe(sha(`${link.id}:${code}`));
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await (await secure.POST(json({ token, action: "verify", code: wrong }))).json()).error).toBe("WRONG_CODE");
    const ok = await secure.POST(json({ token, action: "verify", code }));
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    jar.set(`esend_secure_${link.id}`, decodeURIComponent(cookie.split(";")[0].split("=")[1]));
    const after = await (await secure.GET(new Request(`http://t/api?token=${encodeURIComponent(token)}`))).json();
    expect(after.task).toMatchObject({ kind: "DOCUMENT", message: "Latest report please" });
    const form = new FormData();
    form.set("token", token);
    form.set("file", new File([Buffer.from("%PDF-1.4\n%%EOF")], "salt.pdf", { type: "application/pdf" }));
    const up = await secure.POST(new Request("http://t/api", { method: "POST", body: form }));
    expect(up.status).toBe(200);
    expect(db.documentRequest.rows[0]).toMatchObject({ status: "RECEIVED" });
    expect(db.attachment.rows.at(-1)).toMatchObject({ kind: "EVIDENCE", docType: "SALT_REPORT", uploadedById: "sencoA" });
    // The link is spent.
    expect((await secure.GET(new Request(`http://t/api?token=${encodeURIComponent(token)}`))).status).toBe(404);
  });

  it("locks the code after five wrong tries and expires open requests whose links have lapsed", async () => {
    as(u.sencoA);
    await docRequests.POST(json({ action: "ask", pupilId: "jamie", recipientName: "Ms SALT", recipientEmail: "salt@nhs.test", docType: "SALT_REPORT" }));
    const token = decodeURIComponent(String(db.emailOutbox.rows.find((m) => m.template === "secureLink")!.link).split("token=")[1]);
    await secure.POST(json({ token, action: "code" }));
    const code = String((db.emailOutbox.rows.find((m) => m.template === "secureCode")!.valuesJson as { code: string }).code);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await secure.POST(json({ token, action: "verify", code: wrong }));
    expect((await (await secure.POST(json({ token, action: "verify", code }))).json()).error).toBe("TOO_MANY_ATTEMPTS");
    db.secureLink.rows[0].expiresAt = new Date(Date.now() - 1000);
    await expireDocumentRequests(new Date());
    expect(db.documentRequest.rows[0].status).toBe("EXPIRED");
  });
});

describe("advice (epic U)", () => {
  const addServices = () =>
    db.serviceDirectoryEntry.rows.push(
      { id: "svcEp", laId: "la1", name: "LA1 Educational Psychology", serviceType: "EP", leadName: "Lead EP", leadEmail: "ep.lead@la1.test", active: true },
      { id: "svcHealth", laId: "la1", name: "Community Paeds", serviceType: "PAEDIATRICS", leadName: "Dr Lead", leadEmail: "paeds@nhs.test", active: true }
    );

  it("works out the statutory advice and asks each service; missing services are listed", async () => {
    expect(requiredAdvice({ age: 15, yearGroup: "Year 10", flags: { hearing: true } }).required).toEqual(expect.arrayContaining(["EDUCATIONAL", "PSYCHOLOGICAL", "HEALTH", "SOCIAL_CARE", "PFA", "QTOD"]));
    expect(requiredAdvice({ age: 9, yearGroup: "Year 5" }).required).not.toContain("PFA");
    addServices();
    await sentSchoolRequest("NATIVE");
    as(u.sencoA);
    expect((await advice.POST(json({ action: "statutory", pupilId: "jamie" }))).status).toBe(403);
    as(u.la1);
    const out = await (await advice.POST(json({ action: "statutory", pupilId: "jamie" }))).json();
    expect(out.created).toHaveLength(3);
    expect(out.missing).toEqual(["SOCIAL_CARE"]);
    const edu = db.adviceRequest.rows.find((a) => a.adviceType === "EDUCATIONAL")!;
    expect(edu.adviserUserId).toBe("headA");
    expect(db.caseLink.rows.find((l) => l.userId === "headA")).toMatchObject({ scope: "ADVICE" });
    expect(db.secureLink.rows.filter((l) => l.purpose === "ADVICE")).toHaveLength(2);
    expect(db.councilEvent.rows.filter((e) => e.kind === "ADVICE_REQUESTED")).toHaveLength(3);
  });

  it("locks submitted advice, versions changes, and shares it unless a hold is recorded", async () => {
    await sentSchoolRequest("NATIVE");
    as(u.la1);
    const ar = (await (await advice.POST(json({ action: "request", pupilId: "jamie", adviceType: "PSYCHOLOGICAL", adviserUserId: "epUser" }))).json()).advice;
    expect((await advice.POST(json({ action: "request", pupilId: "jamie", adviceType: "PSYCHOLOGICAL", adviserUserId: "epUser" }))).status).toBe(409);
    as(ep);
    expect((await (await advice.GET(new Request("http://t/api?pupilId=jamie"))).json()).advice).toHaveLength(1);
    const incomplete = await (await advice.POST(json({ action: "submit", id: ar.id, sections: {} }))).json();
    expect(incomplete.error).toBe("INCOMPLETE");
    const sections = Object.fromEntries((await (await advice.GET(new Request("http://t/api?pupilId=jamie"))).json()).advice[0].sections.map((s: { id: string }) => [s.id, "Written"]));
    expect((await advice.POST(json({ action: "submit", id: ar.id, sections, outcomes: [{ text: "Talk to peers", tags: ["EDUCATION", "BOGUS"] }] }))).status).toBe(200);
    expect(db.adviceVersion.rows[0].outcomesJson).toEqual([{ text: "Talk to peers", tags: ["EDUCATION"] }]);
    expect((await (await advice.POST(json({ action: "submit", id: ar.id, sections }))).json()).error).toBe("ADVICE_LOCKED");
    as(u.parentA);
    expect((await (await advice.GET(new Request("http://t/api?pupilId=jamie"))).json()).advice).toHaveLength(1);
    as(u.la1);
    await advice.POST(json({ action: "hold", id: ar.id, reason: "Safeguarding review" }));
    as(u.parentA);
    expect((await (await advice.GET(new Request("http://t/api?pupilId=jamie"))).json()).advice).toHaveLength(0);
    as(u.la1);
    expect((await advice.POST(json({ action: "changes", id: ar.id, note: "" }))).status).toBe(400);
    await advice.POST(json({ action: "changes", id: ar.id, note: "Please add outcomes" }));
    as(ep);
    expect((await advice.POST(json({ action: "submit", id: ar.id, sections }))).status).toBe(200);
    expect(db.adviceVersion.rows.map((v) => v.version)).toEqual([1, 2]);
  });

  it("needs a qualified teacher's input to educational advice for a deaf child, and all three agreements for existing advice", async () => {
    await sentSchoolRequest("NATIVE");
    as(u.la1);
    await advice.POST(json({ action: "statutory", pupilId: "jamie", hearing: true }));
    const edu = db.adviceRequest.rows.find((a) => a.adviceType === "EDUCATIONAL")!;
    as(head);
    const g = await (await advice.GET(new Request("http://t/api?pupilId=jamie"))).json();
    const sections = Object.fromEntries(g.advice.find((a: { id: string }) => a.id === edu.id).sections.map((s: { id: string }) => [s.id, "Written"]));
    expect((await (await advice.POST(json({ action: "submit", id: edu.id, sections }))).json()).error).toBe("QUALIFIED_TEACHER_REQUIRED");
    expect((await advice.POST(json({ action: "submit", id: edu.id, sections, qualifiedTeacher: "Ms QTOD" }))).status).toBe(200);
    db.attachment.rows.push({ id: "oldEp", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "ep.pdf", hiddenAt: null, authorName: "Dr Old" });
    as(u.la1);
    expect((await advice.POST(json({ action: "existing", pupilId: "jamie", adviceType: "PSYCHOLOGICAL", attachmentId: "oldEp", adviserAgrees: true, laAgrees: true }))).status).toBe(400);
    expect((await advice.POST(json({ action: "existing", pupilId: "jamie", adviceType: "PSYCHOLOGICAL", attachmentId: "oldEp", adviserAgrees: true, laAgrees: true, rightsHolderAgrees: true }))).status).toBe(200);
  });

  it("lets the school coordinate advice when the LA is off eSEND, and an adviser without an account submit by link", async () => {
    await sentSchoolRequest("OFF_PLATFORM");
    as(u.la1);
    expect((await advice.POST(json({ action: "request", pupilId: "jamie", adviceType: "HEALTH", adviserName: "Dr X", adviserEmail: "x@nhs.test" }))).status).toBe(403);
    as(u.sencoA);
    const ar = (await (await advice.POST(json({ action: "request", pupilId: "jamie", adviceType: "HEALTH", adviserName: "Dr X", adviserEmail: "x@nhs.test" }))).json()).advice;
    const token = decodeURIComponent(String(db.emailOutbox.rows.find((m) => m.template === "secureLink")!.link).split("token=")[1]);
    await secure.POST(json({ token, action: "code" }));
    const code = String((db.emailOutbox.rows.find((m) => m.template === "secureCode")!.valuesJson as { code: string }).code);
    const ok = await secure.POST(json({ token, action: "verify", code }));
    jar.set(`esend_secure_${db.secureLink.rows[0].id}`, decodeURIComponent(ok.headers.get("set-cookie")!.split(";")[0].split("=")[1]));
    const task = (await (await secure.GET(new Request(`http://t/api?token=${encodeURIComponent(token)}`))).json()).task;
    expect(task).toMatchObject({ kind: "ADVICE", adviceType: "HEALTH" });
    const sections = Object.fromEntries(task.sections.map((s: { id: string }) => [s.id, "Written"]));
    expect((await secure.POST(json({ token, action: "advice", sections }))).status).toBe(200);
    expect(db.adviceRequest.rows.find((a) => a.id === ar.id)!.status).toBe("SUBMITTED");
    expect(db.adviceVersion.rows[0]).toMatchObject({ submittedByUserId: null, submittedByName: "Dr X" });
  });

  it("reminds at weeks 2, 4 and 5 and escalates when overdue", () => {
    const at = new Date("2026-01-05T09:00:00Z");
    const due = new Date(at.getTime() + 42 * 86_400_000);
    expect(dueReminder(at, due, [], new Date(at.getTime() + 15 * 86_400_000), addWorkingDays)).toBe("W2");
    expect(dueReminder(at, due, ["W2"], new Date(at.getTime() + 36 * 86_400_000), addWorkingDays)).toBe("W5");
    expect(dueReminder(at, due, ["W2", "W4", "W5"], addWorkingDays(due, 11), addWorkingDays)).toBe("ESC10");
  });

  it("sends an overdue escalation to the service lead once", async () => {
    addServices();
    await sentSchoolRequest("NATIVE");
    as(u.la1);
    await advice.POST(json({ action: "request", pupilId: "jamie", adviceType: "PSYCHOLOGICAL", serviceId: "svcEp" }));
    const ar = db.adviceRequest.rows[0];
    ar.requestedAt = new Date(Date.now() - 60 * 86_400_000);
    ar.dueBy = addWorkingDays(new Date(Date.now() - 18 * 86_400_000), 0);
    ar.remindersJson = [{ kind: "W2" }, { kind: "W4" }, { kind: "W5" }];
    const first = await sendAdviceReminders(new Date());
    expect(Object.keys(first)).toHaveLength(1);
    expect(await sendAdviceReminders(new Date())).toEqual({});
  });
});

describe("services, case links and chronology (U8, U13, chronology)", () => {
  it("lets only the LA admin keep the service directory", async () => {
    as(u.la1);
    expect((await services.PUT(json({ name: "EP", serviceType: "EP", leadName: "L", leadEmail: "l@la.test" }, "PUT"))).status).toBe(403);
    as(u.laAdmin1);
    expect((await services.PUT(json({ name: "EP", serviceType: "NOPE", leadName: "L", leadEmail: "l@la.test" }, "PUT"))).status).toBe(400);
    expect((await services.PUT(json({ name: "EP", serviceType: "EP", leadName: "L", leadEmail: "l@la.test" }, "PUT"))).status).toBe(200);
    expect(db.serviceDirectoryEntry.rows[0]).toMatchObject({ laId: "la1", active: true });
  });

  it("grants a partner time-limited access and ends it with a reason", async () => {
    as(ep);
    const before = await chronology.GET(new Request("http://t"), p("jamie"));
    expect(before.status).toBe(403);
    as(u.sencoA);
    expect((await caseLinks.POST(json({ action: "grant", pupilId: "jamie", userId: "epUser", scope: "READ", basis: "Assessment", endsAt: "2030-01-01" }))).status).toBe(400);
    expect((await caseLinks.POST(json({ action: "grant", pupilId: "jamie", userId: "parentA", scope: "READ", basis: "x", endsAt: new Date(Date.now() + 86_400_000).toISOString() }))).status).toBe(400);
    const g = await caseLinks.POST(json({ action: "grant", pupilId: "jamie", userId: "epUser", scope: "READ", basis: "Assessment", endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString() }));
    expect(g.status).toBe(200);
    as(ep);
    expect((await attainment.GET(new Request("http://t"), p("jamie"))).status).toBe(200);
    as(u.sencoA);
    const id = db.caseLink.rows[0].id;
    expect((await caseLinks.POST(json({ action: "end", id }))).status).toBe(400);
    expect((await caseLinks.POST(json({ action: "end", id, reason: "Assessment finished" }))).status).toBe(200);
    as(ep);
    expect((await attainment.GET(new Request("http://t"), p("jamie"))).status).toBe(403);
  });

  it("builds a chronology from events and manual entries", async () => {
    const id = await sentSchoolRequest();
    await letters.POST(json({ requestId: id, kind: "ACKNOWLEDGEMENT", letterDate: "2026-11-22" }));
    expect((await chronology.POST(json({ date: "2030-01-01", event: "Future" }), p("jamie"))).status).toBe(400);
    expect((await chronology.POST(json({ date: "2025-09-01", event: "Started at School A", agency: "School" }), p("jamie"))).status).toBe(200);
    const rows = (await (await chronology.GET(new Request("http://t"), p("jamie"))).json()).entries as { date: string; event: string }[];
    expect(rows[0].event).toBe("Started at School A");
    expect(rows.length).toBeGreaterThanOrEqual(3);
    as(u.taA);
    expect((await chronology.POST(json({ date: "2025-09-01", event: "x" }), p("jamie"))).status).toBe(403);
  });
});
