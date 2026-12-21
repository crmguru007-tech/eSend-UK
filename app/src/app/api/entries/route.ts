import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { AuthzError, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { editObservation, ENTRY_KINDS, entryHistory, withdrawEntry, type EntryKind } from "@/lib/entries";

function kindOf(v: unknown): EntryKind {
  if (!ENTRY_KINDS.includes(v as EntryKind)) throw new AuthzError("INVALID_KIND", 400);
  return v as EntryKind;
}

/** Version history of a delivery record or observation (staff only). ?kind=&id= */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const q = new URL(req.url).searchParams;
    const history = await entryHistory(user, kindOf(q.get("kind")), q.get("id") || "");
    return NextResponse.json({ history });
  });
}

/** { kind, id, action: "withdraw", reason } (E4) or { kind: "observation", id, action: "edit", body, why? } (D4). */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    const kind = kindOf(b.kind);
    const id = typeof b.id === "string" ? b.id : "";
    if (b.action === "withdraw") {
      const reason = cleanText(b.reason, 500);
      if (!reason) throw new AuthzError("REASON_REQUIRED", 400);
      await withdrawEntry(user, kind, id, reason, b.enteredInError === true);
      return NextResponse.json({ ok: true });
    }
    if (b.action === "edit") {
      if (kind !== "observation") throw new AuthzError("EDIT_NOT_SUPPORTED", 400);
      const body = cleanText(b.body);
      if (!body) throw new AuthzError("BODY_REQUIRED", 400);
      const observation = await editObservation(user, id, body, cleanText(b.why, 500) ?? undefined);
      return NextResponse.json({ observation });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  });
}
