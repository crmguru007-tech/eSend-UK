import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { sencoEditNote, sencoRemoveNote, type NoteKind } from "@/lib/staff-notes-server";

const KINDS: NoteKind[] = ["delivery", "observation"];

/** 360 feedback (videos 3 and 4): the SENCo rewrites a note. { text, why?, approve? } */
export async function PATCH(req: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { kind, id } = await params;
  return withAuthz(async () => {
    if (!KINDS.includes(kind as NoteKind)) throw new AuthzError("INVALID_KIND", 400);
    const b = await req.json().catch(() => ({}));
    return NextResponse.json(await sencoEditNote(user, kind as NoteKind, id, { text: b.text, why: b.why, approve: b.approve === true }));
  });
}

/** The SENCo removes a note. { why } */
export async function DELETE(req: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { kind, id } = await params;
  return withAuthz(async () => {
    if (!KINDS.includes(kind as NoteKind)) throw new AuthzError("INVALID_KIND", 400);
    const b = await req.json().catch(() => ({}));
    return NextResponse.json(await sencoRemoveNote(user, kind as NoteKind, id, b.why));
  });
}
