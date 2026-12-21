import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { isStatus, withoutIpHash } from "@/lib/website-enquiries";

/** eSEND 360 website: platform administrators list the enquiries sent from the public form. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role !== "SYSTEM_ADMIN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  const status = new URL(req.url).searchParams.get("status");
  const where = isStatus(status) ? { status } : {};
  const [enquiries, counts] = await Promise.all([
    prisma.websiteEnquiry.findMany({ where, orderBy: { createdAt: "desc" }, take: 500 }).then((rows) => rows.map(withoutIpHash)),
    prisma.websiteEnquiry.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  return NextResponse.json({ enquiries, counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])) });
}
