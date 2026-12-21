/**
 * N1: every screen, export and print showing plan content says which version it is and that it is the
 * official EHC plan; sections B, F and I are marked legally binding (Children and Families Act 2014,
 * s42: the LA must secure the special educational provision in the plan, F; B and I are the needs and
 * placement that provision rests on). Pure, so screens and exports share the words.
 */
export const BINDING_SECTIONS = ["B", "F", "I"] as const;
export const isBinding = (section: string | null | undefined) => Boolean(section && (BINDING_SECTIONS as readonly string[]).includes(section.trim().toUpperCase().charAt(0)));
export const BINDING_LABEL = "Legally binding";

export function officialPlanLine(v: { versionNumber: number; issueDate?: Date | string | null; localAuthority?: string | null; status?: string | null }) {
  const date = v.issueDate ? new Date(v.issueDate).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "date not recorded";
  const who = v.localAuthority || "the local authority";
  const state = v.status === "CURRENT" || !v.status ? "This is the official EHC plan" : v.status === "AWAITING_ACTIVATION" ? "This plan is waiting to be checked and activated" : "This plan has been replaced by a later version";
  return `${state}: version ${v.versionNumber}, issued ${date} by ${who}.`;
}

export const EXTRACTED_NOTE = "The wording shown was extracted from the plan document. The issued plan is the legal version.";
