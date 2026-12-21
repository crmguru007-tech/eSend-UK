"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Consent = { purpose: string; label: string; granted: boolean | null; at: string | null };
export type PlanLink = { kind: "outcome" | "provision"; id: string; label: string };
type Media = { id: string; filename: string; caption: string | null; createdAt: string };

/** K7: the family's consent for photos and work samples, and the media kept under it. */
export function MediaPanel({ pupilId, canUpload, links = [] }: { pupilId: string; canUpload: boolean; links?: PlanLink[] }) {
  const [consents, setConsents] = useState<Consent[]>([]);
  const [canChange, setCanChange] = useState(false);
  const [media, setMedia] = useState<Media[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [linkId, setLinkId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const [c, m] = await Promise.all([fetch(`/api/pupils/${pupilId}/consent`), fetch(`/api/attachments?pupilId=${pupilId}&kind=MEDIA`)]);
    if (c.ok) {
      const d = await c.json();
      setConsents(d.consents);
      setCanChange(d.canChange);
    }
    if (m.ok) setMedia((await m.json()).attachments);
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);
  const mediaAllowed = consents.find((c) => c.purpose === "MEDIA_RECORD")?.granted === true;
  return (
    <Card className="space-y-3 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Photos and work samples</h2>
      <ul className="space-y-2">
        {consents.map((c) => (
          <li key={c.purpose} className="flex flex-wrap items-center justify-between gap-2">
            <span>{c.label}</span>
            <span className="flex items-center gap-2">
              <Badge tone={c.granted ? "ok" : c.granted === false ? "danger" : "warn"}>{c.granted ? "agreed" : c.granted === false ? "withdrawn" : "not asked"}</Badge>
              {canChange && (
                <button
                  className="text-xs underline"
                  onClick={async () => {
                    if (c.granted && !confirm("Withdrawing hides the photos and samples kept under this consent straight away. Continue?")) return;
                    await fetch(`/api/pupils/${pupilId}/consent`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose: c.purpose, granted: !c.granted }) });
                    void load();
                  }}
                >
                  {c.granted ? "Withdraw" : "Agree"}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {media.length > 0 && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {media.map((m) => (
            <li key={m.id} className="rounded-md border border-[var(--line)] p-2">
              <a className="underline" href={`/api/attachments/${m.id}`}>
                {m.caption || m.filename}
              </a>
              <p className="text-xs text-[var(--ink-muted)]">{new Date(m.createdAt).toLocaleDateString("en-GB")}</p>
            </li>
          ))}
        </ul>
      )}
      {canUpload && (
        mediaAllowed ? (
          <div className="flex flex-wrap items-center gap-2">
            <input type="file" accept=".png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <input className="rounded-md border border-[var(--line)] px-2 py-1" placeholder="Caption (optional)" value={caption} onChange={(e) => setCaption(e.target.value)} />
{links.length > 0 && (
            <select className="rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm" value={linkId} onChange={(e) => setLinkId(e.target.value)} aria-label="Linked to">
              <option value="">Not linked to the plan</option>
              {links.map((l) => (
                <option key={l.id} value={l.id}>
                  Shows progress on {l.label}
                </option>
              ))}
            </select>
          )}
            <Button
              size="sm"
              disabled={!file}
              onClick={async () => {
                const fd = new FormData();
                fd.append("file", file!);
                fd.append("kind", "MEDIA");
                fd.append("pupilId", pupilId);
                fd.append("caption", caption);
                const l = links.find((x) => x.id === linkId);
                if (l) fd.append(l.kind === "outcome" ? "outcomeIds" : "provisionIds", l.id);
                const r = await fetch("/api/attachments", { method: "POST", body: fd });
                const d = await r.json().catch(() => ({}));
                setMsg(r.ok ? "Added." : `Not added: ${String(d.error ?? r.status).replace(/_/g, " ").toLowerCase()}`);
                setFile(null);
                setCaption("");
                setLinkId("");
                void load();
              }}
            >
              Add photo
            </Button>
          </div>
        ) : (
          <p className="text-[var(--ink-muted)]">Photos can be added once the family has agreed.</p>
        )
      )}
      {msg && <p className="text-xs text-[var(--ink-muted)]">{msg}</p>}
    </Card>
  );
}
