"use client";

import { useDraft } from "@/lib/drafts";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

type Item = {
  id: string;
  authorId: string | null;
  type: string;
  at: string;
  authorName: string | null;
  authorRole: string | null;
  provisionRef: string | null;
  outcomeRef: string | null;
  status: string | null;
  audience: string | null;
  summary: string;
  lateEntry: boolean;
};

const TYPES = ["delivery", "observation", "rating", "comment", "report", "concern"];
const AUDIENCES = [
  ["STAFF", "School staff"],
  ["SENCO_ONLY", "SENCo only"],
  ["PARENT", "Parents (after approval)"],
  ["LA", "Local authority"],
];
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

export function EvidenceTimeline({
  pupilId,
  provisions,
  outcomes = [],
  canObserve,
  isFamily,
  currentUserId,
  canWithdrawAny = false,
}: {
  pupilId: string;
  provisions: { id: string; itemRef: string }[];
  outcomes?: { id: string; itemRef: string }[];
  canObserve: boolean;
  isFamily: boolean;
  currentUserId: string;
  canWithdrawAny?: boolean;
}) {
  const [filters, setFilters] = useState({ from: "", to: "", provision: "", outcome: "", author: "", types: [] as string[] });
  const [authors, setAuthors] = useState<[string, string][]>([]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = useCallback(
    (extra: Record<string, string> = {}) => {
      const q = new URLSearchParams();
      if (filters.from) q.set("from", filters.from);
      if (filters.to) q.set("to", filters.to);
      if (filters.provision) q.set("provision", filters.provision);
      if (filters.outcome) q.set("outcome", filters.outcome);
      if (filters.author) q.set("author", filters.author);
      if (filters.types.length) q.set("types", filters.types.join(","));
      for (const [k, v] of Object.entries(extra)) q.set(k, v);
      return `/api/pupils/${pupilId}/timeline?${q}`;
    },
    [filters, pupilId]
  );

  const load = useCallback(async () => {
    setError(null);
    const res = await fetch(query());
    if (!res.ok) return setError("Could not load the timeline.");
    const loaded: Item[] = (await res.json()).items;
    setItems(loaded);
    // Keep every author seen so far selectable, even after filtering narrows the list.
    setAuthors((prev) => {
      const m = new Map(prev);
      for (const i of loaded) if (i.authorId && i.authorName) m.set(i.authorId, i.authorName);
      return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    });
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleType = (t: string) =>
    setFilters((f) => ({ ...f, types: f.types.includes(t) ? f.types.filter((x) => x !== t) : [...f.types, t] }));

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="font-display text-lg font-semibold">Evidence timeline</h2>
        <a className="text-sm font-medium text-[var(--accent)] underline" href={query({ format: "csv" })}>
          Export CSV
        </a>
      </div>
      <Card className="flex flex-wrap items-end gap-3 p-3 text-sm">
        <label className="flex flex-col gap-1">
          From
          <input type="date" className={field} value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          To
          <input type="date" className={field} value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </label>
        <label className="flex flex-col gap-1">
          Provision
          <select className={field} value={filters.provision} onChange={(e) => setFilters({ ...filters, provision: e.target.value })}>
            <option value="">All</option>
            {provisions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.itemRef}
              </option>
            ))}
          </select>
        </label>
        {outcomes.length > 0 && (
          <label className="flex flex-col gap-1">
            Outcome
            <select className={field} value={filters.outcome} onChange={(e) => setFilters({ ...filters, outcome: e.target.value })}>
              <option value="">All</option>
              {outcomes.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.itemRef}
                </option>
              ))}
            </select>
          </label>
        )}
        {!isFamily && (
          <label className="flex flex-col gap-1">
            Author
            <select className={field} value={filters.author} onChange={(e) => setFilters({ ...filters, author: e.target.value })}>
              <option value="">Anyone</option>
              {authors.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          {TYPES.map((t) => (
            <label key={t} className="flex items-center gap-1">
              <input type="checkbox" checked={filters.types.includes(t)} onChange={() => toggleType(t)} />
              {t}
            </label>
          ))}
        </div>
      </Card>

      {(canObserve || isFamily) && <AddNote pupilId={pupilId} canObserve={canObserve} isFamily={isFamily} onSaved={load} />}

      {error && <p className="text-sm text-red-700">{error}</p>}
      {items && !items.length && <Card className="p-4 text-sm text-[var(--ink-muted)]">Nothing recorded for these filters.</Card>}
      <ul className="space-y-2">
        {items?.map((i) => (
          <li key={`${i.type}-${i.id}`}>
            <Card className="p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
                <Badge tone="info">{i.type}</Badge>
                <span>{new Date(i.at).toLocaleString("en-GB")}</span>
                {i.provisionRef && <span>· {i.provisionRef}</span>}
                {i.outcomeRef && <span>· {i.outcomeRef}</span>}
                {i.authorName && <span>· {i.authorName}</span>}
                {i.status && <Badge tone={i.status === "APPROVED" || i.status === "AUTO_PUBLISHED" ? "ok" : "neutral"}>{i.status}</Badge>}
                {i.audience && <span>· for {i.audience}</span>}
                {i.lateEntry && <Badge tone="warn">late entry</Badge>}
              </div>
              <p className={`mt-1 whitespace-pre-wrap ${i.status === "WITHDRAWN" ? "text-[var(--ink-muted)] line-through" : ""}`}>{i.summary}</p>
              <EntryTools item={i} mine={i.authorId === currentUserId} canWithdrawAny={canWithdrawAny} isFamily={isFamily} onDone={load} />
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AddNote({ pupilId, canObserve, isFamily, onSaved }: { pupilId: string; canObserve: boolean; isFamily: boolean; onSaved: () => void }) {
  const [kind, setKind] = useState<"comment" | "observation">(canObserve ? "observation" : "comment");
  // W6: the note survives a dropped connection or reload (this tab only).
  const draft = useDraft(`note:${pupilId}`);
  const body = draft.value;
  const setBody = draft.setValue;
  const [audience, setAudience] = useState(canObserve ? "SENCO_ONLY" : "STAFF");
  const [sensitive, setSensitive] = useState(false);
  const [incident, setIncident] = useState(false);
  const [cls, setCls] = useState("");
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setMsg(null);
    const res = await fetch(kind === "observation" ? "/api/observations" : "/api/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pupilId, body, audience: isFamily ? undefined : audience, sensitive, ...(kind === "observation" && incident ? { incident: true, audience: "SENCO_ONLY" } : {}), ...(kind === "observation" && cls && !incident ? { sensitivity: cls, summary } : {}) }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      return setMsg(
        d.error === "SUMMARY_REQUIRED"
          ? "Mental health notes need a short summary: the school sees only that unless the family agrees."
          : d.error === "CANNOT_WIDEN_SENSITIVITY"
            ? "You can only make a note more restricted than your usual level, not less."
            : d.error === "RESTRICTED_NOT_FOR_FAMILY"
              ? "Restricted notes cannot be shared with the family."
              : "Could not save. Check the note is not empty or too long."
      );
    }
    draft.clear();
    setSensitive(false);
    setIncident(false);
    setCls("");
    setSummary("");
    setMsg(isFamily || kind === "observation" ? "Saved. It will be visible to others once the SENCo approves it." : "Saved.");
    onSaved();
  }

  return (
    <Card className="space-y-2 p-3 text-sm">
      <div className="flex flex-wrap gap-3">
        {canObserve && (
          <label className="flex items-center gap-1">
            <input type="radio" checked={kind === "observation"} onChange={() => setKind("observation")} /> Observation
          </label>
        )}
        <label className="flex items-center gap-1">
          <input type="radio" checked={kind === "comment"} onChange={() => setKind("comment")} /> {isFamily ? "Message to school" : "Comment"}
        </label>
      </div>
      <textarea data-no-draft
        className={`${field} min-h-20 w-full`}
        maxLength={5000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onBlur={draft.saveNow}
        placeholder={kind === "observation" ? "What did you observe? Stick to facts." : "Write a comment"}
      />
      <div className="flex flex-wrap items-center gap-3">
        {!isFamily && (
          <label className="flex items-center gap-1">
            Visible to
            <select className={field} value={audience} onChange={(e) => setAudience(e.target.value)}>
              {AUDIENCES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "observation" && (
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} /> Possibly sensitive
          </label>
        )}
        {kind === "observation" && (
          <label className="flex items-center gap-1" title="Incidents, such as physical intervention or injury, are restricted to the safeguarding lead.">
            <input type="checkbox" checked={incident} onChange={(e) => setIncident(e.target.checked)} /> This is an incident
          </label>
        )}
        {kind === "observation" && (
          <label className="flex items-center gap-1">
            Restrict to
            <select className={field} value={cls} onChange={(e) => setCls(e.target.value)}>
              <option value="">Usual for my role</option>
              <option value="S2">Health information</option>
              <option value="S2_MH">Mental health (summary to school)</option>
              <option value="S3">Social care information</option>
              <option value="S5">Where the child lives (restricted)</option>
              <option value="S4">Safeguarding (safeguarding lead only)</option>
            </select>
          </label>
        )}
        {kind === "observation" && cls === "S2_MH" && (
          <input className={`${field} w-full`} maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Short summary the school may see" />
        )}
        <Button disabled={busy || !body.trim()} onClick={save}>
          {busy ? "Saving…" : "Save"}
        </Button>
        {msg && <span className="text-[var(--ink-muted)]">{msg}</span>}
      </div>
    </Card>
  );
}

const KIND: Record<string, "delivery" | "observation" | "comment" | undefined> = {
  delivery: "delivery",
  observation: "observation",
  comment: "comment",
};

/** Withdraw (E4), edit own observation (D4) and view earlier versions. */
function EntryTools({ item, mine, canWithdrawAny, isFamily, onDone }: { item: Item; mine: boolean; canWithdrawAny: boolean; isFamily: boolean; onDone: () => void }) {
  const kind = KIND[item.type];
  const [mode, setMode] = useState<"withdraw" | "edit" | "history" | null>(null);
  // Q15: mark a mistake (wrong pupil, wrong date, duplicate) as entered in error.
  const [inError, setInError] = useState(false);
  const [text, setText] = useState("");
  const [history, setHistory] = useState<{ version: number; editedAt: string; comment: string | null; snapshotJson: { body?: string; note?: string; status?: string } }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [status, setStatus] = useState(item.status ?? "DELIVERED");
  if (!kind || item.status === "WITHDRAWN") return null;
  const canWithdraw = mine || canWithdrawAny;
  // 360 feedback (videos 3 and 4): the SENCo (canWithdrawAny) can amend or remove anyone's note.
  const sencoNote = !mine && canWithdrawAny && (kind === "delivery" || kind === "observation");
  const canEdit = mine || sencoNote;
  const canHistory = !isFamily && kind !== "comment";
  if (!canWithdraw && !canEdit && !canHistory) return null;

  async function submit() {
    setErr(null);
    const json = { "Content-Type": "application/json" };
    const res = sencoNote && mode !== "history"
      ? await fetch(`/api/notes/${kind}/${item.id}`, {
          method: mode === "edit" ? "PATCH" : "DELETE",
          headers: json,
          body: JSON.stringify(mode === "edit" ? { text, why: why || "Amended by the SENCo" } : { why: text }),
        })
      : mode === "edit" && kind === "comment"
        ? await fetch(`/api/comments/${item.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ body: text }) })
        : mode === "edit" && kind === "delivery"
          ? await fetch(`/api/delivery/${item.id}`, { method: "PATCH", headers: json, body: JSON.stringify({ note: text.trim() ? text : undefined, status, why }) })
          : await fetch("/api/entries", {
              method: "POST",
              headers: json,
              body: JSON.stringify(mode === "edit" ? { kind, id: item.id, action: "edit", body: text } : { kind, id: item.id, action: "withdraw", reason: text, enteredInError: inError }),
            });
    if (!res.ok) return setErr("That did not work. Please try again.");
    setMode(null);
    setText("");
    onDone();
  }

  async function showHistory() {
    setMode("history");
    const res = await fetch(`/api/entries?kind=${kind}&id=${encodeURIComponent(item.id)}`);
    if (res.ok) setHistory((await res.json()).history);
  }

  return (
    <div className="mt-2 space-y-2 text-xs">
      <div className="flex gap-3">
        {canEdit && (
          <button className="underline" onClick={() => { setMode("edit"); setText(kind === "delivery" ? (sencoNote ? item.summary.split(" — ").slice(1).join(" — ") : "") : item.summary); setWhy(""); }}>
            {sencoNote ? "Amend note" : "Edit"}
          </button>
        )}
        {canWithdraw && (
          <button className="underline" onClick={() => { setMode("withdraw"); setText(""); }}>
            {sencoNote ? "Remove note" : "Withdraw"}
          </button>
        )}
        {canHistory && (
          <button className="underline" onClick={() => void showHistory()}>
            History
          </button>
        )}
      </div>
      {(mode === "edit" || mode === "withdraw") && (
        <div className="flex flex-wrap items-end gap-2">
          <textarea
            className={`${field} min-h-12 flex-1`}
            maxLength={mode === "edit" ? 5000 : 500}
            placeholder={mode === "withdraw" ? "Why are you withdrawing this? (kept on record)" : kind === "delivery" ? "Corrected note (optional)" : ""}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {mode === "withdraw" && (
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={inError} onChange={(e) => setInError(e.target.checked)} /> Entered in error (wrong pupil, wrong date or a duplicate)
            </label>
          )}
          {mode === "edit" && kind === "delivery" && !sencoNote && (
            <>
              <select className={field} value={status} onChange={(e) => setStatus(e.target.value)}>
                {["DELIVERED", "PARTIAL", "MISSED", "CANCELLED", "ALTERED"].map((x) => (
                  <option key={x} value={x}>
                    {x.toLowerCase()}
                  </option>
                ))}
              </select>
              <input className={field} placeholder="What was wrong? (kept on record)" value={why} onChange={(e) => setWhy(e.target.value)} />
            </>
          )}
          <Button size="sm" disabled={kind === "delivery" && mode === "edit" && !sencoNote ? !why.trim() : !text.trim()} onClick={() => void submit()}>
            {mode === "edit" ? (kind === "delivery" ? "Save correction" : "Save (may go back for approval)") : "Withdraw"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setMode(null)}>
            Cancel
          </Button>
        </div>
      )}
      {mode === "history" && (
        <ul className="space-y-1 rounded-md border border-[var(--line)] p-2">
          {history.map((h) => (
            <li key={h.version}>
              <strong>v{h.version}</strong> · {new Date(h.editedAt).toLocaleString("en-GB")}
              {h.comment && <> · {h.comment}</>}
              <div className="whitespace-pre-wrap text-[var(--ink-muted)]">{h.snapshotJson.body ?? [h.snapshotJson.status, h.snapshotJson.note].filter(Boolean).join(" — ")}</div>
            </li>
          ))}
          {!history.length && <li>No earlier versions.</li>}
          <li>
            <button className="underline" onClick={() => setMode(null)}>
              Close
            </button>
          </li>
        </ul>
      )}
      {err && <p className="text-red-700">{err}</p>}
    </div>
  );
}
