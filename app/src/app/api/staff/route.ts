import { NextResponse } from "next/server";
import { getSessionUser, needsMfaEnrolment } from "@/lib/auth";
import { canManagePupils } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { AuthzError, PROFESSIONAL_ROLES, withAuthz } from "@/lib/authz";
import { inviteStaff, validateStaffRows, type StaffRow } from "@/lib/staff";
import { readSpreadsheet, rowsToObjects, SpreadsheetError } from "@/lib/spreadsheet";

const ASSIGNABLE = ["SENCO", "TA", "TEACHER", "SCHOOL_ADMIN", "HEADTEACHER"] as const;
const SELECT = { id: true, name: true, email: true, role: true, accessExpiresAt: true, accessRevokedAt: true, suspendedAt: true, passwordSetRequired: true, restrictedSections: true, designatedSafeguardingLead: true, sltSendLead: true, regulatedActivity: true, saferRecruitmentConfirmedAt: true, mfaEnabled: true, mfaSecret: true } as const;

/** Never send the MFA secret to the browser: only whether set-up is still outstanding. */
function publicPerson({ mfaEnabled, mfaSecret, ...rest }: { mfaEnabled: boolean; mfaSecret: string | null } & Record<string, unknown>) {
  return { ...rest, mfaSetupPending: needsMfaEnrolment({ mfaEnabled, mfaSecret }) };
}

/**
 * School staff, plus outside professionals linked to this school (invited by it, or assigned to one
 * of its pupils), who can be made responsible for provision.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!canManagePupils(user.role)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (!user.organisationId) {
    return NextResponse.json({ error: "NO_TENANT" }, { status: 400 });
  }

  const staff = await prisma.user.findMany({
    where: { organisationId: user.organisationId, role: { in: [...ASSIGNABLE] } },
    select: SELECT,
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });
  const pupilIds = (await prisma.pupil.findMany({ where: { tenantId: user.organisationId }, select: { id: true } })).map((p) => p.id);
  const assigned = pupilIds.length
    ? (await prisma.pupilAssignment.findMany({ where: { pupilId: { in: pupilIds }, active: true }, select: { userId: true } })).map((a) => a.userId)
    : [];
  const professionals = await prisma.user.findMany({
    where: {
      role: { in: PROFESSIONAL_ROLES },
      OR: [{ organisationId: user.organisationId }, { id: { in: [...new Set(assigned)] } }],
    },
    select: SELECT,
    orderBy: [{ role: "asc" }, { name: "asc" }],
  });

  return NextResponse.json({ staff: staff.map(publicPerson), professionals: professionals.map(publicPerson) });
}

const cell = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of Object.keys(o)) if (keys.includes(k.trim().toLowerCase())) return String(o[k] ?? "").trim();
  return "";
};

/**
 * Invite staff or outside professionals to the school (A1, M1). JSON { rows: [{name,email,role}], dryRun? }
 * or a multipart upload (field "file": .xlsx or .csv with name, email, role columns, optional "dryRun").
 * Rows are all checked first (M3); nothing is created while any row has an error.
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!canManagePupils(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  return withAuthz(async () => {
    let rows: StaffRow[];
    let dryRun = false;
    if ((req.headers.get("content-type") || "").includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw new AuthzError("FILE_REQUIRED", 400);
      dryRun = form.get("dryRun") === "true";
      try {
        const objects = rowsToObjects(await readSpreadsheet(file.name, Buffer.from(await file.arrayBuffer()), "staff"));
        rows = objects.map((o) => ({ name: cell(o, "name", "full name"), email: cell(o, "email", "email address"), role: cell(o, "role") }));
      } catch (e) {
        if (e instanceof SpreadsheetError) return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
        throw e;
      }
    } else {
      const body = await req.json().catch(() => ({}));
      if (!Array.isArray(body.rows)) throw new AuthzError("ROWS_REQUIRED", 400);
      rows = body.rows.map((r: Record<string, unknown>) => ({ name: String(r.name ?? ""), email: String(r.email ?? ""), role: String(r.role ?? "") }));
      dryRun = body.dryRun === true;
    }
    if (!rows.length) throw new AuthzError("NO_ROWS", 400);
    if (rows.length > 500) throw new AuthzError("TOO_MANY_ROWS", 400);
    if (dryRun) {
      const errors = await validateStaffRows(user, rows);
      return NextResponse.json({ ok: !errors.length, rows: rows.length, errors });
    }
    const result = await inviteStaff(user, rows);
    return NextResponse.json({ ok: !result.errors.length, ...result }, { status: result.errors.length ? 400 : 200 });
  });
}
