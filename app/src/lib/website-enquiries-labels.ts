/** eSEND 360 website: labels for the enquiry form, safe to import in the browser. */

export const ORG_TYPES = {
  SCHOOL: "School or academy",
  TRUST: "Multi-academy trust",
  LA: "Local authority (council)",
  HEALTH: "Health or social care service",
  PARENT: "Parent or carer",
  OTHER: "Other",
} as const;

export const INTERESTS = {
  DEMO: "Book a demo",
  PILOT: "Join the pilot",
  PRICING: "Pricing and procurement",
  PARTNERSHIP: "Partnership",
  GENERAL: "General question",
  SIGNUP: "Set up a school",
  CAREERS: "Careers",
} as const;

export const STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "CLOSED", "SPAM"] as const;
export type EnquiryStatus = (typeof STATUSES)[number];
