/**
 * W2: the link to the school's management information system (SIMS, Arbor, Bromcom and others).
 *
 * eSEND reads two things, matched by UPN: the roll (to keep year groups right and spot leavers and SEN-register
 * pupils not yet on eSEND) and attendance (so the school stops typing it into reviews, O5, and the T4 summary).
 * Nothing is written back to the MIS, no pupil is created automatically, and names or dates of birth that differ
 * are reported to the school rather than overwritten (the legal record is the school's to correct).
 *
 * Where real credentials plug in:
 *   Per school (Settings, headteacher): OrgSetting "mis.provider" = "http" or "mock", and "mis.ref" = the school's
 *   reference at the provider (for an aggregator such as Wonde or Groupcall, its school id).
 *   Deployment-wide (environment):
 *     MIS_HTTP_BASE_URL  https address of the integration that speaks eSEND's contract below (an aggregator
 *                        adaptor or the council's own integration service).
 *     MIS_HTTP_TOKEN     bearer token for it.
 *     MIS_MOCK_FILE      test data only: a JSON file { "<ref>": { "pupils": [...], "attendance": [...] } }.
 *   eSEND's contract (JSON):
 *     GET {base}/schools/{ref}/pupils                         -> { pupils: MisPupil[] }
 *     GET {base}/schools/{ref}/attendance?from=YYYY-MM-DD&to=  -> { attendance: MisAttendance[] }
 */
import { readFile } from "fs/promises";
import type { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { writeAudit } from "./audit";

export type MisPupil = {
  upn: string;
  legalName?: string;
  dateOfBirth?: string;
  yearGroup?: string;
  /** DfE SEN provision code: N none, K SEN support, E EHC plan. */
  senStatus?: string;
  leftOn?: string | null;
};
export type MisAttendance = { upn: string; possibleSessions: number; presentSessions: number; unauthorisedSessions?: number };

export interface MisAdapter {
  name: string;
  pupils(ref: string): Promise<MisPupil[]>;
  attendance(ref: string, from: string, to: string): Promise<MisAttendance[]>;
}

export const MIS_PROVIDER_SETTING = "mis.provider";
export const MIS_REF_SETTING = "mis.ref";
export const MIS_PROVIDERS = ["http", "mock"] as const;

function loopbackOrHttps(u: string) {
  return u.startsWith("https://") || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(u);
}

const httpAdapter: MisAdapter = {
  name: "http",
  async pupils(ref) {
    return (await get(`/schools/${encodeURIComponent(ref)}/pupils`)).pupils ?? [];
  },
  async attendance(ref, from, to) {
    return (await get(`/schools/${encodeURIComponent(ref)}/attendance?from=${from}&to=${to}`)).attendance ?? [];
  },
};

async function get(path: string) {
  const base = (process.env.MIS_HTTP_BASE_URL || "").replace(/\/+$/, "");
  if (!base || !loopbackOrHttps(base)) throw new Error("MIS_NOT_CONFIGURED");
  const res = await fetch(base + path, { headers: { Authorization: `Bearer ${process.env.MIS_HTTP_TOKEN || ""}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(`MIS_HTTP_${res.status}`);
  return (await res.json()) as { pupils?: MisPupil[]; attendance?: MisAttendance[] };
}

const mockAdapter: MisAdapter = {
  name: "mock",
  async pupils(ref) {
    return (await mockData(ref)).pupils ?? [];
  },
  async attendance(ref) {
    return (await mockData(ref)).attendance ?? [];
  },
};

async function mockData(ref: string): Promise<{ pupils?: MisPupil[]; attendance?: MisAttendance[] }> {
  if (process.env.NODE_ENV === "production" && process.env.MIS_ALLOW_MOCK !== "1") throw new Error("MIS_MOCK_DISABLED");
  const file = process.env.MIS_MOCK_FILE;
  if (!file) throw new Error("MIS_NOT_CONFIGURED");
  const all = JSON.parse(await readFile(file, "utf8"));
  return all[ref] ?? {};
}

export function misAdapter(name: string | null | undefined): MisAdapter | null {
  return name === "http" ? httpAdapter : name === "mock" ? mockAdapter : null;
}

export async function misConfig(schoolId: string) {
  const rows = await prisma.orgSetting.findMany({ where: { organisationId: schoolId, key: { in: [MIS_PROVIDER_SETTING, MIS_REF_SETTING] } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.value || null;
  return { provider: get(MIS_PROVIDER_SETTING), ref: get(MIS_REF_SETTING) };
}

/** 1 September of the academic year containing `now` (England). */
export function academicYearStart(now = new Date()) {
  const y = now.getUTCMonth() >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return new Date(Date.UTC(y, 8, 1));
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const normUpn = (u: unknown) => (typeof u === "string" ? u.trim().toUpperCase() : "");
const normName = (n: unknown) => (typeof n === "string" ? n.trim().toLowerCase().replace(/\s+/g, " ") : "");

export type MisSyncResult = {
  runId: string;
  status: "OK" | "FAILED";
  error?: string;
  summary?: {
    misPupils: number;
    matched: number;
    yearGroupsUpdated: number;
    attendanceUpdated: number;
    eSendWithoutUpn: number;
    leftOrNotOnRoll: number;
    differences: number;
    senRegisterNotOnESend: number;
    period: string;
  };
  /** Shown to the school once; not stored with the run. */
  detail?: {
    leftOrNotOnRoll: { pupilId: string; name: string }[];
    differences: { pupilId: string; field: "name" | "dateOfBirth" | "senStatus"; esend: string; mis: string }[];
    senRegisterNotOnESend: { upn: string; name: string; senStatus: string }[];
    eSendWithoutUpn: { pupilId: string; name: string }[];
  };
};

/** Reads the MIS for one school and applies year groups and attendance. Safe to run again: it only overwrites MIS-sourced values. */
export async function syncSchool(schoolId: string, actor: { id: string | null; role?: string | null }, now = new Date()): Promise<MisSyncResult> {
  const cfg = await misConfig(schoolId);
  const adapter = misAdapter(cfg.provider);
  const run = await prisma.misSyncRun.create({
    data: { tenantId: schoolId, provider: cfg.provider || "none", startedById: actor.id ?? undefined, startedAt: now, status: "RUNNING" },
  });
  const fail = async (error: string): Promise<MisSyncResult> => {
    await prisma.misSyncRun.update({ where: { id: run.id }, data: { status: "FAILED", error, finishedAt: new Date() } });
    await writeAudit({ tenantId: schoolId, actorId: actor.id, actorRole: (actor.role as never) ?? null, action: "MIS_SYNC_FAILED", entityType: "MisSyncRun", entityId: run.id, after: { error } });
    return { runId: run.id, status: "FAILED", error };
  };
  if (!adapter || !cfg.ref) return fail("MIS_NOT_CONFIGURED");

  const from = academicYearStart(now);
  let misPupils: MisPupil[];
  let attendance: MisAttendance[];
  try {
    [misPupils, attendance] = await Promise.all([adapter.pupils(cfg.ref), adapter.attendance(cfg.ref, iso(from), iso(now))]);
  } catch (e) {
    return fail((e as Error).message.slice(0, 100) || "MIS_ERROR");
  }

  const byUpn = new Map<string, MisPupil>();
  for (const p of misPupils) if (normUpn(p.upn)) byUpn.set(normUpn(p.upn), p);
  const attByUpn = new Map<string, MisAttendance>();
  for (const a of attendance) if (normUpn(a.upn)) attByUpn.set(normUpn(a.upn), a);

  const pupils = await prisma.pupil.findMany({ where: { tenantId: schoolId } });
  const live = pupils.filter((p) => p.status !== "LEFT" && !p.leftAt);
  const period = `${fmt(from)} to ${fmt(now)}`;
  const detail: NonNullable<MisSyncResult["detail"]> = { leftOrNotOnRoll: [], differences: [], senRegisterNotOnESend: [], eSendWithoutUpn: [] };
  let matched = 0;
  let yearGroupsUpdated = 0;
  let attendanceUpdated = 0;
  const seen = new Set<string>();

  for (const p of live) {
    const upn = normUpn(p.upn);
    if (!upn) {
      detail.eSendWithoutUpn.push({ pupilId: p.id, name: p.legalName });
      continue;
    }
    const m = byUpn.get(upn);
    seen.add(upn);
    if (!m || m.leftOn) {
      detail.leftOrNotOnRoll.push({ pupilId: p.id, name: p.legalName });
      continue;
    }
    matched++;
    if (m.legalName && normName(m.legalName) !== normName(p.legalName)) {
      detail.differences.push({ pupilId: p.id, field: "name", esend: p.legalName, mis: m.legalName });
    }
    if (m.dateOfBirth && m.dateOfBirth.slice(0, 10) !== iso(p.dateOfBirth)) {
      detail.differences.push({ pupilId: p.id, field: "dateOfBirth", esend: iso(p.dateOfBirth), mis: m.dateOfBirth.slice(0, 10) });
    }
    const misSen = m.senStatus === "E" ? "EHCP" : m.senStatus === "K" ? "SEN_SUPPORT" : m.senStatus === "N" ? "NONE" : null;
    if (misSen && p.senStatus && misSen !== p.senStatus) {
      // The census return comes from the MIS, so a mismatch here is worth fixing at source before census day.
      detail.differences.push({ pupilId: p.id, field: "senStatus", esend: p.senStatus, mis: misSen });
    }
    if (m.yearGroup && m.yearGroup !== p.yearGroup) {
      await prisma.pupil.update({ where: { id: p.id }, data: { yearGroup: m.yearGroup } });
      yearGroupsUpdated++;
    }
    const a = attByUpn.get(upn);
    if (a && a.possibleSessions > 0 && a.presentSessions >= 0 && a.presentSessions <= a.possibleSessions) {
      const percent = Math.round((a.presentSessions / a.possibleSessions) * 1000) / 10;
      const data = {
        attendancePercent: percent,
        attendancePeriod: period,
        attendanceSource: "MIS",
        attendanceSyncedAt: now,
        unauthorisedAbsences: Number.isInteger(a.unauthorisedSessions) ? (a.unauthorisedSessions as number) : null,
        updatedById: actor.id ?? "mis-link",
      };
      await prisma.attainmentSummary.upsert({
        where: { pupilId: p.id },
        create: { ...data, pupilId: p.id, tenantId: schoolId },
        update: data,
      });
      attendanceUpdated++;
    }
  }
  for (const [upn, m] of byUpn) {
    if (seen.has(upn) || m.leftOn) continue;
    if (m.senStatus === "K" || m.senStatus === "E") detail.senRegisterNotOnESend.push({ upn, name: m.legalName || "", senStatus: m.senStatus });
  }

  const summary = {
    misPupils: byUpn.size,
    matched,
    yearGroupsUpdated,
    attendanceUpdated,
    eSendWithoutUpn: detail.eSendWithoutUpn.length,
    leftOrNotOnRoll: detail.leftOrNotOnRoll.length,
    differences: detail.differences.length,
    senRegisterNotOnESend: detail.senRegisterNotOnESend.length,
    period,
  };
  await prisma.misSyncRun.update({
    where: { id: run.id },
    data: { status: "OK", finishedAt: new Date(), summaryJson: summary as unknown as Prisma.InputJsonValue },
  });
  await writeAudit({ tenantId: schoolId, actorId: actor.id, actorRole: (actor.role as never) ?? null, action: "MIS_SYNC", entityType: "MisSyncRun", entityId: run.id, after: summary });
  return { runId: run.id, status: "OK", summary, detail };
}

/** Nightly: every school with a configured MIS link. */
export async function syncAllSchools(now = new Date()) {
  const rows = await prisma.orgSetting.findMany({ where: { key: MIS_PROVIDER_SETTING } });
  let ok = 0;
  let failed = 0;
  for (const r of rows) {
    if (!misAdapter(r.value)) continue;
    const out = await syncSchool(r.organisationId, { id: null, role: null }, now);
    if (out.status === "OK") ok++;
    else failed++;
  }
  return { ok, failed };
}
