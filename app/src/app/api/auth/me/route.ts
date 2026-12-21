import { NextResponse } from "next/server";
import { COOKIE, getSessionWithRenewal, sessionCookieOptions } from "@/lib/auth";
import { cookies } from "next/headers";
import { prisma } from "@/lib/db";

export async function GET() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  const session = await getSessionWithRenewal();
  if (!session || !token) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  // 360 feedback (video 7): the SLT lead for SEND sees the Escalations page whatever their role.
  const flags = await prisma.user.findUnique({ where: { id: session.user.id }, select: { sltSendLead: true } }).catch(() => null);
  const res = NextResponse.json({ user: { ...session.user, sltSendLead: flags?.sltSendLead === true } });
  if (session.renewExpiresAt) {
    res.cookies.set(sessionCookieOptions(token, session.renewExpiresAt));
  }
  return res;
}
