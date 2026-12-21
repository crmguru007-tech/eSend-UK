/**
 * T13: the whole request as one bookmarked PDF: Part One the request itself (letter, request, views, consent,
 * what the school has done, checklist), one bookmark per section; Part Two every piece of evidence in date
 * order with its type, author and date. Written to PDF/A-2b (see pdf-pack.ts); the claim is made only when the
 * uploaded evidence is itself PDF/A or an image. Restricted safeguarding files and a restricted address stay out,
 * exactly as in the other pack formats.
 */
import type { Attachment } from "@prisma/client";
import type { Block } from "./review-export";
import { DOC_TYPES } from "./documents";
import { renderPack, type BundleDoc, type PartDef } from "./pdf-pack";

const PARTS: Record<number, PartDef> = {
  1: { title: "Part One: The request" },
  2: { title: "Part Two: Evidence", emptyText: "No evidence files held on eSEND." },
};

function blockLines(b: Block): string[] {
  if ("p" in b) return [b.p, ""];
  if ("table" in b) return [b.table.headers.join(" | "), ...b.table.rows.map((r) => r.join(" | ")), ""];
  return [b.text.toUpperCase() === b.text ? b.text : b.text, ""];
}

/** Splits the pack's blocks at each second-level heading, so every section gets its own bookmark. */
export function sectionsFromBlocks(blocks: Block[], opening: string) {
  const out: { title: string; lines: string[] }[] = [{ title: opening, lines: [] }];
  for (const b of blocks) {
    if ("h" in b && b.h <= 2 && out[out.length - 1].lines.length) out.push({ title: b.text, lines: [] });
    else if ("h" in b && b.h <= 2) out[out.length - 1].title = b.text;
    else out[out.length - 1].lines.push(...blockLines(b));
  }
  return out.filter((s) => s.lines.some((l) => l.trim()));
}

export async function buildEvidencePack(input: { title: string; childName: string; requesterLabel: string; blocks: Block[]; files: Attachment[]; at?: Date }) {
  const at = input.at ?? new Date();
  const docs: BundleDoc[] = sectionsFromBlocks(input.blocks, "Covering letter").map((s, i) => ({
    key: `section:${i}`,
    part: 1,
    title: s.title,
    author: input.requesterLabel,
    docType: "Request",
    date: at,
    source: { kind: "text", lines: s.lines },
  }));
  const files = [...input.files].sort((a, b) => +(a.reportDate ?? a.createdAt) - +(b.reportDate ?? b.createdAt));
  for (const f of files) {
    docs.push({
      key: `file:${f.id}`,
      part: 2,
      title: f.caption || f.filename,
      author: f.authorName || "",
      docType: DOC_TYPES[f.docType ?? ""]?.label ?? "Document",
      date: f.reportDate ?? f.createdAt,
      source: { kind: "file", storageKey: f.storageKey },
    });
  }
  const day = at.toISOString().slice(0, 10);
  return renderPack({
    parts: PARTS,
    title: input.title,
    indexTitle: `Index: ${input.title}`,
    footerLabel: `${input.childName}, request pack ${day}`,
    filename: `${input.title} ${day}.pdf`,
    redact: [],
    docs,
    excluded: [],
  });
}
