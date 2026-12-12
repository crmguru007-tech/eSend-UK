import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { viewerFor } from "@/lib/sensitivity-server";
import { addressFor, mayEditAddress, mayRestrictAddress } from "@/lib/pupil-address";

/** Q3: the pupil's address as this person may see it, and what they may change. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const v = await viewerFor(user);
    return NextResponse.json({ ...addressFor(v, pupil), canEdit: mayEditAddress(v, pupil), canRestrict: mayRestrictAddress(v, pupil) });
  });
}

/**
 * Change the address and/or its restriction: { address?, restricted? }. The address itself is never written
 * to the audit trail, only that it changed and whether it is restricted.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const v = await viewerFor(user);
    if (!mayEditAddress(v, pupil)) throw new AuthzError("FORBIDDEN", 403);
    const b = await req.json().catch(() => ({}));
    const data: { address?: string | null; addressRestricted?: boolean; addressUpdatedAt?: Date } = {};
    if (b.address !== undefined) {
      if (b.address !== null && typeof b.address !== "string") throw new AuthzError("INVALID_ADDRESS", 400);
      const text = typeof b.address === "string" ? b.address.trim() : "";
      if (text.length > 500) throw new AuthzError("INVALID_ADDRESS", 400);
      data.address = text || null;
      data.addressUpdatedAt = new Date();
    }
    if (b.restricted !== undefined) {
      if (typeof b.restricted !== "boolean") throw new AuthzError("INVALID_RESTRICTED", 400);
      if (b.restricted !== Boolean(pupil.addressRestricted) && !mayRestrictAddress(v, pupil)) throw new AuthzError("FORBIDDEN", 403);
      data.addressRestricted = b.restricted;
    }
    if (!Object.keys(data).length) throw new AuthzError("NOTHING_TO_CHANGE", 400);
    const wasRestricted = Boolean(pupil.addressRestricted);
    const updated = await prisma.pupil.update({ where: { id: pupil.id }, data });
    const restrictedChanged = data.addressRestricted !== undefined && data.addressRestricted !== wasRestricted;
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: restrictedChanged ? (data.addressRestricted ? "ADDRESS_RESTRICTED" : "ADDRESS_UNRESTRICTED") : "ADDRESS_UPDATED",
      entityType: "Pupil",
      entityId: pupil.id,
      after: { addressChanged: data.address !== undefined, restricted: Boolean(updated.addressRestricted) },
    });
    return NextResponse.json(addressFor(v, updated));
  });
}
