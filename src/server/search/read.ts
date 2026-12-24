import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SEARCH_FETCH_LIMIT,
  containsPattern,
  rankResults,
  type SearchKind,
  type SearchResult,
} from "@/domain/search";
import type { Database } from "@/server/db/database.types";

// Not marked server-only so the integration test can run these exact reads with a signed-in test
// client. App code reaches them only through the route at `app/[w]/search/route.ts`.

export type SearchScope = {
  workspaceId: string;
  /** Guests, households and events: only for members who manage guests. */
  guests: boolean;
};

/**
 * Names and titles that match `query`, per kind, best first. `supabase` is the member's own
 * signed-in client, so every read goes through their database session and row-level security
 * applies even if the checks here were wrong: a member who cannot read guests gets no guest rows
 * from the database. Selects id and the one name column
 * of each kind, never notes, contact details, dietary or access information or amounts.
 */
export async function searchWorkspace(
  supabase: SupabaseClient<Database>,
  query: string,
  scope: SearchScope,
): Promise<SearchResult[]> {
  const pattern = containsPattern(query);
  const { workspaceId } = scope;
  const base = `/app/${workspaceId}`;
  const fail = (what: string): never => {
    throw new Error(`Could not search ${what}`);
  };
  const result = (kind: SearchKind, id: string, title: string, href: string): SearchResult => ({
    kind,
    id,
    title,
    href,
  });

  const candidates = async (kind: "venue" | "vendor") => {
    const { data, error } = await supabase
      .from("candidates")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .eq("kind", kind)
      .is("archived_at", null)
      .ilike("name", pattern)
      .order("name")
      .limit(SEARCH_FETCH_LIMIT);
    if (error) return fail("venues and vendors");
    return data.map((c) => result(kind, c.id, c.name, `${base}/discover/${c.id}`));
  };

  const tasks = async () => {
    const { data, error } = await supabase
      .from("tasks")
      .select("id, title")
      .eq("wedding_id", workspaceId)
      .is("archived_at", null)
      .ilike("title", pattern)
      .order("title")
      .limit(SEARCH_FETCH_LIMIT);
    if (error) return fail("tasks");
    return data.map((t) => result("task", t.id, t.title, `${base}/plan/tasks/${t.id}`));
  };

  // A booking is found by the vendor's name; one with no vendor attached, by its own title.
  const bookings = async () => {
    const [byVendor, byTitle] = await Promise.all([
      supabase
        .from("commitments")
        .select("id, candidates!inner(name)")
        .eq("wedding_id", workspaceId)
        .eq("status", "active")
        .ilike("candidates.name", pattern)
        .limit(SEARCH_FETCH_LIMIT),
      supabase
        .from("commitments")
        .select("id, title")
        .eq("wedding_id", workspaceId)
        .eq("status", "active")
        .is("candidate_id", null)
        .ilike("title", pattern)
        .limit(SEARCH_FETCH_LIMIT),
    ]);
    if (byVendor.error || byTitle.error) return fail("bookings");
    const href = (id: string) => `${base}/plan/budget/bookings/${id}`;
    return [
      ...byVendor.data.flatMap((c) => {
        const vendor = Array.isArray(c.candidates) ? c.candidates[0] : c.candidates;
        return vendor ? [result("booking", c.id, vendor.name, href(c.id))] : [];
      }),
      ...byTitle.data.map((c) => result("booking", c.id, c.title, href(c.id))),
    ];
  };

  const events = async () => {
    const { data, error } = await supabase
      .from("events")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .ilike("name", pattern)
      .order("name")
      .limit(SEARCH_FETCH_LIMIT);
    if (error) return fail("events");
    return data.map((e) => result("event", e.id, e.name, `${base}/plan/events/${e.id}`));
  };

  const guests = async () => {
    const { data, error } = await supabase
      .from("guests")
      .select("id, full_name")
      .eq("wedding_id", workspaceId)
      .is("archived_at", null)
      .ilike("full_name", pattern)
      .order("full_name")
      .limit(SEARCH_FETCH_LIMIT);
    if (error) return fail("guests");
    return data.map((g) => result("guest", g.id, g.full_name, `${base}/guests/${g.id}`));
  };

  // A household has no page of its own, and the guest list's search reads guest names, not
  // household names. So its result opens the household's first guest (A to Z), whose page lists
  // the rest of the household. A household with no active guest has nowhere to go and is left out.
  const households = async () => {
    const { data, error } = await supabase
      .from("households")
      .select("id, name")
      .eq("wedding_id", workspaceId)
      .is("archived_at", null)
      .ilike("name", pattern)
      .order("name")
      .limit(SEARCH_FETCH_LIMIT);
    if (error) return fail("households");
    if (data.length === 0) return [];
    const members = await supabase
      .from("guests")
      .select("id, household_id")
      .eq("wedding_id", workspaceId)
      .is("archived_at", null)
      .in(
        "household_id",
        data.map((h) => h.id),
      )
      .order("full_name")
      .limit(5000);
    if (members.error) return fail("households");
    const first = new Map<string, string>();
    for (const g of members.data) {
      if (g.household_id && !first.has(g.household_id)) first.set(g.household_id, g.id);
    }
    return data.flatMap((h) => {
      const guestId = first.get(h.id);
      return guestId ? [result("household", h.id, h.name, `${base}/guests/${guestId}`)] : [];
    });
  };

  const groups = await Promise.all([
    candidates("venue"),
    candidates("vendor"),
    bookings(),
    tasks(),
    ...(scope.guests ? [events(), guests(), households()] : []),
  ]);
  return groups.flatMap((group) => rankResults(group, query));
}
