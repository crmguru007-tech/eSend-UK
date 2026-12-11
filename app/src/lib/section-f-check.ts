/**
 * N2: a rule-based check of Section F (special educational provision). The SEND Code of Practice 2015,
 * paragraph 9.69, says provision must be detailed and specific and should normally be quantified, for
 * example in terms of the type, hours and frequency of support and level of expertise. This flags items
 * that look vague or incomplete. Advisory only: it never blocks activation and never changes the wording.
 */
export const VAGUE_PHRASES = [
  "access to",
  "regular",
  "regularly",
  "as needed",
  "as required",
  "where appropriate",
  "where possible",
  "opportunities for",
  "opportunity to",
  "may benefit",
  "should have",
  "could",
  "up to",
  "support as",
  "if necessary",
  "periodically",
  "ongoing",
] as const;

const WHO = /\b(teacher|teaching assistant|\bta\b|senco|therapist|salt|speech and language|occupational|\bot\b|physio|psycholog|\bep\b|specialist|practitioner|nurse|adult|staff|keyworker|key worker|mentor|lsa|hlta|qtvi|qtod|counsell)/i;
const FREQ = /\b(daily|weekly|fortnightly|monthly|termly|per week|a week|each week|per day|a day|each day|per term|times|x\s?\d|\d+\s?x|every|once|twice|session)/i;
const DURATION = /\b(\d+\s?(min|mins|minute|minutes|hour|hours|hrs|hr)\b|half an hour|an hour|full[- ]time|\d+\s?hours?)/i;

export type FCheck = { itemRef: string; wording: string; missing: ("who" | "howOften" | "howLong")[]; vague: string[]; ok: boolean };

export function checkItem(itemRef: string, wording: string, frequencyText?: string | null, providedByText?: string | null): FCheck {
  const text = `${wording} ${frequencyText ?? ""} ${providedByText ?? ""}`;
  const lower = ` ${wording.toLowerCase()} `;
  const missing: FCheck["missing"] = [];
  if (!WHO.test(text)) missing.push("who");
  if (!FREQ.test(text)) missing.push("howOften");
  if (!DURATION.test(text)) missing.push("howLong");
  const vague = VAGUE_PHRASES.filter((p) => new RegExp(`\\b${p.replace(/ /g, "\\s+")}\\b`, "i").test(lower));
  return { itemRef, wording, missing, vague: [...vague], ok: !missing.length && !vague.length };
}

export function checkSectionF(items: { itemRef: string; section?: string | null; wording?: string; wordingAsIssued?: string; frequencyText?: string | null; providedByText?: string | null; isSchoolOnly?: boolean }[]) {
  return items
    .filter((i) => !i.isSchoolOnly && (i.section ?? "F").toUpperCase().startsWith("F"))
    .map((i) => checkItem(i.itemRef, i.wordingAsIssued ?? i.wording ?? "", i.frequencyText, i.providedByText));
}

export const MISSING_LABELS = { who: "who delivers it", howOften: "how often", howLong: "how long each time" } as const;
