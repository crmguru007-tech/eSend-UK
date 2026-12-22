import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { queueEmail } from "@/lib/mail";
import { PER_SENDER_PER_HOUR, SITE_PER_DAY, hashIp, originAllowed, parseEnquiry } from "@/lib/website-enquiries";

/**
 * eSEND 360 website: the public enquiry form posts here. No sign-in. The site may live on another domain,
 * so origins listed in WEBSITE_ORIGINS get CORS headers; a same-origin post needs none.
 * JSON posts get JSON back. A plain HTML form post (no JavaScript) is redirected back to the site's
 * thanks page, or to the form with an error flag.
 */

function cors(origin: string | null): Record<string, string> {
  if (!originAllowed(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin!,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export async function OPTIONS(req: Request) {
  const origin = req.headers.get("origin");
  if (!originAllowed(origin)) return new NextResponse(null, { status: 403 });
  return new NextResponse(null, { status: 204, headers: cors(origin) });
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const sameOrigin = origin !== null && origin === new URL(req.url).origin;
  // A browser always sends Origin on a cross-site POST, so a foreign site can't post here unless listed.
  if (origin && !sameOrigin && !originAllowed(origin)) {
    return NextResponse.json({ error: "ORIGIN_NOT_ALLOWED" }, { status: 403 });
  }
  const headers = cors(origin);
  const contentType = req.headers.get("content-type") ?? "";
  const isForm = contentType.includes("application/x-www-form-urlencoded") || contentType.includes("multipart/form-data");

  let body: Record<string, unknown> = {};
  try {
    if (isForm) body = Object.fromEntries((await req.formData()).entries());
    else body = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400, headers });
  }
  if (typeof body !== "object" || Array.isArray(body)) body = {};

  const back = (ok: boolean) => {
    const site = originAllowed(origin) ? origin! : null;
    const target = site ? (ok ? `${site}/thanks.html` : `${site}/#contact-error`) : ok ? "/" : "/";
    return NextResponse.redirect(target, { status: 303, headers });
  };

  const parsed = parseEnquiry(body);
  if (!parsed.ok && parsed.bot) return isForm ? back(true) : NextResponse.json({ ok: true }, { headers });
  if (!parsed.ok) return isForm ? back(false) : NextResponse.json({ error: "INVALID", fields: parsed.errors }, { status: 422, headers });

  const ipHash = hashIp(req.headers.get("x-forwarded-for"));
  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [mine, all] = await Promise.all([
    ipHash ? prisma.websiteEnquiry.count({ where: { ipHash, createdAt: { gte: hourAgo } } }) : Promise.resolve(0),
    prisma.websiteEnquiry.count({ where: { createdAt: { gte: dayAgo } } }),
  ]);
  if (mine >= PER_SENDER_PER_HOUR || all >= SITE_PER_DAY) {
    return isForm ? back(false) : NextResponse.json({ error: "TOO_MANY" }, { status: 429, headers: { ...headers, "Retry-After": "3600" } });
  }

  const enquiry = await prisma.websiteEnquiry.create({ data: { ...parsed.value, ipHash } });
  await writeAudit({ action: "WEBSITE_ENQUIRY_RECEIVED", entityType: "WebsiteEnquiry", entityId: enquiry.id, after: { orgType: enquiry.orgType, interest: enquiry.interest } });

  // Tell the platform team. Alerts and emails say only that there is something new, with a link.
  const admins = await prisma.user.findMany({ where: { role: "SYSTEM_ADMIN", accessRevokedAt: null }, select: { id: true } }).catch(() => []);
  await notify(admins.map((a) => a.id), "request", "New enquiry from the eSEND 360 website", "/app/enquiries").catch(() => 0);
  const inbox = process.env.ENQUIRY_NOTIFY_EMAIL?.trim();
  if (inbox) await queueEmail({ toEmail: inbox, template: "websiteEnquiry", link: "/app/enquiries", urgent: true }).catch(() => null);

  return isForm ? back(true) : NextResponse.json({ ok: true, reference: enquiry.id.slice(-8).toUpperCase() }, { status: 201, headers });
}
