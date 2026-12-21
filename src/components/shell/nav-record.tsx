"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { NavRecordInfo } from "./nav-groups";

type Registry = {
  record: NavRecordInfo;
  set: (record: NavRecordInfo) => void;
};

const NavRecordContext = createContext<Registry>({ record: {}, set: () => undefined });

/**
 * Lives in the shell, above the menus and the page. A page that knows which record it shows tells the
 * menus through `NavRecord`, so the sidebar and bottom bar mark Venues or Vendors for a record (the
 * path alone cannot say which) and the trail can name an event (RF-01B).
 */
export function NavRecordProvider({ children }: { children: ReactNode }) {
  const [record, set] = useState<NavRecordInfo>({});
  const value = useMemo(() => ({ record, set }), [record]);
  return <NavRecordContext value={value}>{children}</NavRecordContext>;
}

export function useNavRecord(): NavRecordInfo {
  return useContext(NavRecordContext).record;
}

/**
 * Renders nothing. While this page is open, the shell marks `item` as the current menu page and uses
 * `labels` for crumbs by route. Before the page hydrates, and without scripts, the shell falls back
 * to the path alone: the section is marked and the trail uses its generic labels. Cleared when the
 * page is left.
 */
export function NavRecord({ item, labels }: NavRecordInfo) {
  const { set } = useContext(NavRecordContext);
  // A stable key, so a fresh `labels` object on each render does not loop.
  const labelsKey = labels ? JSON.stringify(Object.entries(labels)) : "";
  useLayoutEffect(() => {
    set({
      item,
      labels: labelsKey
        ? Object.fromEntries(JSON.parse(labelsKey) as [string, string][])
        : undefined,
    });
    return () => set({});
  }, [item, labelsKey, set]);
  return null;
}
