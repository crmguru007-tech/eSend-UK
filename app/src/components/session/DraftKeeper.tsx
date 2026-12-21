"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { afterChange, decodeDraft, draftKey, encodeDraft } from "@/lib/draft-keeper";

/** W6: keeps what is typed in any text box (see lib/draft-keeper.ts). Opt out with data-no-draft. */
export function DraftKeeper() {
  const path = usePathname();
  useEffect(() => {
    const watched = new Map<HTMLTextAreaElement, { key: string; last: string }>();
    const labelOf = (el: HTMLTextAreaElement) => el.name || el.id || el.getAttribute("aria-label") || el.placeholder || "text";
    const setNative = (el: HTMLTextAreaElement, v: string) => {
      // React keeps its own copy of a controlled value: use the native setter, then tell React.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const scan = () => {
      const boxes = [...document.querySelectorAll<HTMLTextAreaElement>("main textarea:not([data-no-draft])")];
      const seen = new Map<string, number>();
      for (const el of boxes) {
        if (watched.has(el) || el.readOnly || el.disabled) continue;
        const label = labelOf(el);
        const i = seen.get(label) ?? 0;
        seen.set(label, i + 1);
        const key = draftKey(path, label, i);
        let saved: string | null = null;
        try {
          saved = decodeDraft(sessionStorage.getItem(key));
        } catch {
          /* storage unavailable */
        }
        if (saved && !el.value) {
          setNative(el, saved);
          el.title = "Restored what you were typing before";
        }
        watched.set(el, { key, last: el.value });
      }
    };
    const tick = () => {
      for (const [el, w] of watched) {
        const mounted = el.isConnected;
        const action = afterChange(w.last, el.value, mounted);
        try {
          if (action === "forget") sessionStorage.removeItem(w.key);
          if (action === "save") sessionStorage.setItem(w.key, encodeDraft(el.value));
        } catch {
          /* storage full or unavailable */
        }
        if (!mounted) watched.delete(el);
        else w.last = el.value;
      }
    };
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    const onInput = (e: Event) => {
      if (e.target instanceof HTMLTextAreaElement && watched.has(e.target)) tick();
    };
    document.addEventListener("input", onInput);
    document.addEventListener("focusout", tick);
    window.addEventListener("offline", tick);
    window.addEventListener("pagehide", tick);
    const t = setInterval(tick, 5000);
    return () => {
      tick();
      mo.disconnect();
      clearInterval(t);
      document.removeEventListener("input", onInput);
      document.removeEventListener("focusout", tick);
      window.removeEventListener("offline", tick);
      window.removeEventListener("pagehide", tick);
    };
  }, [path]);
  return null;
}
