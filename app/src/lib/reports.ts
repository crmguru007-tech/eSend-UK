import { prisma } from "./db";
import type { Audience, Role } from "@prisma/client";
import { isFuture, startOfDay } from "date-fns";

import { getSettings } from "./settings";
import { chooseSensitivity, defaultSensitivity } from "./sensitivity";

export async function createReport(params: {
  pupilId: string;
  tenantId: string;
  authorId: string;
  authorRole: Role;
  frequency: string;
  periodStart: Date;
  periodEnd: Date;
  body: string;
  audience: Audience;
  reasonOverride?: string;
  sensitivity?: unknown;
}) {
  if (params.authorRole !== "SENCO" && params.authorRole !== "SOCIAL_WORKER") {
    throw Object.assign(new Error("FORBIDDEN"), { code: "FORBIDDEN" });
  }
  if (isFuture(params.periodEnd) || isFuture(params.periodStart)) {
    throw Object.assign(new Error("FUTURE_DATE"), { code: "FUTURE_DATE" });
  }
  // Q1: social workers' reports default to social care (S3); authors may narrow, never widen.
  const sensitivity = chooseSensitivity(params.sensitivity, defaultSensitivity(params.authorRole, "report"));
  // E6, E8: limits come from the school's settings (headteacher or LA manager).
  const settings = await getSettings(params.tenantId);
  const words = params.body.trim().split(/\s+/).filter(Boolean).length;
  if (words > settings.reportMaxWords) {
    throw Object.assign(new Error("TOO_LONG"), { code: "TOO_LONG" });
  }

  // RPT-09: cannot copy narrative across pupils — enforced by requiring explicit pupilId per create (no bulk API)

  if (params.frequency !== "ad_hoc") {
    const existing = await prisma.report.findFirst({
      where: {
        pupilId: params.pupilId,
        authorId: params.authorId,
        frequency: params.frequency,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
      },
    });
    if (existing) {
      throw Object.assign(new Error("USE_ADDENDUM"), { code: "USE_ADDENDUM", reportId: existing.id });
    }
  } else {
    const dayStart = startOfDay(new Date());
    const count = await prisma.report.count({
      where: {
        pupilId: params.pupilId,
        authorId: params.authorId,
        frequency: "ad_hoc",
        createdAt: { gte: dayStart },
      },
    });
    const free = params.authorRole === "SENCO" ? settings.adhocFreeSenco : settings.adhocFreeSocialWorker;
    const ceiling = params.authorRole === "SENCO" ? settings.adhocCeilingSenco : settings.adhocCeilingSocialWorker;
    if (count >= ceiling) {
      throw Object.assign(new Error("REPORT_CEILING"), { code: "REPORT_CEILING" });
    }
    if (count >= free && !params.reasonOverride) {
      throw Object.assign(new Error("REASON_REQUIRED"), { code: "REASON_REQUIRED" });
    }
  }

  const lateEntry = differenceDays(new Date(), params.periodEnd) > 14;

  return prisma.report.create({
    data: {
      pupilId: params.pupilId,
      tenantId: params.tenantId,
      authorId: params.authorId,
      authorRole: params.authorRole,
      frequency: params.frequency,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      body: params.body,
      audience: params.audience,
      wordCount: words,
      lateEntry,
      sensitivity,
    },
  });
}

export async function addAddendum(reportId: string, authorId: string, body: string) {
  return prisma.reportAddendum.create({
    data: { reportId, authorId, body },
  });
}

function differenceDays(a: Date, b: Date) {
  return Math.floor((a.getTime() - b.getTime()) / 86400000);
}
