import type { SessionUser } from "@/lib/auth";
import type { FakePrisma } from "./fake-prisma";

/**
 * Two local authorities, each with one school:
 *   LA 1 -> School A (pupil Jamie, parent Pat)      LA 2 -> School B (pupil Bea)
 */
export function seedTwoSchools(db: FakePrisma) {
  db.reset();
  db.organisation.rows.push(
    { id: "la1", name: "LA One", type: "LA", laId: null },
    { id: "la2", name: "LA Two", type: "LA", laId: null },
    { id: "schoolA", name: "School A", type: "SCHOOL", laId: "la1" },
    { id: "schoolB", name: "School B", type: "SCHOOL", laId: "la2" }
  );
  const mk = (id: string, role: string, organisationId: string | null): SessionUser & Record<string, unknown> => ({
    id,
    email: `${id}@test`,
    name: id,
    role: role as SessionUser["role"],
    organisationId,
    identityPool: role === "PARENT" ? "parent_external" : "professional",
    mfaEnabled: false,
    accessRevokedAt: null,
    passwordSetRequired: false,
  });
  const users = {
    sencoA: mk("sencoA", "SENCO", "schoolA"),
    taA: mk("taA", "TA", "schoolA"),
    adminA: mk("adminA", "SCHOOL_ADMIN", "schoolA"),
    dpoA: mk("dpoA", "DPO", "schoolA"),
    sencoB: mk("sencoB", "SENCO", "schoolB"),
    taB: mk("taB", "TA", "schoolB"),
    dpoB: mk("dpoB", "DPO", "schoolB"),
    la1: mk("la1user", "LA_USER", "la1"),
    la2: mk("la2user", "LA_USER", "la2"),
    laAdmin1: mk("laAdmin1", "LA_ADMIN", "la1"),
    parentA: mk("parentA", "PARENT", "schoolA"),
    parentB: mk("parentB", "PARENT", "schoolB"),
    sysadmin: mk("sysadmin", "SYSTEM_ADMIN", null),
  };
  db.user.rows.push(...Object.values(users));
  // R5: each school has named a safeguarding lead (a member of staff who is not otherwise used in tests).
  db.user.rows.push(
    { ...mk("dslA", "TEACHER", "schoolA"), designatedSafeguardingLead: true },
    { ...mk("dslB", "TEACHER", "schoolB"), designatedSafeguardingLead: true }
  );
  db.pupil.rows.push(
    { id: "jamie", tenantId: "schoolA", legalName: "Jamie Smith", status: "ACTIVE" },
    { id: "bea", tenantId: "schoolB", legalName: "Bea Jones", status: "ACTIVE" }
  );
  db.parentPupilLink.rows.push(
    { id: "l1", pupilId: "jamie", parentUserId: "parentA" },
    { id: "l2", pupilId: "bea", parentUserId: "parentB" }
  );
  db.ehcpVersion.rows.push({
    id: "planJamie",
    pupilId: "jamie",
    tenantId: "schoolA",
    versionNumber: 1,
    status: "AWAITING_ACTIVATION",
    extractedJson: { provisions: [{ section: "F", itemRef: "F-001", wording: "Phonics" }], outcomes: [], flags: [] },
  });
  db.provisionItem.rows.push(
    { id: "provJamie", pupilId: "jamie", tenantId: "schoolA", planVersionId: "planJamie", itemRef: "F-001" },
    { id: "provBea", pupilId: "bea", tenantId: "schoolB", planVersionId: "planBea", itemRef: "F-001" }
  );
  db.outcome.rows.push({ id: "outJamie", pupilId: "jamie", tenantId: "schoolA", planVersionId: "planJamie" });
  db.deliveryRecord.rows.push({ id: "drJamie", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", status: "DELIVERED", approvalStatus: "SUBMITTED", version: 1 });
  db.concern.rows.push({ id: "conJamie", pupilId: "jamie", tenantId: "schoolA" });
  db.report.rows.push({ id: "repJamie", pupilId: "jamie", tenantId: "schoolA", authorId: "sencoA" });
  db.reviewPack.rows.push({ id: "packJamie", pupilId: "jamie", tenantId: "schoolA" });
  db.session.rows.push(
    { id: "s1", userId: "sencoA", revokedAt: null },
    { id: "s2", userId: "taA", revokedAt: null }
  );
  return users;
}
