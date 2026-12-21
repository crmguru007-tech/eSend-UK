import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, requirePupilAccess, requireRecentAuth, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { collectBundle, renderBundle } from "@/lib/tribunal-bundle";

/**
 * W10: the SEND Tribunal bundle. The local authority prepares it (Practice Direction, para 20), so only LA staff
 * for the child's area can build it. POST with preview: true returns the index, page counts and what was left
 * out; without it, the PDF itself (needs a recent sign-in, like any export).
 */
const LA_ROLES = ["LA_USER", "LA_ADMIN"];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    if (!LA_ROLES.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, id, "full");
    const b = await req.json().catch(() => ({}));
    const preview = b.preview === true;
    if (!preview) requireRecentAuth(user);
    const appealNumber = cleanText(b.appealNumber, 40) || (preview ? "APPEAL NUMBER" : "");
    const hearingDate = typeof b.hearingDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.hearingDate) ? b.hearingDate : preview ? "HEARING DATE" : "";
    if (!appealNumber) throw new AuthzError("APPEAL_NUMBER_REQUIRED", 400);
    if (!hearingDate) throw new AuthzError("HEARING_DATE_REQUIRED", 400);
    const extended = b.extended === true;
    const redact = Array.isArray(b.redact) ? b.redact.filter((x: unknown): x is string => typeof x === "string").map((x: string) => x.slice(0, 100)).slice(0, 50) : [];
    const exclude = new Set(Array.isArray(b.exclude) ? b.exclude.filter((x: unknown) => typeof x === "string") : []);

    const { docs, excluded } = await collectBundle(pupil.id, { extended });
    const chosen = docs.filter((d) => !exclude.has(d.key));
    const out = await renderBundle({ childName: pupil.legalName, appealNumber, hearingDate, extended, redact, docs: chosen, excluded });
    const meta = {
      filename: out.filename,
      totalPages: out.totalPages,
      pdfa: out.pdfa,
      parts: out.parts,
      documents: out.docs.map((d) => ({ key: d.key, part: d.part, title: d.title, author: d.author, docType: d.docType, date: d.date, firstPage: d.firstPage, pages: d.pages, uploaded: d.source.kind === "file" })),
      leftOutByYou: docs.filter((d) => exclude.has(d.key)).map((d) => ({ key: d.key, title: d.title })),
      excluded: out.excluded,
      checks: [
        "Uploaded files are included as they are: check them for other people's information before filing; redaction only covers pages eSEND writes.",
        "Add the appeal papers, case statements and the final working document (Part Seven) that eSEND does not hold.",
      ],
    };
    if (preview) return NextResponse.json(meta);
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: "TRIBUNAL_BUNDLE_BUILT",
      entityType: "Pupil",
      entityId: pupil.id,
      after: { appealNumber, hearingDate, extended, totalPages: out.totalPages, documents: out.docs.map((d) => d.key), redactedNames: redact.length, excluded: out.excluded.map((e) => e.key) },
    });
    return new NextResponse(Buffer.from(out.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${out.filename.replace(/"/g, "")}"`,
        "Cache-Control": "no-store",
      },
    });
  });
}
