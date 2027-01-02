import type { WorkspaceCrumb } from "./breadcrumb-trail";

/**
 * Sections of the sample workspace at /preview. They use the live menu's names, order and tool
 * labels (ADR-042, RD-03B) so the preview teaches the real vocabulary. The preview has one static
 * page per section and no tool pages. All paths are relative to the workspace.
 */
export type PhaseKey = "vendors" | "plan" | "guests" | "money" | "share";
export type NavGroupKey = "home" | PhaseKey | "settings";

export type NavTool = { name: string; description: string };

export type NavSection = {
  key: NavGroupKey;
  label: string;
  /** Where the section link opens. For a section that opens on one of its tools, that tool's path. */
  segment: string;
  /**
   * The section's overview page, when the section opens on a tool instead (RD-02A). The overview
   * keeps its URL and still counts as the section's landing; it is also the last resort when the
   * member may open none of the section's tools.
   */
  overview?: string;
};

export type NavGroup = NavSection & {
  summary: string;
  tools: readonly NavTool[];
};

export const navGroups: readonly NavGroup[] = [
  {
    key: "home",
    label: "Home",
    segment: "",
    summary: "Your next steps and an overview of the plan.",
    tools: [],
  },
  {
    key: "plan",
    label: "Plan",
    segment: "plan",
    summary: "Your checklist, events and the wedding day itself.",
    tools: [
      {
        name: "Checklist",
        description: "Track tasks, owners and deadlines that follow your date.",
      },
      { name: "Events", description: "Organize each wedding event." },
      {
        name: "Wedding day",
        description: "Schedule activities, assign owners and check guests in.",
      },
    ],
  },
  {
    key: "guests",
    label: "Guests",
    segment: "guests",
    summary: "Households, invitations, replies, meals, seating and lodging.",
    tools: [
      {
        name: "Dashboard",
        description: "Each event's list, links and replies, and who needs attention.",
      },
      { name: "Guest list", description: "People and households, with private details protected." },
      {
        name: "Invitations & replies",
        description: "Event-specific invitations guests answer without an account.",
      },
      { name: "Guest website", description: "Share only the details you choose to publish." },
      // Meals before Seating: meal counts come from the replies, and seating comes last (ADR-080).
      { name: "Meals", description: "Meal choices and totals from your events." },
      {
        name: "Seating",
        description: "Tables within capacity, with meal counts that stay current.",
      },
    ],
  },
  {
    key: "vendors",
    label: "Vendors",
    segment: "vendors",
    summary:
      "The team you've booked, the venues and vendors you've saved, fair comparisons and your mood boards.",
    tools: [
      { name: "My team", description: "Who you’ve booked, what’s due and what’s still to choose." },
      { name: "Venues", description: "Find saved venues by location, capacity and price." },
      { name: "Vendors", description: "Track inquiries, contacts and proposals." },
      {
        name: "Compare",
        description: "Compare quotes on the same guest count, with unknown costs kept visible.",
      },
      // Inspiration for the florist, décor and other choices (ADR-080).
      { name: "Mood boards", description: "Collect images, palettes and ideas." },
    ],
  },
  {
    key: "money",
    label: "Money",
    segment: "money",
    summary: "Estimates, bookings and payments, kept distinct.",
    tools: [
      { name: "Budget", description: "Track estimates, actual costs and event allocations." },
      {
        name: "Bookings & payments",
        description:
          "Commitments, invoices and payment deadlines. Recording a payment sends no money.",
      },
    ],
  },
  {
    key: "share",
    label: "Share",
    segment: "share",
    summary: "Hand the people helping you exactly what they need, and nothing more.",
    tools: [
      {
        name: "Packages",
        description: "Preview and create recipient-specific PDFs and CSVs from the plan.",
      },
    ],
  },
  {
    key: "settings",
    label: "Settings",
    segment: "settings",
    summary: "Wedding details, display and who can see what.",
    tools: [
      { name: "Wedding details", description: "Set your date, location, guest target and budget." },
      {
        name: "Planning preferences",
        description: "Dates, regions, priorities and how venue ratings are weighted.",
      },
      {
        name: "Reading files",
        description: "Let the app read vendor files and fill in what it finds.",
      },
      {
        name: "Forwarding email",
        description: "Forward vendor emails into To check from your own address.",
      },
      { name: "Display", description: "Choose how lists look: table, list or grid." },
      {
        name: "People & access",
        description: "Invite collaborators and manage their permissions.",
      },
    ],
  },
];

/**
 * The five workspace sections between Home and Settings, in menu order: Plan and Guests before
 * Vendors, because the guest list comes before venues (ADR-074). Plan and Vendors open on useful
 * work (Checklist, My team); Guests opens on its Dashboard, the overview every member may read
 * (ADR-076, GC-6); Money and Share open on their overviews. The tools
 * inside keep their own URLs (docs/04-UX-FLOWS.md, ADR-042, ADR-051).
 */
export const planningPhases = {
  plan: { key: "plan", label: "Plan", segment: "plan", overview: "plan/overview" },
  guests: {
    key: "guests",
    label: "Guests",
    segment: "guests/overview",
    overview: "guests/overview",
  },
  vendors: { key: "vendors", label: "Vendors", segment: "vendors" },
  money: { key: "money", label: "Money", segment: "money" },
  share: { key: "share", label: "Share", segment: "share" },
} satisfies Record<PhaseKey, NavSection>;

export const workspaceSections: readonly NavSection[] = [
  { key: "home", label: "Home", segment: "" },
  ...Object.values(planningPhases),
  { key: "settings", label: "Settings", segment: "settings" },
];

/**
 * The sections as one member sees them. A section that opens on a tool falls back to the first page
 * this member may open there, then to its overview, which explains what to ask for. Pure: the
 * listed items already reflect permissions and enabled features, and each page checks again.
 */
export function sectionsFor(
  items: WorkspaceNavItems,
  sections: readonly NavSection[] = workspaceSections,
): NavSection[] {
  return sections.map((section) => {
    if (!section.overview) return section;
    const pages = items[section.key] ?? [];
    if (pages.some(({ path }) => path === section.segment)) return section;
    return { ...section, segment: pages[0]?.path ?? section.overview };
  });
}

export function navHref(basePath: string, group: NavSection): string {
  return group.segment ? `${basePath}/${group.segment}` : basePath;
}

export function getNavGroup(key: NavGroupKey): NavGroup {
  const group = navGroups.find((candidate) => candidate.key === key);
  if (!group) throw new Error(`Unknown navigation group ${key}`);
  return group;
}

export type WorkspaceNavItem = {
  path: string;
  label: string;
  description?: string;
  exact?: boolean;
  /** Other path roots that select this page in the menu and add it to the trail. */
  aliases?: readonly string[];
  /**
   * Path roots that belong to this page's section without selecting it (the saved records and the
   * All saved list under My team's section). A page that names its own record (`NavRecord`) selects
   * Venues or Vendors; without that, only the section is marked.
   */
  sectionPaths?: readonly string[];
  /**
   * `false`: the page belongs to this section, so the section is marked and the trail names it, but
   * the sidebar and the phone chooser don't list it (ADR-080: Home's Needs attention and Shared with
   * you, which Home and the account menu already link; Share's Packages, which Share opens onto).
   * The page then gets a trail, like any page below the section.
   */
  menu?: false;
};

/** The pages a section's menu lists: every page except those marked `menu: false`. */
export function menuPages(pages: readonly WorkspaceNavItem[] | undefined): WorkspaceNavItem[] {
  return (pages ?? []).filter((page) => page.menu !== false);
}

/** What a page under a record tells the shell (RF-01B); see `NavRecord`. */
export type NavRecordInfo = {
  /** The menu page to mark as current, by its path (`discover/venues` for a venue's record). */
  item?: string | undefined;
  /** Replaces the label of a crumb by its route, for example an event's name for `plan/events/<id>`. */
  labels?: Readonly<Record<string, string>> | undefined;
};
export type WorkspaceNavItems = Partial<Record<NavGroupKey, readonly WorkspaceNavItem[]>>;

export function workspaceNavLocation(
  path: string,
  items: WorkspaceNavItems,
  sections: readonly NavSection[],
  record?: Pick<NavRecordInfo, "item">,
): { group: NavSection; item?: WorkspaceNavItem } | undefined {
  // A record page names the menu page it belongs to, when this member has it.
  if (record?.item) {
    for (const group of sections) {
      const named = items[group.key]?.find((entry) => entry.path === record.item);
      if (named) return { group, item: named };
    }
  }
  const overview = sections.find((section) => section.overview === path);
  if (overview) {
    // An overview listed as a page of its own (Guests › Dashboard) is marked current.
    const item = items[overview.key]?.find((entry) => entry.path === path);
    return item ? { group: overview, item } : { group: overview };
  }
  const landing = sections.find(({ segment }) => path === segment);
  if (landing) {
    // A section whose landing page is also listed as a subpage (Vendors › My team).
    const item = items[landing.key]?.find((entry) => entry.path === path);
    return item ? { group: landing, item } : { group: landing };
  }
  const grouped = sections.flatMap((group) =>
    (items[group.key] ?? []).flatMap((item) =>
      [item.path, ...(item.aliases ?? [])].map((prefix) => ({ group, item, prefix })),
    ),
  );
  const match = grouped
    .filter(
      ({ item, prefix }) =>
        path === prefix || ((!item.exact || prefix !== item.path) && path.startsWith(prefix + "/")),
    )
    .sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (match) return match;
  const section = sections.find(({ key }) =>
    (items[key] ?? []).some((item) =>
      item.sectionPaths?.some((prefix) => path === prefix || path.startsWith(prefix + "/")),
    ),
  );
  if (section) return { group: section };
  // A page this member can't open from the menu, such as the Guest list for a viewer, still
  // belongs to the section whose overview shares its root.
  const owner = sections.find(({ overview }) => {
    const root = overview?.split("/")[0];
    return root !== undefined && (path === root || path.startsWith(root + "/"));
  });
  return owner ? { group: owner } : undefined;
}

/**
 * `section`: the page is one tool of the record before it (an event's Seating, Meals…), reached by
 * that record's own section switcher, so a phone's short back link skips the record and goes to its
 * list (RD-05E).
 */
const detailRoutes: readonly { match: RegExp; label: string; section?: true }[] = [
  { match: /^discover$/, label: "All saved" },
  { match: /^discover\/new$/, label: "Save a venue or vendor" },
  { match: /^discover\/import$/, label: "Import venues and vendors" },
  { match: /^discover\/to-check$/, label: "To check" },
  { match: /^discover\/to-check\/[^/]+$/, label: "Enter from this file" },
  // The "New look" prototype of To check (sample files; see docs/16-IMPLEMENTATION-STATUS.md).
  { match: /^discover\/new-look$/, label: "New look (prototype)" },
  { match: /^discover\/new-look\/[^/]+$/, label: "Look it over" },
  {
    match:
      /^discover\/(?!compare$|venues$|vendors$|destinations$|import$|to-check$|new-look$)[^/]+$/,
    label: "Venue or vendor",
  },
  { match: /^discover\/[^/]+\/book$/, label: "Record a booking" },
  { match: /^discover\/[^/]+\/quotes\/new$/, label: "New quote" },
  { match: /^discover\/[^/]+\/quotes\/[^/]+$/, label: "Quote details" },
  { match: /^discover\/(venues|vendors)\/compare$/, label: "Side by side" },
  { match: /^discover\/compare\/new$/, label: "New comparison" },
  { match: /^discover\/compare\/[^/]+$/, label: "Comparison details" },
  { match: /^(plan|guests)\/overview$/, label: "Overview" },
  { match: /^plan\/tasks\/[^/]+$/, label: "Task details" },
  { match: /^plan\/review-dates$/, label: "Review dates" },
  { match: /^plan\/events\/[^/]+\/guests$/, label: "Event guest list", section: true },
  { match: /^plan\/events\/[^/]+$/, label: "Event details" },
  { match: /^plan\/events\/[^/]+\/shuttles$/, label: "Shuttles", section: true },
  { match: /^plan\/events\/[^/]+\/meals$/, label: "Meal plan", section: true },
  { match: /^plan\/events\/[^/]+\/vendors$/, label: "Vendors", section: true },
  { match: /^plan\/events\/[^/]+\/agenda$/, label: "Agenda", section: true },
  { match: /^plan\/events\/[^/]+\/budget$/, label: "Budget", section: true },
  { match: /^plan\/day-of\/agenda$/, label: "Master agenda" },
  { match: /^plan\/day-of\/(?!agenda$)[^/]+$/, label: "Event timeline" },
  { match: /^plan\/day-of\/[^/]+\/check-in$/, label: "Check-in" },
  { match: /^plan\/day-of\/[^/]+\/handoff$/, label: "Handoff" },
  { match: /^plan\/budget\/bookings\/[^/]+$/, label: "Booking details" },
  { match: /^plan\/budget\/bookings\/[^/]+\/amend$/, label: "Amend booking" },
  { match: /^plan\/packages\/new$/, label: "New package" },
  { match: /^plan\/packages\/[^/]+$/, label: "Package details" },
  // For a member whose menu doesn't list it: the Guest list sits under the Dashboard (GC-6).
  { match: /^guests$/, label: "Guest list" },
  { match: /^guests\/import$/, label: "Import guests" },
  { match: /^guests\/invitations\/bulk$/, label: "Prepare invitations" },
  { match: /^guests\/invitations\/share$/, label: "Share by hand" },
  { match: /^guests\/invitations\/send$/, label: "Send invitations" },
  { match: /^guests\/(?!invitations$|messages$|overview$)[^/]+$/, label: "Guest details" },
  { match: /^plan\/events\/[^/]+\/seating$/, label: "Seating plan", section: true },
  { match: /^plan\/events\/[^/]+\/seating\/versions\/[^/]+$/, label: "Saved version" },
  { match: /^design\/[^/]+$/, label: "Mood board" },
  { match: /^website\/preview$/, label: "Website preview" },
];

export function workspaceCrumbs(
  path: string,
  items: WorkspaceNavItems,
  sections: readonly NavSection[],
  record?: NavRecordInfo,
): WorkspaceCrumb[] {
  if (!path) return [];
  const location = workspaceNavLocation(path, items, sections, record);
  const group = location?.group ?? sections.find(({ segment }) => path.startsWith(segment + "/"));
  if (!group) return [];

  const crumbs: WorkspaceCrumb[] = [{ path: "", label: "Home" }];
  if (group.segment) crumbs.push({ path: group.segment, label: group.label });
  if (path === group.segment) return crumbs;
  if (
    location?.item &&
    location.item.path !== group.segment &&
    location.item.aliases?.some((prefix) => path === prefix || path.startsWith(prefix + "/"))
  ) {
    crumbs.push(location.item);
  }
  const segments = path.split("/");
  for (let count = 1; count <= segments.length; count++) {
    const current = segments.slice(0, count).join("/");
    if (current === group.segment) continue;
    // All saved is a sibling of the specialist directories, not their parent; so is the Guest list
    // to the Dashboard and Invitations & replies (GC-6), though it is the parent of a guest's page.
    if (current === "discover" && current !== path) continue;
    if (current === "guests" && /^guests\/(overview|invitations|messages)(\/|$)/.test(path))
      continue;
    const listed = items[group.key]?.find(
      (item) => item.path === current && (!item.exact || current === path),
    );
    const detail = listed ? undefined : detailRoutes.find(({ match }) => match.test(current));
    // A record's own name beats the generic label ("Event details" becomes "Reception").
    const label = record?.labels?.[current] ?? listed?.label ?? detail?.label;
    if (label) crumbs.push({ path: current, label, ...(detail?.section && { section: true }) });
  }
  return crumbs;
}

/**
 * The trail for a page opened from one of the `back` origins (RD-03C, ADR-080): Home, the origin,
 * then the page. An event's pages keep the event and the open tool after the origin ("Home ›
 * Seating › Reception › Seating plan"), so a phone's short link still returns to the origin.
 */
export function originCrumbs(
  crumbs: readonly WorkspaceCrumb[],
  origin: { path: string; label: string },
): WorkspaceCrumb[] {
  if (crumbs.length < 2) return [...crumbs];
  const event = crumbs.findIndex(({ path }) => /^plan\/events\/[^/]+$/.test(path));
  const last = crumbs[crumbs.length - 1]!;
  // Without an event, only the page itself: the origin is its way up.
  const rest = event > 0 ? crumbs.slice(event) : [{ path: last.path, label: last.label }];
  return [crumbs[0]!, { path: origin.path, label: origin.label }, ...rest];
}
