/**
 * O4: the review questionnaires. Plain wording; the child version uses a picture scale with words beside
 * each picture (W5 will add symbol sets and read-aloud). Kept free of database code so screens can use it.
 */
export const QUESTIONNAIRE_VERSIONS = ["PARENT", "YOUNG_PERSON", "CHILD"] as const;
export type QuestionnaireVersion = (typeof QUESTIONNAIRE_VERSIONS)[number];

export type Question = { id: string; text: string; kind: "text" | "scale"; required?: boolean };

/** Picture scale for the child version: picture plus word, so it never relies on the picture alone. */
export const PICTURE_SCALE = [
  { value: 4, picture: "😀", label: "Really good" },
  { value: 3, picture: "🙂", label: "Good" },
  { value: 2, picture: "😐", label: "Not sure" },
  { value: 1, picture: "🙁", label: "Not good" },
] as const;

/** Five-point scale for adults. */
export const ADULT_SCALE = [
  { value: 5, label: "Much better" },
  { value: 4, label: "A bit better" },
  { value: 3, label: "About the same" },
  { value: 2, label: "A bit worse" },
  { value: 1, label: "Much worse" },
] as const;

export const QUESTIONS: Record<QuestionnaireVersion, Question[]> = {
  PARENT: [
    { id: "progress", text: "Since the last review, how are things for your child overall?", kind: "scale", required: true },
    { id: "goingWell", text: "What is going well?", kind: "text" },
    { id: "hard", text: "What is hard, or worrying you?", kind: "text" },
    { id: "support", text: "Is the support in the plan happening? Tell us about anything that is not.", kind: "text" },
    { id: "change", text: "What would you like to change in the plan?", kind: "text" },
    { id: "invite", text: "Is there anyone else you would like at the review meeting?", kind: "text" },
  ],
  YOUNG_PERSON: [
    { id: "progress", text: "Since the last review, how are things for you overall?", kind: "scale", required: true },
    { id: "goingWell", text: "What is going well for you?", kind: "text" },
    { id: "hard", text: "What is hard?", kind: "text" },
    { id: "future", text: "What do you want to do in the future (study, work, where you live, friends and community, health)?", kind: "text" },
    { id: "change", text: "What would you like to change about your support?", kind: "text" },
  ],
  CHILD: [
    { id: "school", text: "How do you feel about school?", kind: "scale", required: true },
    { id: "help", text: "Do you get help when you need it?", kind: "scale" },
    { id: "learning", text: "How is your learning going?", kind: "scale" },
    { id: "friends", text: "How are things with friends?", kind: "scale" },
    { id: "likes", text: "What do you like?", kind: "text" },
    { id: "tell", text: "What do you want the grown-ups at your review to know?", kind: "text" },
  ],
};

export const VERSION_LABELS: Record<QuestionnaireVersion, string> = {
  PARENT: "Parent or carer questionnaire",
  YOUNG_PERSON: "Young person questionnaire",
  CHILD: "My review (child questionnaire)",
};

/** Check answers against the version's questions. Returns the cleaned answers or the problems found. */
export function cleanAnswers(version: QuestionnaireVersion, input: unknown): { answers: Record<string, string | number>; errors: string[] } {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const answers: Record<string, string | number> = {};
  const errors: string[] = [];
  const scale = version === "CHILD" ? PICTURE_SCALE.map((s) => s.value as number) : ADULT_SCALE.map((s) => s.value as number);
  for (const q of QUESTIONS[version]) {
    const v = raw[q.id];
    if (q.kind === "scale") {
      if (v === undefined || v === null || v === "") {
        if (q.required) errors.push(`Answer: ${q.text}`);
        continue;
      }
      const n = Number(v);
      if (!scale.includes(n)) errors.push(`Choose one of the options for: ${q.text}`);
      else answers[q.id] = n;
    } else if (typeof v === "string" && v.trim()) {
      answers[q.id] = v.trim().slice(0, 3000);
    }
  }
  return { answers, errors };
}

/** Readable "question: answer" lines for the pack and the report. */
export function answerLines(version: QuestionnaireVersion, answers: Record<string, string | number>): string[] {
  return QUESTIONS[version]
    .filter((q) => answers[q.id] !== undefined)
    .map((q) => {
      const a = answers[q.id];
      if (q.kind === "text") return `${q.text} ${a}`;
      const opt = version === "CHILD" ? PICTURE_SCALE.find((s) => s.value === a)?.label : ADULT_SCALE.find((s) => s.value === a)?.label;
      return `${q.text} ${opt ?? a}`;
    });
}
