"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
  CELEBRATIONS_STORAGE_KEY,
  parseCelebrationsEnabled,
} from "@/domain/celebrations/celebrations";

/**
 * Whether celebrations show, kept in this browser like the theme (RF-05D, D7). Reads and writes are
 * guarded because storage can be blocked; celebrations then stay on for the page.
 */
const CHANGE_EVENT = "wg-celebrations-change";

function read(): boolean {
  try {
    return parseCelebrationsEnabled(window.localStorage.getItem(CELEBRATIONS_STORAGE_KEY));
  } catch {
    return true;
  }
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === CELEBRATIONS_STORAGE_KEY) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useCelebrationsEnabled(): {
  enabled: boolean;
  setEnabled: (next: boolean) => void;
} {
  const enabled = useSyncExternalStore(subscribe, read, () => true);
  const setEnabled = useCallback((next: boolean) => {
    try {
      if (next) window.localStorage.removeItem(CELEBRATIONS_STORAGE_KEY);
      else window.localStorage.setItem(CELEBRATIONS_STORAGE_KEY, "off");
    } catch {
      // Not saved (private window or blocked storage); it still applies to this page.
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return { enabled, setEnabled };
}
