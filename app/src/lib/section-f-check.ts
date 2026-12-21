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
  // 360 feedback (video 2): wording that different readers interpret differently and that often ends in
  // disputes or tribunal (who decides, how much, and whether it happened cannot be checked).
  "as appropriate",
  "when needed",
  "if needed",
  "support with",
  "would benefit",
  "encouraged to",
  "consider",
  "flexible",
  "input from",
  "advice from",
  "at times",
  "subject to",
  "dependent on",
  "in line with",
] as const;

/**
 * 360 feedback (video 2): why each kind of gap matters, in plain words, so the SENCo and the social care
 * provider can ask the council to make the plan clear before it causes a dispute.
 */
export const RISK_TEXT = {
  who: "No one is named to provide it, so each organisation may assume another will.",
  howOften: "It does not say how often, so whether it was delivered cannot be checked.",
  howLong: "It does not say for how long each time, so the amount can be read differently.",
  vague: "It uses words that can be read in different ways, which is a common cause of disputes and tribunal appeals.",
} as const;

const WHO = /\b(teacher|teaching assistant|\bta\b|senco|therapist|salt|speech and language|occupational|\bot\b|physio|psycholog|\bep\b|specialist|practitioner|nurse|adult|staff|keyworker|key worker|mentor|lsa|hlta|qtvi|qtod|counsell)/i;
const FREQ = /\b(daily|weekly|fortnightly|monthly|termly|per week|a week|each week|per day|a day|each day|per term|times|x\s?\d|\d+\s?x|every|once|twice|session)/i;
const DURATION = /\b(\d+\s?(min|mins|minute|minutes|hour|hours|hrs|hr)\b|half an hour|an hour|full[- ]time|\d+\s?hours?)/i;

export type FCheck = { itemRef: string; wording: string; missing: ("who" | "howOften" | "howLong")[]; vague: string[]; ok: boolean; section?: string };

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

/**
 * 360 feedback (video 2): the same check for Section H (social care provision), so the social care provider is
 * told about unclear wording that concerns them, as the school is for Section F.
 */
export function checkProvision(items: { itemRef: string; section?: string | null; wordingAsIssued?: string; wording?: string; frequencyText?: string | null; providedByText?: string | null; isSchoolOnly?: boolean }[], sections: string[] = ["F", "H"]) {
  return items
    .filter((i) => !i.isSchoolOnly && sections.some((s) => (i.section ?? "F").toUpperCase().startsWith(s)))
    .map((i) => ({ ...checkItem(i.itemRef, i.wordingAsIssued ?? i.wording ?? "", i.frequencyText, i.providedByText), section: (i.section ?? "F").toUpperCase().slice(0, 1) }));
}

/** One plain sentence for a flagged item, for alerts and the clarification request. */
export function clarificationText(c: FCheck) {
  const gaps = [...c.missing.map((m) => `it does not say ${MISSING_LABELS[m]}`), ...c.vague.map((v) => `it uses wording that can be read in different ways ("${v}")`)];
  return `Section ${c.section ?? "F"} item ${c.itemRef} is not clear enough to be delivered with certainty: ${gaps.join("; ")}. Please clarify who provides it, how often and for how long, so everyone reads it the same way (SEND Code of Practice 2015, paragraphs 9.69 and 9.73).`;
}
