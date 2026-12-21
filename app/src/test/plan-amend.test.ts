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

const drafts = await import("@/app/api/plans/drafts/route");
const amend = await import("@/app/api/plans/amend/route");
const extracted = await import("@/app/api/plans/[id]/extracted/route");
const activate = await import("@/app/api/plans/[id]/activate/route");
const { itemMarkers } = await import("@/lib/plan-changes");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const req = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const current = () => db.ehcpVersion.rows.find((v) => v.pupilId === "jamie" && v.status === "CURRENT")!;

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.planAmendmentDraft.rows.length = 0;
  db.planAmendment.rows.length = 0;
  Object.assign(db.ehcpVersion.rows[0], { status: "CURRENT", versionNumber: 1 });
  Object.assign(db.provisionItem.rows[0], { wordingAsIssued: "Phonics", frequencyText: "twice weekly", section: "F", assigneeUserId: "taA" });
  Object.assign(db.outcome.rows[0], { itemRef: "E-001", wording: "Read simple sentences", target: "Reads 2-clause sentences" });
});

const changes = [
  { target: "provision", op: "change", itemRef: "F-001", field: "frequency", newValue: "three times weekly" },
  { target: "provision", op: "add", newValue: "Weekly OT session", frequency: "weekly" },
  { target: "outcome", op: "change", itemRef: "E-001", field: "wording", newValue: "Read short paragraphs" },
];

describe("LA amendments (J1, J2)", () => {
  it("keeps a draft hidden from the school and family, then issues it as a stamped new version", async () => {
    as(u.la1);
    const saved = await drafts.POST(req({ pupilId: "jamie", changes }));
    expect(saved.status).toBe(200);
    const draftId = (await saved.json()).draft.id;
    expect(current().id).toBe("planJamie");

    for (const who of [u.sencoA, u.parentA]) {
      as(who);
      expect((await drafts.GET(new Request("http://t/api?pupilId=jamie"))).status).toBe(403);
    }
    as(u.la2);
    expect((await drafts.GET(new Request("http://t/api?pupilId=jamie"))).status).toBe(403);

    as(u.la1);
    expect((await drafts.POST(req({ pupilId: "jamie", draftId, issue: true }))).status).toBe(400);
    const issued = await drafts.POST(req({ pupilId: "jamie", draftId, reason: "Annual review outcome", effectiveDate: "2027-01-04", issue: true }));
    expect(issued.status).toBe(200);
    const v2 = current();
    expect(v2.versionNumber).toBe(2);
    const items = db.provisionItem.rows.filter((r) => r.planVersionId === v2.id);
    expect(items.map((i) => [i.itemRef, i.frequencyText])).toEqual([["F-001", "three times weekly"], ["F-002", "weekly"]]);
    expect(items[0].assigneeUserId).toBe("taA");
    const out = db.outcome.rows.find((o) => o.planVersionId === v2.id)!;
    expect(out).toMatchObject({ wording: "Read short paragraphs", target: "Reads 2-clause sentences" });
    const marks = await itemMarkers(v2.id as string, null);
    expect(Object.keys(marks.amended).sort()).toEqual(["E-001", "F-001", "F-002"]);
    expect(db.planAmendment.rows.find((a) => a.fieldRef === "F-001.frequency")).toMatchObject({ previousValue: "twice weekly", stampedByRole: "LA_USER" });
    expect(db.planAmendmentDraft.rows[0].status).toBe("ISSUED");
  });

  it("rejects changes to items that do not exist or to school-only items, and stale drafts", async () => {
    as(u.la1);
    const bad = await amend.POST(req({ pupilId: "jamie", reason: "x", effectiveDate: "2027-01-01", changes: [{ target: "provision", op: "change", itemRef: "F-999", field: "wording", newValue: "y" }] }));
    expect((await bad.json()).error).toBe("UNKNOWN_ITEM");
    db.provisionItem.rows.push({ id: "so", pupilId: "jamie", planVersionId: "planJamie", tenantId: "schoolA", itemRef: "S-001", isSchoolOnly: true, wordingAsIssued: "Lunch club" });
    const so = await amend.POST(req({ pupilId: "jamie", reason: "x", effectiveDate: "2027-01-01", changes: [{ target: "provision", op: "remove", itemRef: "S-001" }] }));
    expect((await so.json()).error).toBe("SCHOOL_ONLY_ITEM");

    const d = await (await drafts.POST(req({ pupilId: "jamie", changes }))).json();
    expect((await amend.POST(req({ pupilId: "jamie", reason: "other", effectiveDate: "2027-01-01", changes: [{ target: "provision", op: "remove", itemRef: "F-001" }] }))).status).toBe(200);
    expect(db.provisionItem.rows.filter((r) => r.planVersionId === current().id).map((r) => r.itemRef)).toEqual(["S-001"]);
    // X1: the amendment went through the council gateway and was logged as a council event.
    expect(db.councilEvent.rows.filter((e) => e.kind === "PLAN_AMENDED").map((e) => [e.implementation, e.source, e.entityId])).toEqual([["NATIVE", "LA_SCREEN", current().id]]);
    expect(db.auditEvent.rows.some((a) => a.action === "COUNCIL_PLAN_AMENDED")).toBe(true);
    const stale = await drafts.POST(req({ pupilId: "jamie", draftId: d.draft.id, reason: "x", effectiveDate: "2027-01-01", issue: true }));
    expect((await stale.json()).error).toBe("PLAN_CHANGED_SINCE_DRAFT");
  });
});

describe("correcting the extracted copy (B5)", () => {
  beforeEach(() => {
    db.ehcpVersion.rows.push({
      id: "planNew",
      pupilId: "jamie",
      tenantId: "schoolA",
      versionNumber: 2,
      status: "AWAITING_ACTIVATION",
      differsFromOriginal: false,
      extractedJson: { provisions: [{ section: "F", itemRef: "F-001", wording: "Phonix", frequencyText: "weekly" }], outcomes: [], flags: [] },
    });
  });

  it("records the correction, marks the plan as differing and carries the marker after activation", async () => {
    as(u.sencoA);
    const res = await extracted.PATCH(req({ target: "provision", itemRef: "F-001", field: "wording", value: "Phonics" }, "PATCH"), p("planNew"));
    expect(res.status).toBe(200);
    const plan = db.ehcpVersion.rows.find((v) => v.id === "planNew")!;
    expect(plan.differsFromOriginal).toBe(true);
    expect(db.auditEvent.rows.find((r) => r.action === "EXTRACTION_CORRECTED")).toMatchObject({ beforeJson: { value: "Phonix" }, afterJson: { value: "Phonics" } });

    await activate.POST(req({ differsFromOriginal: false }), p("planNew"));
    expect(plan).toMatchObject({ status: "CURRENT", differsFromOriginal: true });
    expect(db.provisionItem.rows.find((r) => r.planVersionId === "planNew")?.wordingAsIssued).toBe("Phonics");
    expect((await itemMarkers("planNew", plan.extractedJson)).corrected).toEqual(["F-001"]);
    expect((await extracted.PATCH(req({ target: "provision", itemRef: "F-001", field: "wording", value: "x" }, "PATCH"), p("planNew"))).status).toBe(400);
  });

  it("is refused for teaching assistants and other schools", async () => {
    as(u.taA);
    expect((await extracted.PATCH(req({ target: "provision", itemRef: "F-001", field: "wording", value: "x" }, "PATCH"), p("planNew"))).status).toBe(403);
    as(u.sencoB);
    expect((await extracted.PATCH(req({ target: "provision", itemRef: "F-001", field: "wording", value: "x" }, "PATCH"), p("planNew"))).status).toBe(403);
  });
});
