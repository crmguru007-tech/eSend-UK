"use client";

import { useEffect, useRef, useState } from "react";

/**
 * W6: keep what someone is typing so a dropped connection or an accidental reload loses nothing.
 * Drafts live in this browser tab's session storage only (gone when the tab closes, and cleared on sign-out),
 * never in local storage, so nothing about a child is left on a shared computer (UK GDPR Art 32).
 * Saved every 30 seconds while typing, on leaving the box, and when the connection drops.
 */
const PREFIX = "esend-draft:";
const EVERY_MS = 30_000;

export function clearAllDrafts() {
  try {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith(PREFIX)) sessionStorage.removeItem(k);
  } catch {
    /* storage may be unavailable */
  }
}

export function useDraft(key: string, initial = "") {
  const storageKey = PREFIX + key;
  const [value, setValue] = useState(initial);
  const [restored, setRestored] = useState(false);
  const latest = useRef(value);
  latest.current = value;

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        setValue(saved);
        setRestored(true);
      }
    } catch {
      /* ignore */
    }
  }, [storageKey]);

  useEffect(() => {
    const save = () => {
      try {
        if (latest.current) sessionStorage.setItem(storageKey, latest.current);
        else sessionStorage.removeItem(storageKey);
      } catch {
        /* ignore */
      }
    };
    const t = setInterval(save, EVERY_MS);
    window.addEventListener("offline", save);
    window.addEventListener("pagehide", save);
    return () => {
      clearInterval(t);
      window.removeEventListener("offline", save);
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [storageKey]);

  const saveNow = () => {
    try {
      if (latest.current) sessionStorage.setItem(storageKey, latest.current);
    } catch {
      /* ignore */
    }
  };
  const clear = () => {
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    setValue("");
    setRestored(false);
  };
  return { value, setValue, saveNow, clear, restored };
}
