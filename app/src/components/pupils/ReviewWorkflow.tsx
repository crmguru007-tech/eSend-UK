"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@/components/ui/primitives";

type Row = { id: string; name: string; categoryLabel: string; statutory: boolean; invited: boolean; advice: string; adviceLabel: string; adviceDueBy: string | null; attendance: string | null };
type Check = { key: string; label: string; group: "MUST" | "NORMAL" | "IF_RELEVANT"; status: string; note?: string };
type View = {
  lead: boolean;
  isNoteTaker: boolean;
  canSignOff: boolean;
  canDraft: boolean;
  canComment: boolean;
  dates: { requestBy: string; dueBy: string; circulateBy: string } | null;
  tracker: { required: { category: string; label: string; present: boolean }[]; rows: Row[] } | null;
  checklist: Check[] | null;
  addenda: { id: string; from: string; receivedAt: string | null }[];
  childViews: { id: string; from: string; viewsFormat: string | null; howGathered: string | null; status: string }[];
  circulated: { at: string; redactionCheckedAt: string | null; to: { name: string; role: string }[] } | null;
  noteTakerUserId: string | null;
  staff: { id: string; name: string; role: string }[];
  report: { status: string | null; body: string | null; commentWindowEndsAt: string | null; signedOffAt: string | null; lockedAt: string | null; version: number; signOffDelegateId: string | null; heldAt: string | null; sentAt: string | null };
  comments: { id: string; authorName: string; authorRole: string; body: string; late: boolean; createdAt: string }[];
};
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-xs";
const day = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
const TONE: Record<string, "ok" | "warn" | "danger" | "info" | "neutral"> = { PRESENT: "ok", RECEIVED: "ok", SAY_IN_PACK: "warn", NIL_RETURN: "warn", NOT_KNOWN: "info", MISSING: "danger", OVERDUE: "danger", REQUESTED: "info", NOT_REQUESTED: "neutral", NOT_APPLICABLE: "neutral" };
const CHECK_LABEL: Record<string, string> = { PRESENT: "in the pack", MISSING: "missing", SAY_IN_PACK: "say in the pack", NOT_APPLICABLE: "not relevant" };
const GROUP: Record<string, string> = { MUST: "Must be included", NORMAL: "Normally included", IF_RELEVANT: "Include where relevant" };
const FORMATS: Record<string, string> = { SYMBOLS: "Symbols", AUDIO: "Audio", SCRIBED: "Scribed by an adult", DRAWING: "Drawing", WRITTEN: "Written by the child", CONVERSATION: "Supported conversation", OTHER: "Other" };

/**
 * 360 feedback (video 6): the review's steps in order. Invitees (invited, advice, attended tracked separately),
 * the pack checklist and circulation with a redaction check, the note-taker, and the report: drafted, out for
 * comment for three working days, signed off, sent and locked.
 */
export function ReviewWorkflow({ packId }: { packId: string }) {
  const [v, setV] = useState<View | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [redaction, setRedaction] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [fix, setFix] = useState({ body: "", why: "" });
  const load = useCallback(async () => {
    const r = await fetch(`/api/reviews/${packId}/workflow`);
    setV(r.ok ? await r.json() : null);
  }, [packId]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!v) return null;
  const post = async (body: object, ok: string, url = `/api/reviews/${packId}/workflow`) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? ok : `Not done: ${String(d.error ?? r.status).replace(/_/g, " ").toLowerCase()}.`);
    if (r.ok) await load();
    return r.ok;
  };
  const rep = v.report;
  const windowOpen = rep.commentWindowEndsAt ? new Date(rep.commentWindowEndsAt) > new Date() : false;
  return (
    <div className="space-y-3 rounded-md border border-[var(--line)] p-3 text-xs">
      <h3 className="text-sm font-semibold">Review steps</h3>

      {v.tracker && (
        <section className="space-y-1">
          <p className="font-semibold">1. Invitees and their advice</p>
          <p className="text-[var(--ink-muted)]">
            The five statutory invitees must be invited and asked for advice; they do not have to attend. Ask for advice about six weeks before the meeting
            {v.dates ? ` (by ${day(v.dates.requestBy)}); advice is due ${day(v.dates.dueBy)}, and the pack goes out by ${day(v.dates.circulateBy)}` : ""}.
          </p>
          <div className="flex flex-wrap gap-1">
            {v.tracker.required.map((r) => (
              <Badge key={r.category} tone={r.present ? "ok" : "danger"}>
                {r.present ? "✓" : "missing:"} {r.label}
              </Badge>
            ))}
          </div>
          <table className="w-full text-left">
            <thead>
              <tr className="text-[var(--ink-muted)]">
                <th className="py-1 pr-2 font-medium">Who</th>
                <th className="py-1 pr-2 font-medium">Invited</th>
                <th className="py-1 pr-2 font-medium">Advice</th>
                <th className="py-1 font-medium">Attended</th>
              </tr>
            </thead>
            <tbody>
              {v.tracker.rows.map((r) => (
                <tr key={r.id} className="border-t border-[var(--line)] align-top">
                  <td className="py-1 pr-2">
                    {r.name} <span className="text-[var(--ink-muted)]">({r.categoryLabel}{r.statutory ? ", statutory" : ""})</span>
                  </td>
                  <td className="py-1 pr-2">{r.invited ? "yes" : "not yet"}</td>
                  <td className="py-1 pr-2">
                    <Badge tone={TONE[r.advice] ?? "neutral"}>{r.adviceLabel}</Badge>
                    {r.adviceDueBy && ["REQUESTED", "OVERDUE"].includes(r.advice) && <span> due {day(r.adviceDueBy)}</span>}
                    {v.lead && (
                      <select className={`${field} ml-1`} value="" onChange={(e) => e.target.value && void post({ action: "advice", invitationId: r.id, status: e.target.value }, "Saved.")} aria-label={`Advice from ${r.name}`}>
                        <option value="">Record…</option>
                        <option value="RECEIVED">Received</option>
                        <option value="NIL_RETURN">Asked, no reply</option>
                        <option value="NOT_KNOWN">Not known to the service</option>
                      </select>
                    )}
                  </td>
                  <td className="py-1">
                    {v.lead || v.isNoteTaker ? (
                      <select className={field} value={r.attendance ?? ""} onChange={(e) => void post({ action: "attendance", invitationId: r.id, attendance: e.target.value }, "Saved.")} aria-label={`Did ${r.name} attend`}>
                        <option value="">Not recorded</option>
                        <option value="ATTENDED">Attended</option>
                        <option value="SENT_APOLOGIES">Sent apologies</option>
                        <option value="DID_NOT_ATTEND">Did not attend</option>
                      </select>
                    ) : (
                      r.attendance ?? ""
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {v.lead && !v.circulated && (
            <Button size="sm" variant="secondary" onClick={() => void post({ action: "requestAdvice" }, "Advice requested from everyone not yet asked.")}>
              Ask everyone not yet asked for their advice
            </Button>
          )}
        </section>
      )}

      {v.lead && v.childViews.length > 0 && (
        <section className="space-y-1">
          <p className="font-semibold">The child&apos;s views</p>
          {v.childViews.map((c) => (
            <ChildViews key={c.id} c={c} onSave={(format, how) => post({ action: "childViews", contributionId: c.id, format, howGathered: how }, "Saved.")} />
          ))}
        </section>
      )}

      {v.checklist && (
        <section className="space-y-1">
          <p className="font-semibold">2. The review pack</p>
          {(["MUST", "NORMAL", "IF_RELEVANT"] as const).map((g) => (
            <div key={g}>
              <p className="text-[var(--ink-muted)]">{GROUP[g]}</p>
              <ul>
                {v.checklist!.filter((c) => c.group === g).map((c) => (
                  <li key={c.key}>
                    <Badge tone={TONE[c.status] ?? "neutral"}>{CHECK_LABEL[c.status] ?? c.status}</Badge> {c.label}
                    {c.note && <span className="text-[var(--ink-muted)]"> · {c.note}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="text-[var(--ink-muted)]">Keep out of the pack: the completed report and decision, safeguarding records, third-party details and a separated parent&apos;s address.</p>
          {v.circulated ? (
            <p>
              Circulated {day(v.circulated.at)} (locked; redaction checked {day(v.circulated.redactionCheckedAt)}) to: {v.circulated.to.map((t) => t.name).join(", ") || "no accounts"}.
              {v.addenda.length > 0 && <> Late additions issued as addenda: {v.addenda.map((a) => `${a.from} (${day(a.receivedAt)})`).join(", ")}.</>}
            </p>
          ) : (
            v.lead && (
              <div className="space-y-1">
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={redaction} onChange={(e) => setRedaction(e.target.checked)} />
                  I have checked the pack for information not everyone should see (safeguarding records, third-party details, a separated parent&apos;s address) and what each person may be sent.
                </label>
                <Button size="sm" disabled={!redaction} onClick={() => void post({ action: "freeze", packId, redactionChecked: true }, "Pack circulated: this dated version is locked and who received it is logged.", "/api/reviews")}>
                  Circulate and lock this version
                </Button>
              </div>
            )
          )}
        </section>
      )}

      {v.lead && (
        <section className="space-y-1">
          <p className="font-semibold">3. The meeting notes</p>
          <label className="flex flex-wrap items-center gap-2">
            Note-taker for this review:
            <select className={field} value={v.noteTakerUserId ?? ""} onChange={(e) => e.target.value && void post({ action: "noteTaker", userId: e.target.value }, "Note-taker set.")}>
              <option value="">The SENCo (default)</option>
              {v.staff.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </label>
          <p className="text-[var(--ink-muted)]">The notes are a working record. The report below is the statutory document and is kept separate.</p>
        </section>
      )}

      {(v.canDraft || v.canSignOff || v.canComment || rep.body) && rep.heldAt && (
        <section className="space-y-1">
          <p className="font-semibold">4. The report</p>
          <p>
            Status: <Badge tone={rep.status === "SENT" ? "ok" : "info"}>{rep.status ? rep.status.replace(/_/g, " ").toLowerCase() : "not drafted"}</Badge>
            {rep.commentWindowEndsAt && rep.status === "OUT_FOR_COMMENT" && <> · comments {windowOpen ? "open until" : "closed"} {day(rep.commentWindowEndsAt)}</>}
            {rep.signedOffAt && <> · signed off {day(rep.signedOffAt)}</>}
            {rep.lockedAt && <> · locked {new Date(rep.lockedAt).toLocaleString("en-GB")} (version {rep.version})</>}
          </p>
          {v.canDraft && !rep.sentAt && (
            <div className="space-y-1">
              <textarea className={`${field} w-full`} rows={6} value={draft ?? rep.body ?? ""} onChange={(e) => setDraft(e.target.value)} placeholder="Leave empty to start from the meeting notes" />
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => void post({ action: "draft", body: draft ?? rep.body ?? "" }, "Draft saved.")}>
                  {rep.body ? "Save draft" : "Draft from the notes"}
                </Button>
                {rep.body && rep.status === "DRAFT" && (
                  <Button size="sm" onClick={() => void post({ action: "openComments" }, "Sent for comments for three working days.")}>
                    Send to the family and professionals for comment (3 working days)
                  </Button>
                )}
              </div>
            </div>
          )}
          {v.canSignOff && rep.status === "OUT_FOR_COMMENT" && !windowOpen && (
            <Button size="sm" onClick={() => void post({ action: "signOff" }, "Signed off. It can now be sent.")}>
              Approve and sign off
            </Button>
          )}
          {!v.canDraft && rep.body && <p className="whitespace-pre-wrap rounded-md bg-[var(--surface-muted,#f6f6f6)] p-2">{rep.body}</p>}
          {v.canComment && !rep.sentAt && (
            <div className="space-y-1">
              <textarea className={`${field} w-full`} rows={3} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Your comments on the draft. They are kept alongside the report and do not change it." />
              <Button size="sm" disabled={!comment.trim()} onClick={async () => { if (await post({ action: "comment", body: comment }, "Comment sent.")) setComment(""); }}>
                Send comment
              </Button>
            </div>
          )}
          {v.comments.length > 0 && (
            <ul className="space-y-1">
              {v.comments.map((c) => (
                <li key={c.id}>
                  <strong>{c.authorName}</strong> ({day(c.createdAt)}{c.late ? ", late" : ""}): {c.body}
                </li>
              ))}
            </ul>
          )}
          {rep.sentAt && (v.canSignOff || v.lead) && (
            <div className="flex flex-wrap items-end gap-2">
              <textarea className={`${field} min-w-64 flex-1`} rows={2} value={fix.body} onChange={(e) => setFix({ ...fix, body: e.target.value })} placeholder="Corrected report (issued as a new version)" />
              <input className={field} value={fix.why} onChange={(e) => setFix({ ...fix, why: e.target.value })} placeholder="What was corrected" />
              <Button size="sm" variant="secondary" disabled={!fix.body.trim() || !fix.why.trim()} onClick={async () => { if (await post({ action: "correct", ...fix }, "New version issued.")) setFix({ body: "", why: "" }); }}>
                Issue a corrected version
              </Button>
            </div>
          )}
          <p className="text-[var(--ink-muted)]">The council&apos;s decision is due four weeks after the meeting, counted from the meeting date.</p>
        </section>
      )}
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}

function ChildViews({ c, onSave }: { c: { from: string; viewsFormat: string | null; howGathered: string | null; status: string }; onSave: (format: string, how: string) => Promise<boolean> }) {
  const [format, setFormat] = useState(c.viewsFormat ?? "");
  const [how, setHow] = useState(c.howGathered ?? "");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span>{c.from}:</span>
      <select className={field} value={format} onChange={(e) => setFormat(e.target.value)} aria-label="Format of the child's views">
        <option value="">Format…</option>
        {Object.entries(FORMATS).map(([k, l]) => (
          <option key={k} value={k}>{l}</option>
        ))}
      </select>
      <input className={`${field} min-w-64`} value={how} onChange={(e) => setHow(e.target.value)} placeholder="How the views were gathered, and by whom" aria-label="How the views were gathered" />
      <Button size="sm" variant="ghost" disabled={!format || !how.trim()} onClick={() => void onSave(format, how)}>
        Save
      </Button>
    </div>
  );
}
