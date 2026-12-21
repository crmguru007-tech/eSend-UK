/**
 * W6 for every long text box: the same rules as useDraft (L42), applied to all <textarea>s in the app without
 * changing each form. Pure helpers here; the browser part is components/session/DraftKeeper.tsx.
 *  - Key: the page path plus the box's name, id, label or placeholder (and its position among boxes with the
 *    same label), so the same box on the same page finds its text again.
 *  - Saved in this tab's session storage while typing, with the time.
 *  - Put back only into an empty box, and only if saved in the last 12 hours.
 *  - Forgotten when the app empties the box itself (the text was saved or sent), not when the box just goes
 *    away (the form was closed or the page reloaded).
 */
export const DRAFT_PREFIX = "esend-draft:";
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function draftKey(path: string, label: string, index: number) {
  return `${DRAFT_PREFIX}auto:${path}#${label}#${index}`;
}

export function encodeDraft(text: string, now = Date.now()) {
  return JSON.stringify({ t: now, v: text });
}

export function decodeDraft(raw: string | null, now = Date.now()): string | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as { t?: number; v?: string };
    if (typeof d.v !== "string" || !d.v || typeof d.t !== "number" || now - d.t > DRAFT_MAX_AGE_MS) return null;
    return d.v;
  } catch {
    return null;
  }
}

/** What to do with a box we were watching, given what it had and has now and whether it is still on the page. */
export function afterChange(prev: string, current: string, mounted: boolean): "keep" | "forget" | "save" {
  if (!mounted) return "keep";
  if (prev && !current) return "forget";
  return current !== prev ? "save" : "keep";
}
