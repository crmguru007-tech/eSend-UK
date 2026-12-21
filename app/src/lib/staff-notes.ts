import type { Role } from "@prisma/client";

/**
 * 360 feedback (video 3): notes written by teaching assistants and other school staff, such as teachers,
 * are a working record between the author and the SENCo. Only the author and the SENCo at the pupil's
 * school read them, before and after approval. Nobody else does: not other staff, not the headteacher,
 * not the family, not the council. The session itself (delivered, missed and why) stays visible as before;
 * only the words of the note are private.
 *
 * The SENCo may correct, rewrite or remove these notes (video 4). Notes the SENCo writes, and notes from
 * health and social care professionals (which have their own sensitivity classes), are not covered here.
 */
export const PRIVATE_NOTE_AUTHOR_ROLES: Role[] = ["TA", "TEACHER", "SCHOOL_ADMIN", "OTHER_PROVIDER"];

export function isPrivateStaffNote(authorRole: Role | string | null | undefined) {
  return Boolean(authorRole) && (PRIVATE_NOTE_AUTHOR_ROLES as string[]).includes(String(authorRole));
}

/** May this viewer read the words of a note? The author, and the SENCo at the pupil's school, always may. */
export function canReadStaffNote(
  viewer: { id: string; role: Role | string; organisationId: string | null; isDsl?: boolean },
  note: { authorId: string | null; authorRole: Role | string | null; tenantId: string; sensitivity?: string | null }
) {
  if (!isPrivateStaffNote(note.authorRole)) return true;
  if (note.authorId && note.authorId === viewer.id) return true;
  // A safeguarding note (S4) is for the safeguarding lead; the sensitivity rules decide who else reads it.
  if (note.sensitivity === "S4" && viewer.isDsl && viewer.organisationId === note.tenantId) return true;
  return viewer.role === "SENCO" && viewer.organisationId === note.tenantId;
}

/** Shown in place of a private note's words. */
export const PRIVATE_NOTE_TEXT = "Staff note (seen only by its author and the SENCo)";
