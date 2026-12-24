"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { SearchField } from "@/components/ui/search-field";
import { TrayButton, useTrayClose } from "@/components/ui/tray";
import {
  SEARCH_KIND_LABELS,
  addRecent,
  groupResults,
  isSearchKind,
  normalizeSearchQuery,
  parseRecents,
  recentsKey,
  type SearchKind,
  type SearchResult,
} from "@/domain/search";
import { cn } from "@/lib/cn";

type Answer =
  | { query: string; status: "done"; results: SearchResult[] }
  | { query: string; status: "wait" | "error" | "signed-out" };

const DEBOUNCE_MS = 200;

/** Results arrive from our own endpoint, but a malformed answer is dropped rather than rendered. */
function readResults(value: unknown): SearchResult[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): SearchResult[] => {
    if (typeof item !== "object" || item === null) return [];
    const { kind, id, title, href } = item as Record<string, unknown>;
    return isSearchKind(kind) &&
      typeof id === "string" &&
      typeof title === "string" &&
      typeof href === "string" &&
      href.startsWith("/app/")
      ? [{ kind, id, title, href }]
      : [];
  });
}

function loadRecents(workspaceId: string): SearchResult[] {
  try {
    return parseRecents(
      window.localStorage.getItem(recentsKey(workspaceId)),
      `/app/${workspaceId}`,
    );
  } catch {
    return [];
  }
}

function saveRecents(workspaceId: string, list: readonly SearchResult[]) {
  try {
    window.localStorage.setItem(recentsKey(workspaceId), JSON.stringify(list));
  } catch {
    // Storage can be full or switched off; recent items are a convenience.
  }
}

/** What the box says before anything is typed, from what this member may search. */
function hint(kinds: readonly SearchKind[]): string {
  const names = kinds.map((k) => SEARCH_KIND_LABELS[k].plural.toLowerCase());
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `Search ${list ?? "your wedding"} by name or title.`;
}

function SearchPanel({
  workspaceId,
  kinds,
}: {
  workspaceId: string;
  kinds: readonly SearchKind[];
}) {
  const router = useRouter();
  const close = useTrayClose();
  const uid = useId();
  const listId = `${uid}-results`;
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [recents, setRecents] = useState(() => loadRecents(workspaceId));
  const [activeKey, setActiveKey] = useState<string | null>(null);

  // What was typed, as the server will read it; null while it is too short to search.
  const query = normalizeSearchQuery(text);
  const current = answer !== null && answer.query === query ? answer : null;
  const loading = query !== null && current === null;

  useEffect(() => {
    if (query === null) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/app/${workspaceId}/search?${new URLSearchParams({ q: query })}`, {
        signal: controller.signal,
        headers: { accept: "application/json" },
        credentials: "same-origin",
      })
        .then(async (res): Promise<Answer> => {
          // A lapsed session is sent to sign-in, which is a page, not an answer.
          if (res.redirected || !res.headers.get("content-type")?.includes("application/json")) {
            return { query, status: "signed-out" };
          }
          if (res.status === 429) return { query, status: "wait" };
          if (!res.ok) return { query, status: "error" };
          const body: unknown = await res.json();
          const results =
            typeof body === "object" && body !== null
              ? readResults((body as { results?: unknown }).results)
              : [];
          return { query, status: "done", results };
        })
        .then(setAnswer)
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setAnswer({ query, status: "error" });
        });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, workspaceId]);

  const listed: SearchResult[] =
    query === null ? recents : current?.status === "done" ? current.results : [];
  const groups =
    query === null
      ? listed.length > 0
        ? [{ kind: "recent" as const, label: "Recent", results: listed }]
        : []
      : groupResults(listed);
  const flat = groups.flatMap((g) => g.results);
  const optionId = (r: SearchResult) => `${uid}-${r.kind}-${r.id}`;
  const keyOf = (r: SearchResult) => `${r.kind}:${r.id}`;
  const activeIndex = Math.max(
    0,
    flat.findIndex((r) => keyOf(r) === activeKey),
  );
  const active = flat[activeIndex];

  useEffect(() => {
    if (activeKey && active)
      document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" });
    // Only when the highlighted option changes, by key or pointer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  function choose(result: SearchResult) {
    const next = addRecent(recents, result);
    saveRecents(workspaceId, next);
    setRecents(next);
    close();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // A search box clears its text on Escape before anything else; here Escape closes, as in the
    // rest of the app, and the box's own clear button empties it.
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (flat.length === 0) return;
    const move = (to: number) => {
      event.preventDefault();
      const next = flat[(to + flat.length) % flat.length];
      if (next) setActiveKey(keyOf(next));
    };
    if (event.key === "ArrowDown") move(activeIndex + 1);
    else if (event.key === "ArrowUp") move(activeIndex - 1);
    else if (event.key === "Home" && event.ctrlKey) move(0);
    else if (event.key === "End" && event.ctrlKey) move(flat.length - 1);
    else if (event.key === "Enter" && active && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(active);
      router.push(active.href);
    }
  }

  const noMatches = current?.status === "done" && current.results.length === 0;
  const message = (() => {
    if (query === null) {
      if (text.trim() !== "") return "Type at least 2 letters to search.";
      return recents.length > 0 ? "" : hint(kinds);
    }
    if (loading) return "Searching…";
    if (current?.status === "wait") return "Searching too quickly. Try again in a moment.";
    if (current?.status === "error") return "Search isn’t available right now. Try again.";
    if (current?.status === "signed-out") return "Sign in again to search.";
    if (noMatches) return `No matches for “${query}”. Search reads names and titles only.`;
    return "";
  })();
  // Spoken once results are in; the list itself is not announced as it changes.
  const count =
    current?.status === "done" && current.results.length > 0
      ? `${current.results.length} ${current.results.length === 1 ? "result" : "results"}`
      : "";

  return (
    <div className="space-y-4">
      <SearchField
        label="Search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Search by name or title"
        maxLength={120}
        spellCheck={false}
        enterKeyHint="go"
        role="combobox"
        aria-expanded={flat.length > 0}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        {...(flat.length > 0 ? { "aria-controls": listId } : {})}
        {...(flat.length > 0 && active ? { "aria-activedescendant": optionId(active) } : {})}
      />
      <p
        role="status"
        className={cn("text-body-md text-ink-muted", message === "" && count === "" && "sr-only")}
      >
        {message || count}
      </p>
      {groups.length > 0 && (
        <div
          id={listId}
          role="listbox"
          aria-label={query === null ? "Recent items" : "Results"}
          className="-mx-2 space-y-4"
        >
          {groups.map((group) => {
            const headingId = `${uid}-h-${group.kind}`;
            return (
              <div key={group.kind} role="group" aria-labelledby={headingId}>
                <p id={headingId} className="px-2 pb-1 text-label-lg font-semibold text-ink-muted">
                  {group.label}
                </p>
                {group.results.map((result) => {
                  const selected = result === active;
                  return (
                    <Link
                      key={keyOf(result)}
                      id={optionId(result)}
                      href={result.href}
                      role="option"
                      aria-selected={selected}
                      tabIndex={-1}
                      onMouseMove={() => !selected && setActiveKey(keyOf(result))}
                      onClick={() => choose(result)}
                      className={cn(
                        "flex min-h-12 items-center justify-between gap-3 rounded-control px-2 py-2 text-body-md font-semibold text-ink",
                        selected ? "bg-selected-subtle" : "hover:bg-surface-sunken",
                      )}
                    >
                      <span className="min-w-0 truncate">{result.title}</span>
                      {group.kind === "recent" && (
                        <span className="shrink-0 text-body-sm font-normal text-ink-muted">
                          {SEARCH_KIND_LABELS[result.kind].singular}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
      <p aria-hidden="true" className="hidden text-body-sm text-ink-muted sm:block">
        ↑ ↓ to move · Enter to open · Esc to close
      </p>
    </div>
  );
}

/**
 * Search everything (RF-06D, decision D8): a button in the masthead, and ⌘K or Ctrl+K anywhere in
 * the workspace, open a tray that searches names and titles. The server decides what comes back
 * (`GET /app/<workspace>/search`); this only shows it. Recent items stay in this browser.
 */
export function WorkspaceSearch({
  workspaceId,
  kinds,
}: {
  workspaceId: string;
  kinds: readonly SearchKind[];
}) {
  const [wanted, setWanted] = useState(false);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "k"
      ) {
        // Also takes the browser's own shortcut for its search bar, as other apps' ⌘K does.
        event.preventDefault();
        setWanted(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <TrayButton
      title="Search"
      description="Names and titles across your wedding."
      isOpen={wanted}
      onClosed={() => setWanted(false)}
      initialFocus='input[role="combobox"]'
      trigger={(open) => (
        <button
          type="button"
          onClick={open}
          aria-label="Search everything"
          aria-keyshortcuts="Control+K Meta+K"
          title="Search everything (Ctrl+K or ⌘K)"
          data-testid="workspace-search-button"
          className="grid size-11 place-items-center rounded-full border border-border-control bg-surface text-ink shadow-ambient-sm transition-colors hover:bg-surface-sunken focus-visible:outline-offset-4"
        >
          <Search aria-hidden="true" className="size-5" strokeWidth={1.75} />
        </button>
      )}
    >
      <SearchPanel workspaceId={workspaceId} kinds={kinds} />
    </TrayButton>
  );
}
