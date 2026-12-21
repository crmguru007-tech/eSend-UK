/**
 * S4: bank holidays in England and Wales (Banking and Financial Dealings Act 1971, with substitute days),
 * as published on GOV.UK. One-off days added by royal proclamation are added by the LA admin on the calendar.
 * Extend this list each year (the runbook says when).
 */
export const ENGLAND_WALES_BANK_HOLIDAYS = [
  "2025-01-01", "2025-04-18", "2025-04-21", "2025-05-05", "2025-05-26", "2025-08-25", "2025-12-25", "2025-12-26",
  "2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31", "2026-12-25", "2026-12-28",
  "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28",
  "2028-01-03", "2028-04-14", "2028-04-17", "2028-05-01", "2028-05-29", "2028-08-28", "2028-12-25", "2028-12-26",
] as const;

const SET = new Set<string>(ENGLAND_WALES_BANK_HOLIDAYS);
export const ymd = (d: Date) => d.toISOString().slice(0, 10);
export const isBankHoliday = (d: Date) => SET.has(ymd(d));
/** The last year the built-in list covers: after it, working-day sums fall back to weekdays only. */
export const BANK_HOLIDAYS_KNOWN_TO = 2028;
