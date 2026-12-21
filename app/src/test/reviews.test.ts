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
const contribute = await import("@/app/api/reviews/contribute/route");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const post = (body: unknown) => new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const list = async () => (await (await reviews.GET(new Request("http://t/api?pupilId=jamie"))).json());

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.reviewPack.rows.length = 0;
  db.reviewContribution.rows.length = 0;
  db.ehcpVersion.rows[0].status = "CURRENT";
  db.deliveryRecord.rows.push(
    { id: "d1", pupilId: "jamie", provisionItemId: "provJamie", status: "DELIVERED", approvalStatus: "APPROVED", occurredAt: new Date() },
    { id: "d2", pupilId: "jamie", provisionItemId: "provJamie", status: "MISSED", reason: "STAFF_ABSENT", approvalStatus: "APPROVED", occurredAt: new Date() },
    { id: "d3", pupilId: "jamie", provisionItemId: "provJamie", status: "DELIVERED", approvalStatus: "PENDING", occurredAt: new Date() }
  );
});

async function createReview() {
  as(u.sencoA);
  const res = await reviews.POST(post({
    action: "create",
    pupilId: "jamie",
    meetingDate: "2027-03-10",
    contributors: [
      { name: "Parent A", kind: "PARENT", userId: "parentA", dueDate: "2020-01-01" },
      { name: "Educational psychologist", kind: "PROFESSIONAL" },
    ],
  }));
  expect(res.status).toBe(200);
  return (await res.json()).pack.id as string;
}

describe("annual reviews (I1, I2, I3, I6, I7, H2)", () => {
  it("sets up a review with contributors and planning dates, and flags late contributions", async () => {
    await createReview();
    const { packs, lead } = await list();
    expect(lead).toBe(true);
    expect(packs[0].contributions.map((c: { status: string }) => c.status).sort()).toEqual(["OUTSTANDING", "OVERDUE"]);
    expect(new Date(packs[0].circulateBy).toISOString().slice(0, 10)).toBe("2027-02-24");
  });

  it("refuses a contributor account with no link to the pupil, and other schools", async () => {
    as(u.sencoA);
    expect((await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2027-03-10", contributors: [{ name: "X", userId: "parentB" }] }))).status).toBe(400);
    as(u.sencoB);
    expect((await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2027-03-10" }))).status).toBe(403);
    as(u.taA);
    expect((await reviews.POST(post({ action: "create", pupilId: "jamie", meetingDate: "2027-03-10" }))).status).toBe(403);
  });

  it("lets the parent see and answer only their own request, until the pack is circulated", async () => {
    const packId = await createReview();
    as(u.parentA);
    const { packs } = await list();
    expect(packs[0].contributions).toHaveLength(1);
    expect(packs[0].snapshotJson).toBeNull();
    const mine = packs[0].contributions[0].id;
    const other = db.reviewContribution.rows.find((c) => c.id !== mine)!.id;
    expect((await contribute.POST(post({ contributionId: other, body: "hi" }))).status).toBe(404);
    expect((await contribute.POST(post({ contributionId: mine, body: "Jamie is happier at lunch." }))).status).toBe(200);

    as(u.sencoA);
    await reviews.POST(post({ action: "freeze", packId, redactionChecked: true }));
    as(u.parentA);
    expect((await contribute.POST(post({ contributionId: mine, body: "late change" }))).status).toBe(409);
  });

  it("freezes a pack from approved records only, with reasons and outstanding contributors", async () => {
    const packId = await createReview();
    const contrib = db.reviewContribution.rows.find((c) => c.kind === "PARENT")!;
    await contribute.POST(post({ contributionId: contrib.id, body: "x" })).catch(() => null);
    as(u.parentA);
    await contribute.POST(post({ contributionId: contrib.id, body: "Going well" }));
    as(u.sencoA);
    // 360 feedback (video 6): nothing is circulated until someone has checked what must be redacted.
    expect((await (await reviews.POST(post({ action: "freeze", packId }))).json()).error).toBe("REDACTION_CHECK_REQUIRED");
    const res = await reviews.POST(post({ action: "freeze", packId, redactionChecked: true }));
    const snap = (await res.json()).pack.snapshotJson;
    expect(snap.provision[0]).toMatchObject({ delivered: 1, notDelivered: 1 });
    expect(snap.provision[0].reasons).toHaveLength(1);
    expect(snap.contributions).toHaveLength(1);
    expect(snap.outstanding).toEqual(["Educational psychologist"]);
    expect((await reviews.POST(post({ action: "addContributor", packId, contributor: { name: "Late" } }))).status).toBe(409);
  });

  it("moves a meeting with a reason and records the decision letter with appeal information", async () => {
    const packId = await createReview();
    expect((await reviews.POST(post({ action: "postpone", packId, meetingDate: "2027-04-01" }))).status).toBe(400);
    const moved = await (await reviews.POST(post({ action: "postpone", packId, meetingDate: "2027-04-01", reason: "Parent unwell" }))).json();
    expect(new Date(moved.pack.postponedFrom).toISOString().slice(0, 10)).toBe("2027-03-10");
    const letter = await (await reviews.POST(post({ action: "decisionLetter", packId, date: "2027-05-01" }))).json();
    expect(new Date(letter.pack.appealDeadline).toISOString().slice(0, 10)).toBe("2027-06-30");
    expect(db.auditEvent.rows.filter((r) => r.entityId === packId).map((r) => r.action)).toEqual(
      expect.arrayContaining(["REVIEW_CREATED", "REVIEW_POSTPONED", "DECISION_LETTER_RECORDED"])
    );
  });
});
