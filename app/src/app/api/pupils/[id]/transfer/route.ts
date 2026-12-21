import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, requirePupilAccess, withAuthz, reauthRedirect } from "@/lib/authz";
import { pupilBundle } from "@/lib/export-bundle";
import { writeAudit } from "@/lib/audit";
import { viewerFor } from "@/lib/sensitivity-server";
import { cleanText } from "@/lib/input";

/** K10: the home school's SENCo or headteacher downloads the full record to send to the next setting. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const again = reauthRedirect(user, req);
  if (again) return again;
  const { id } = await params;
  return withAuthz(async () => {
    if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, id, "home");
    // R2: safeguarding records stay out unless the safeguarding lead includes them with a reason (?includeSafeguarding=1&reason=).
    const q = new URL(req.url).searchParams;
    let includeRestricted: { byUserId: string; reason: string } | undefined;
    if (q.get("includeSafeguarding") === "1") {
      if (!(await viewerFor(user)).isDsl) throw new AuthzError("DSL_ONLY", 403);
      const reason = cleanText(q.get("reason"), 500);
      if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
      includeRestricted = { byUserId: user.id, reason };
    }
    const { zip, manifest } = await pupilBundle(pupil.id, { includeRestricted });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "RECORD_TRANSFER_EXPORTED", entityType: "Pupil", entityId: pupil.id, after: { format: manifest.format, files: Object.keys(manifest.files).length, safeguardingIncluded: Boolean(includeRestricted), reason: includeRestricted?.reason } });
    return new NextResponse(new Uint8Array(zip), {
      headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="pupil-record-transfer.zip"', "Cache-Control": "private, no-store" },
    });
  });
}
