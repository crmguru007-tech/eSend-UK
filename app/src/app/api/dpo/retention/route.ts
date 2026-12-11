import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { OUTCOME_TYPES, RECORD_TYPE, RetentionError, blockers, dueForDisposal, executeDisposal } from "@/lib/retention";
import { writeAudit } from "@/lib/audit";

const ROLES = ["DPO", "HEADTEACHER"];

/** K9: what is due, proposals waiting, and certificates issued, for the caller's school. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!ROLES.includes(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const tenantId = user.organisationId;
  const [due, requests, certificates] = await Promise.all([
    dueForDisposal(tenantId),
    prisma.disposalRequest.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } }),
    prisma.deletionCertificate.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } }),
  ]);
  return NextResponse.json({ due, requests, certificates, me: user.id });
}

/**
 * action "propose" { scope: PUPIL_RECORD|WITHDRAWN_MEDIA, pupilId?, reason } | "approve" { id } | "reject" { id }
 * | "setYears" { years } (headteacher only).
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!ROLES.includes(user.role) || !user.organisationId) return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const tenantId = user.organisationId;
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const audit = (action: string, entityId: string, after?: unknown) => writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action, entityType: "DisposalRequest", entityId, after });
    if (b.action === "setPolicy") {
      // Q19: a period per case outcome with its owner and source.
      if (!["HEADTEACHER", "DPO"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
      const type = String(b.recordType || "");
      if (!(type in OUTCOME_TYPES)) throw new AuthzError("INVALID_TYPE", 400);
      const years = Number(b.years);
      if (!Number.isInteger(years) || years < 1 || years > 100) throw new AuthzError("INVALID_YEARS", 400);
      const owner = cleanText(b.owner, 200);
      const source = cleanText(b.source, 300);
      if (!owner || !source) throw new AuthzError("OWNER_AND_SOURCE_REQUIRED", 400);
      const existing = await prisma.retentionPolicy.findFirst({ where: { tenantId, recordType: type } });
      if (existing) await prisma.retentionPolicy.update({ where: { id: existing.id }, data: { retainUntilYears: years, owner, source } });
      else await prisma.retentionPolicy.create({ data: { tenantId, recordType: type, retainUntilYears: years, owner, source } });
      await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "RETENTION_PERIOD_SET", entityType: "RetentionPolicy", entityId: tenantId, after: { recordType: type, years, owner, source } });
      return NextResponse.json({ ok: true });
    }
    if (b.action === "setYears") {
      if (user.role !== "HEADTEACHER") throw new AuthzError("FORBIDDEN", 403);
      const years = Number(b.years);
      if (!Number.isInteger(years) || years < 1 || years > 100) throw new AuthzError("INVALID_YEARS", 400);
      const existing = await prisma.retentionPolicy.findFirst({ where: { tenantId, recordType: RECORD_TYPE } });
      if (existing) await prisma.retentionPolicy.update({ where: { id: existing.id }, data: { retainUntilYears: years } });
      else await prisma.retentionPolicy.create({ data: { tenantId, recordType: RECORD_TYPE, retainUntilYears: years } });
      await writeAudit({ tenantId, actorId: user.id, actorRole: user.role, action: "RETENTION_PERIOD_SET", entityType: "RetentionPolicy", entityId: tenantId, after: { years } });
      return NextResponse.json({ ok: true });
    }
    if (b.action === "propose") {
      const reason = cleanText(b.reason, 500);
      if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
      if (b.scope === "PUPIL_RECORD") {
        const due = await dueForDisposal(tenantId);
        const item = due.pupils.find((p) => p.pupilId === b.pupilId);
        if (!item) throw new AuthzError("NOT_YET_DUE", 409);
        const blocked = await blockers(item.pupilId);
        if (blocked.length) throw new AuthzError(blocked[0], 409);
      } else if (b.scope === "CONTRACT_END") {
        if (user.role !== "HEADTEACHER") throw new AuthzError("FORBIDDEN", 403);
      } else if (b.scope !== "WITHDRAWN_MEDIA") throw new AuthzError("INVALID_SCOPE", 400);
      const open = await prisma.disposalRequest.findFirst({ where: { tenantId, scope: b.scope, pupilId: b.scope === "PUPIL_RECORD" ? b.pupilId : null, status: "PROPOSED" } });
      if (open) throw new AuthzError("ALREADY_PROPOSED", 409);
      const r = await prisma.disposalRequest.create({
        data: { tenantId, scope: b.scope, pupilId: b.scope === "PUPIL_RECORD" ? b.pupilId : null, reason, status: "PROPOSED", proposedById: user.id },
      });
      await audit("DISPOSAL_PROPOSED", r.id, { scope: b.scope });
      return NextResponse.json({ request: r });
    }
    const r = await prisma.disposalRequest.findUnique({ where: { id: String(b.id || "") } });
    if (!r || r.tenantId !== tenantId) throw new AuthzError("NOT_FOUND", 404);
    if (b.action === "reject") {
      if (r.status !== "PROPOSED") throw new AuthzError("NOT_PENDING", 409);
      await prisma.disposalRequest.update({ where: { id: r.id }, data: { status: "REJECTED", decidedById: user.id, decidedAt: new Date() } });
      await audit("DISPOSAL_REJECTED", r.id);
      return NextResponse.json({ ok: true });
    }
    if (b.action === "approve") {
      try {
        const cert = await executeDisposal(r.id, user.id);
        await audit("DISPOSAL_CARRIED_OUT", r.id, { certificateId: cert.id });
        return NextResponse.json({ certificate: cert });
      } catch (e) {
        if (e instanceof RetentionError) throw new AuthzError(e.code, e.status);
        throw e;
      }
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
