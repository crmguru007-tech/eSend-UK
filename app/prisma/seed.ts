import { PrismaClient, Role } from "@prisma/client";
import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { writeFileSync } from "fs";

/**
 * Caller: prisma db seed / docker entry. Schemas: User, Pupil, PupilAssignment, ParentPupilLink.
 * Demonstrates per-pupil parents (Jamie→parent@home.test, Aisha→parent2@home.test) + TA/Teacher assignments.
 * User: "arent visbile on TA, Teacher, second every student is being added in the same parent… complete flow"
 */
const prisma = new PrismaClient();

/** Demo accounts share one known password, so never seed a production database by accident. */
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || "Password123!";
/** DEMO_ACCOUNTS_MFA=false seeds the demo accounts without an authenticator code, for public demos. */
const DEMO_ACCOUNTS_MFA = process.env.DEMO_ACCOUNTS_MFA !== "false";

/**
 * A fresh random authenticator secret (base32, 160 bits) for each demo MFA account. MFA can only be set up
 * through an invite or set-up link, and demo accounts have none, so the seed enrols them itself and hands the
 * secrets over: in its printed output, and in the file named by DEMO_MFA_OUT if set.
 */
function demoTotpSecret() {
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const b of randomBytes(20)) bits += b.toString(2).padStart(8, "0");
  return bits.match(/.{5}/g)!.map((c) => B32[parseInt(c, 2)]).join("");
}

async function main() {
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_DEMO_SEED !== "true") {
    throw new Error(
      "Refusing to seed demo accounts with NODE_ENV=production. Set ALLOW_DEMO_SEED=true only for a throwaway demo database."
    );
  }
  // The audit lock (npm run db:audit-lock) marks a database whose history must be kept: never wipe it.
  const locked = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_trigger WHERE tgname = 'audit_event_no_delete'`;
  if (Number(locked[0]?.n ?? 0) > 0) {
    throw new Error(
      "This database has the append-only audit lock, so the demo seed will not wipe it. Use a fresh database (for example `npx prisma db push --force-reset` on a throwaway one)."
    );
  }
  await prisma.auditEvent.deleteMany();
  await prisma.passwordSetToken.deleteMany();
  await prisma.session.deleteMany();
  await prisma.deliveryRecord.deleteMany();
  await prisma.expectedSession.deleteMany();
  await prisma.provisionItem.deleteMany();
  await prisma.outcome.deleteMany();
  await prisma.ehcpVersion.deleteMany();
  await prisma.pupilAssignment.deleteMany();
  await prisma.parentPupilLink.deleteMany();
  await prisma.pupil.deleteMany();
  await prisma.orgSetting.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organisation.deleteMany();
  await prisma.laDirectoryEntry.deleteMany();

  const la = await prisma.organisation.create({
    data: { name: "Anytown Council", type: "LA" },
  });
  // T12: a demo directory entry (fictional contact details).
  await prisma.laDirectoryEntry.create({
    data: {
      name: "Anytown Council",
      organisationId: la.id,
      intakeChannel: "SECURE_EMAIL",
      intakeEmail: "sen.requests@anytown.example",
      postalAddress: "SEN Team, Anytown Council, Town Hall, Anytown AT1 1AA",
      ownFormRequired: false,
      expectedEvidenceJson: ["ep", "attainment"],
      sendiassName: "Anytown SENDIASS",
      sendiassPhone: "01234 000000",
      localOfferUrl: "https://anytown.example/local-offer",
      postcodesJson: ["AT1", "AT2"],
      ownerName: "Demo data",
    },
  });
  const school = await prisma.organisation.create({
    data: { name: "Anytown Example Primary", type: "SCHOOL", laId: la.id },
  });

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 12);

  const users: Array<{ email: string; name: string; role: Role; organisationId: string; mfa?: boolean }> = [
    { email: "senco@school.test", name: "Sam SENCo", role: "SENCO", organisationId: school.id, mfa: true },
    { email: "ta@school.test", name: "Taylor TA", role: "TA", organisationId: school.id, mfa: true },
    { email: "teacher@school.test", name: "Terry Teacher", role: "TEACHER", organisationId: school.id, mfa: true },
    { email: "admin@school.test", name: "Alex Admin", role: "SCHOOL_ADMIN", organisationId: school.id, mfa: true },
    { email: "head@school.test", name: "Harper Head", role: "HEADTEACHER", organisationId: school.id, mfa: true },
    // 360 feedback (video 7): the DSL is not the head. A deputy holds the role, and another senior leader
    // is the SLT lead for SEND who hears about overdue actions first.
    { email: "dsl@school.test", name: "Dev Deputy (DSL)", role: "TEACHER", organisationId: school.id, mfa: true },
    { email: "slt@school.test", name: "Sasha SLT Lead", role: "TEACHER", organisationId: school.id, mfa: true },
    { email: "la@council.test", name: "Lee LA Officer", role: "LA_USER", organisationId: la.id, mfa: true },
    { email: "laadmin@council.test", name: "Lana LA Admin", role: "LA_ADMIN", organisationId: la.id, mfa: true },
    { email: "parent@home.test", name: "Pat Parent", role: "PARENT", organisationId: school.id },
    { email: "parent2@home.test", name: "Priya Parent", role: "PARENT", organisationId: school.id },
    { email: "dpo@school.test", name: "Drew DPO", role: "DPO", organisationId: school.id, mfa: true },
    { email: "sysadmin@esend.test", name: "Sys Admin", role: "SYSTEM_ADMIN", organisationId: school.id, mfa: true },
  ];

  const created: Record<string, string> = {};
  const mfaSecrets: Record<string, string> = {};
  for (const u of users) {
    const mfa = Boolean(u.mfa) && DEMO_ACCOUNTS_MFA;
    const mfaSecret = mfa ? demoTotpSecret() : null;
    if (mfaSecret) mfaSecrets[u.email] = mfaSecret;
    const row = await prisma.user.create({
      data: {
        email: u.email,
        name: u.name,
        role: u.role,
        organisationId: u.organisationId,
        passwordHash,
        mfaEnabled: mfa,
        // A random secret per account and per seed: there is no shared MFA code.
        mfaSecret,
        identityPool: u.role === "PARENT" ? "parent_external" : "professional",
        // KCSIE: every school names a designated safeguarding lead. It is not the head (360 feedback, video 7).
        designatedSafeguardingLead: u.email === "dsl@school.test",
        sltSendLead: u.email === "slt@school.test",
      },
    });
    if (u.email === "parent@home.test") created["PARENT"] = row.id;
    else if (u.email === "parent2@home.test") created["PARENT2"] = row.id;
    else if (u.email === "dsl@school.test") created["DSL"] = row.id;
    else if (u.email === "slt@school.test") created["SLT"] = row.id;
    else created[u.role] = row.id;
    if (u.email.startsWith("ta")) created["TA"] = row.id;
    if (u.email.startsWith("senco")) created["SENCO"] = row.id;
    if (u.email.startsWith("la@")) created["LA_USER"] = row.id;
  }

  const jamie = await prisma.pupil.create({
    data: {
      tenantId: school.id,
      legalName: "Jamie Smith",
      preferredName: "Jamie",
      dateOfBirth: new Date("2017-04-03T00:00:00.000Z"),
      upn: "A123456789012",
      admissionNumber: "ADM-1001",
      sex: "M",
      homeLanguage: "English",
      yearGroup: "Year 4",
      tutorGroup: "4B",
      senStatus: "EHCP",
      startDate: new Date("2021-09-01T00:00:00.000Z"),
      status: "ACTIVE",
    },
  });

  const aisha = await prisma.pupil.create({
    data: {
      tenantId: school.id,
      legalName: "Aisha Khan",
      preferredName: "Aisha",
      dateOfBirth: new Date("2016-11-12T00:00:00.000Z"),
      upn: "B987654321098",
      admissionNumber: "ADM-1002",
      sex: "F",
      homeLanguage: "Urdu",
      yearGroup: "Year 5",
      tutorGroup: "5A",
      senStatus: "SEN_SUPPORT",
      startDate: new Date("2023-09-01T00:00:00.000Z"),
      status: "ACTIVE",
    },
  });

  for (const role of ["SENCO", "TA", "TEACHER", "SCHOOL_ADMIN", "HEADTEACHER", "DSL", "SLT"]) {
    const id = created[role];
    if (id) {
      await prisma.pupilAssignment.create({
        data: { pupilId: jamie.id, userId: id, active: true },
      });
      await prisma.pupilAssignment.create({
        data: { pupilId: aisha.id, userId: id, active: true },
      });
    }
  }
  await prisma.parentPupilLink.create({
    data: {
      pupilId: jamie.id,
      parentUserId: created["PARENT"],
      hasParentalResponsibility: true,
    },
  });
  await prisma.parentPupilLink.create({
    data: {
      pupilId: aisha.id,
      parentUserId: created["PARENT2"],
      hasParentalResponsibility: true,
    },
  });

  await prisma.orgSetting.create({
    data: { organisationId: school.id, key: "simple_log_auto_publish", value: "true" },
  });

  if (process.env.DEMO_MFA_OUT) writeFileSync(process.env.DEMO_MFA_OUT, JSON.stringify(mfaSecrets, null, 2));
  console.log(
    JSON.stringify(
      { schoolId: school.id, laId: la.id, jamieId: jamie.id, aishaId: aisha.id, users: created, demoMfaSecrets: mfaSecrets },
      null,
      2
    )
  );
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
