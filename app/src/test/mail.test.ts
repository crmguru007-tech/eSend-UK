import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));

const { adapterFromEnv, deliverQueued, queueEmail, queueReviewReminders } = await import("@/lib/mail");
const { notify } = await import("@/lib/notify");
const { createPasswordSetToken } = await import("@/lib/invites");

beforeEach(() => {
  seedTwoSchools(db);
  db.emailOutbox.rows.length = 0;
  db.notification.rows.length = 0;
  db.notificationPreference.rows.length = 0;
});

describe("email outbox (Q2-ready)", () => {
  it("queues an invite and an alert holding only fixed wording and a link", async () => {
    const { url } = await createPasswordSetToken({ userId: "parentA" });
    await notify(["sencoA"], "decision", "A record about Jamie", "/app/approvals");
    expect(db.emailOutbox.rows.map((r) => r.template)).toEqual(["invite", "alert"]);
    expect(db.emailOutbox.rows[0].link).toBe(url);
    const sent: { to: string; subject: string; text: string }[] = [];
    const r = await deliverQueued({ name: "test", send: async (m) => void sent.push(m) });
    expect(r).toMatchObject({ sent: 2, failed: 0, waiting: 0 });
    expect(sent.map((m) => m.text).join(" ")).not.toContain("Jamie");
    expect(db.emailOutbox.rows.every((x) => x.link === null)).toBe(true);
  });

  it("keeps messages queued when no provider is set, and retries failures", async () => {
    await queueEmail({ toEmail: "x@y.test", template: "invite", link: "/set-password?token=t" });
    expect(adapterFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
    expect(await deliverQueued(null)).toMatchObject({ sent: 0, waiting: 1 });
    const r = await deliverQueued({ name: "down", send: async () => { throw new Error("down"); } });
    expect(r).toMatchObject({ failed: 1, waiting: 1 });
    expect(db.emailOutbox.rows[0]).toMatchObject({ attempts: 1, status: "QUEUED" });
    expect(() => adapterFromEnv({ MAIL_PROVIDER: "http", MAIL_HTTP_URL: "http://plain" } as unknown as NodeJS.ProcessEnv)).toThrow();
    expect(() => adapterFromEnv({ MAIL_PROVIDER: "log", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toThrow();
  });

  it("honours the email preference and does not repeat alerts within the hour", async () => {
    db.notificationPreference.rows.push({ id: "p", userId: "taA", json: { email: false } });
    await notify(["sencoA", "taA"], "decision", "x", "/app/approvals");
    await notify(["sencoA"], "decision", "x", "/app/approvals");
    expect(db.emailOutbox.rows.map((r) => r.toUserId)).toEqual(["sencoA"]);
    expect(db.notification.rows).toHaveLength(3);
  });

  it("keeps non-urgent alerts to staff for the weekly digest unless they ask for each one (S1)", async () => {
    await notify(["sencoA", "parentA"], "approval", "x", "/app/approvals");
    expect(db.emailOutbox.rows.map((r) => r.toUserId)).toEqual(["parentA"]);
    db.notificationPreference.rows.push({ id: "p2", userId: "taA", json: { emailEach: true } });
    await notify(["taA"], "overdue", "x", "/app/my-day");
    expect(db.emailOutbox.rows.map((r) => r.toUserId)).toEqual(["parentA", "taA"]);
    expect(db.notification.rows).toHaveLength(3);
  });

  it("reminds contributors whose review input is due soon", async () => {
    db.reviewContribution.rows.push({ id: "c", reviewPackId: "packJamie", status: "OUTSTANDING", contributorUserId: "parentA", dueDate: new Date(Date.now() + 86_400_000) });
    expect(await queueReviewReminders()).toBe(1);
  });
});
