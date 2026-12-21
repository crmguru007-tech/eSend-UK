import type { Role } from "@prisma/client";
import { canApprove, canManagePupils, isParentPool } from "./rbac";

/** Roles that record INSET days, trips and closures (C4). */
/** U5, U6, U11: council, health and care staff (designated officers and acting for a colleague). */
export const AREA_ROLES: string[] = ["LA_USER", "LA_ADMIN", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"];
export const CALENDAR_ROLES: string[] = ["SCHOOL_ADMIN", "SENCO", "HEADTEACHER", "LA_ADMIN"];

/** Roles that see the annual review tracker (O1). */
export const REVIEW_TRACKER_ROLES: string[] = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN", "LA_USER", "LA_ADMIN"];

/**
 * Roles that see the school's escalations (F3). 360 feedback (video 7): the SLT lead for SEND also does,
 * whatever their role (passed as a flag, since it is a designation and not a role).
 */
export const OVERSIGHT_ROLES: string[] = ["HEADTEACHER", "SENCO"];

export type NavItem = {
  href: string;
  label: string;
  match: (pathname: string) => boolean;
};

/** Production nav matrix — only show what the role is allowed to operate. */
export function navForRole(role: Role | string | undefined | null, flags: { sltSendLead?: boolean } = {}): NavItem[] {
  if (!role) return [];
  if (isParentPool(role as Role)) {
    return [
      {
        href: "/app/parent",
        label: "Family",
        match: (p) => p.startsWith("/app/parent"),
      },
      { href: "/app/privacy", label: "Your data", match: (p) => p.startsWith("/app/privacy") },
      { href: "/app/alerts", label: "Alerts", match: (p) => p.startsWith("/app/alerts") },
    ];
  }
  if (role === "SYSTEM_ADMIN") {
    return [
      {
        href: "/app",
        label: "System",
        match: (p) => p === "/app",
      },
      { href: "/app/enquiries", label: "Website enquiries", match: (p) => p.startsWith("/app/enquiries") },
      { href: "/app/alerts", label: "Alerts", match: (p) => p.startsWith("/app/alerts") },
    ];
  }

  const items: NavItem[] = [];

  if (
    ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN", "TA", "TEACHER", "LA_USER", "LA_ADMIN", "DPO", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(
      role
    )
  ) {
    items.push({
      href: "/app",
      label: "Pupils",
      match: (p) => p === "/app" || p.startsWith("/app/pupils"),
    });
  }

  if (["SENCO", "TA", "TEACHER", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(role)) {
    items.push({
      href: "/app/my-day",
      label: "My Day",
      match: (p) => p.startsWith("/app/my-day"),
    });
  }

  if (canApprove(role as Role)) {
    items.push({
      href: "/app/approvals",
      label: "Approvals",
      match: (p) => p.startsWith("/app/approvals"),
    });
  }

  if (canManagePupils(role as Role)) {
    items.push({
      href: "/app/staff",
      label: "Staff",
      match: (p) => p.startsWith("/app/staff"),
    });
  }

  if (REVIEW_TRACKER_ROLES.includes(role)) {
    items.push({ href: "/app/reviews", label: "Reviews", match: (p) => p.startsWith("/app/reviews") });
  }

  if (OVERSIGHT_ROLES.includes(role) || flags.sltSendLead) {
    items.push({
      href: "/app/oversight",
      label: "Escalations",
      match: (p) => p.startsWith("/app/oversight"),
    });
  }

  if (CALENDAR_ROLES.includes(role)) {
    items.push({
      href: "/app/calendar",
      label: "Calendar",
      match: (p) => p.startsWith("/app/calendar"),
    });
  }

  if (["SENCO", "SCHOOL_ADMIN", "SYSTEM_ADMIN", "DPO"].includes(role)) {
    items.push({
      href: "/docs/pilot",
      label: "Pilot gates",
      match: (p) => p.startsWith("/docs"),
    });
  }

  if (role === "HEADTEACHER" || role === "SENCO" || role === "SCHOOL_ADMIN") {
    items.push({ href: "/app/setup", label: "Set-up", match: (p) => p.startsWith("/app/setup") });
  }
  if (role === "HEADTEACHER" || role === "LA_ADMIN") {
    items.push({ href: "/app/settings", label: "Settings", match: (p) => p.startsWith("/app/settings") && !p.startsWith("/app/settings/access-review") });
    items.push({ href: "/app/settings/access-review", label: "Access review", match: (p) => p.startsWith("/app/settings/access-review") });
  }
  if (role === "DPO" || role === "HEADTEACHER") {
    items.push({ href: "/app/dpo", label: "Data protection", match: (p) => p.startsWith("/app/dpo") });
  }
  if (AREA_ROLES.includes(role)) {
    items.push({ href: "/app/area", label: "Area and cover", match: (p) => p.startsWith("/app/area") });
  }
  if (["DPO", "HEADTEACHER", "LA_ADMIN", "SENCO"].includes(role)) {
    items.push({ href: "/app/compliance", label: "Timescales", match: (p) => p.startsWith("/app/compliance") });
  }

  items.push({
    href: "/app/alerts",
    label: "Alerts",
    match: (p) => p.startsWith("/app/alerts"),
  });
  items.push({ href: "/app/help", label: "Help", match: (p) => p.startsWith("/app/help") });

  return items;
}

export function homeForRole(role: Role | string): string {
  if (isParentPool(role as Role)) return "/app/parent";
  if (["TA", "TEACHER", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(role)) return "/app/my-day";
  return "/app";
}

export function canAccessPath(role: Role | string, pathname: string): boolean {
  if (pathname.startsWith("/docs/pilot")) {
    return ["SENCO", "SCHOOL_ADMIN", "SYSTEM_ADMIN", "DPO"].includes(role);
  }
  if (pathname.startsWith("/app/enquiries")) {
    return role === "SYSTEM_ADMIN";
  }
  if (pathname.startsWith("/app/parent")) {
    return isParentPool(role as Role);
  }
  if (pathname.startsWith("/app/my-day")) {
    return ["SENCO", "TA", "TEACHER", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(role);
  }
  if (pathname.startsWith("/app/settings")) {
    return role === "HEADTEACHER" || role === "LA_ADMIN";
  }
  if (pathname.startsWith("/app/setup")) {
    return ["HEADTEACHER", "SENCO", "SCHOOL_ADMIN"].includes(role);
  }
  if (pathname.startsWith("/app/dpo")) {
    return role === "DPO" || role === "HEADTEACHER";
  }
  if (pathname.startsWith("/app/staff")) {
    return canManagePupils(role as Role);
  }
  if (pathname.startsWith("/app/reviews")) {
    return REVIEW_TRACKER_ROLES.includes(role);
  }
  if (pathname.startsWith("/app/oversight")) {
    return OVERSIGHT_ROLES.includes(role);
  }
  if (pathname.startsWith("/app/area")) {
    return AREA_ROLES.includes(role);
  }
  if (pathname.startsWith("/app/calendar")) {
    return CALENDAR_ROLES.includes(role);
  }
  if (pathname.startsWith("/app/approvals")) {
    return canApprove(role as Role);
  }
  if (pathname.startsWith("/app/pupils/new") || pathname.startsWith("/app/pupils/import")) {
    return canManagePupils(role as Role);
  }
  if (pathname.startsWith("/app/pupils")) {
    // Q12: support staff reach a record only through an approved, time-limited grant; the page checks it.
    if (role === "SYSTEM_ADMIN") return true;
    if (isParentPool(role as Role)) return true;
    return [
      "SENCO",
      "HEADTEACHER",
      "SCHOOL_ADMIN",
      "TA",
      "TEACHER",
      "LA_USER",
      "LA_ADMIN",
      "DPO",
      "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER",
    ].includes(role);
  }
  if (pathname === "/app" || pathname === "/app/") {
    if (isParentPool(role as Role)) return false;
    return true;
  }
  return pathname.startsWith("/app");
}
