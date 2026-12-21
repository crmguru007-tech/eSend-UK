import type { Role } from "@prisma/client";
import { prisma } from "./db";

export const PLAN_SECTIONS = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K"] as const;
/** Default for school admins: health, social care, personal budget and advice (C, D, J, K). */
export const SCHOOL_ADMIN_DEFAULT = ["C", "D", "J", "K"];

export function cleanSections(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.map((x) => String(x).trim().toUpperCase()))];
  return out.every((x) => (PLAN_SECTIONS as readonly string[]).includes(x)) ? out.sort() : null;
}

/**
 * 360 feedback (video 3): teaching assistants and class teachers see only the parts of the plan that concern
 * their work (the child's views, needs, outcomes and the education provision in A, B, E, F and I). Health and
 * social care needs and provision, the personal budget and the advice (C, D, G, H, J, K) are hidden unless the
 * headteacher changes it for that person. Without the whole plan, they also cannot open the original document.
 */
export const CLASSROOM_STAFF_DEFAULT = ["C", "D", "G", "H", "J", "K"];

/** A3: sections hidden from this person: their own setting, or their role's default if none was set. */
export async function restrictedSectionsFor(user: { id: string; role: Role }) {
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { restrictedSections: true } });
  const own = cleanSections(row?.restrictedSections);
  if (own) return own;
  if (user.role === "SCHOOL_ADMIN") return SCHOOL_ADMIN_DEFAULT;
  if (user.role === "TA" || user.role === "TEACHER") return CLASSROOM_STAFF_DEFAULT;
  return [];
}
