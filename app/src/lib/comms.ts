/** S2: how a person hears from eSEND. Pure, for screens and routes. */
export const CHANNELS = {
  EMAIL: { label: "Email and in eSEND", available: true },
  IN_APP: { label: "Only in eSEND (no routine emails)", available: true },
  SMS: { label: "Text message", available: false },
  POST: { label: "Letters by post", available: false },
} as const;
export type Channel = keyof typeof CHANNELS;

/** Languages a family can ask for. The screens are in English for now; this tells the school to arrange translation or an interpreter. */
export const LANGUAGES: Record<string, string> = {
  en: "English",
  cy: "Welsh (Cymraeg)",
  pl: "Polish",
  ro: "Romanian",
  pa: "Punjabi",
  ur: "Urdu",
  bn: "Bengali",
  ar: "Arabic",
  so: "Somali",
  pt: "Portuguese",
  es: "Spanish",
  uk: "Ukrainian",
  bsl: "British Sign Language",
  other: "Another language (tell the school)",
};
