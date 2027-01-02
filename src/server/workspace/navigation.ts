import "server-only";

import type { WorkspaceNavItems } from "@/components/shell/nav-groups";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { lodgingEnabled } from "@/server/lodging/flag";

/**
 * Subpages of each workspace section, filtered by the member's permissions and enabled
 * features. Tools keep their URLs; this only decides where each one is listed
 * (docs/04-UX-FLOWS.md, ADR-042). Pages re-check access themselves.
 */
export function workspaceNavigation(access: WorkspaceAccess): WorkspaceNavItems {
  const guests = hasCapability(access, "guests.manage");
  const plan = hasCapability(access, "plan.edit");

  return {
    // Home is a plain link (ADR-080): Home links Needs attention and the account menu links Shared
    // with you, so the menu doesn't list them; they still mark Home and name it in the trail.
    home: [
      { path: "plan/attention", label: "Needs attention", menu: false },
      {
        path: "shared",
        label: "Shared with you",
        description: "Review choices and comments your collaborators shared.",
        menu: false,
      },
    ],
    vendors: [
      {
        path: "vendors",
        label: "My team",
        description: "Who you’ve booked, what’s due and what’s still to choose.",
        exact: true,
        // Venue and vendor records, and the full "All saved" list, still live under /discover. They
        // belong to this section; a record page selects Venues or Vendors itself (RF-01B).
        sectionPaths: ["discover"],
      },
      {
        path: "discover/venues",
        label: "Venues",
        description: "Find saved venues by location, capacity and price.",
      },
      {
        path: "discover/vendors",
        label: "Vendors",
        description: "Track inquiries, contacts and proposals.",
      },
      {
        path: "discover/compare",
        label: "Compare",
        description: "Compare quotes against the same planning scenario.",
      },
      // Inspiration for the florist, décor and the rest of the team (ADR-080; was under Plan).
      {
        path: "design",
        label: "Mood boards",
        description: "Collect images, palettes and ideas.",
      },
    ],
    plan: [
      {
        path: "plan",
        label: "Checklist",
        description: "Track tasks, owners and deadlines.",
        exact: true,
        aliases: ["plan/tasks", "plan/review-dates"],
      },
      { path: "plan/events", label: "Events", description: "Organize each wedding event." },
      {
        path: "plan/day-of",
        label: "Wedding day",
        description: "Schedule activities, assign owners and check guests in.",
      },
    ],
    // Guests opens on its Dashboard (ADR-076, GC-6), which every member may read: counts only for
    // anyone who can't manage guests. Guest list holds private contact details (guests.manage); its
    // URL explains who to ask.
    guests: [
      {
        path: "guests/overview",
        label: "Dashboard",
        description: "Each event's list, links and replies, and who needs attention.",
      },
      ...(guests
        ? [
            {
              path: "guests",
              label: "Guest list",
              description: "Manage people and households.",
            },
            {
              path: "guests/invitations",
              label: "Invitations & replies",
              description:
                "Links for each event, replies, guest questions and the emails you approve.",
            },
          ]
        : []),
      ...(guests && plan
        ? [
            {
              path: "website",
              label: "Guest website",
              description: "Edit, preview and publish wedding details.",
            },
          ]
        : []),
      // Meals before Seating: meal counts come from the replies, and seating comes last (ADR-080).
      {
        path: "plan/meals",
        label: "Meals",
        description: "Browse meal choices and totals from your events.",
      },
      ...(hasCapability(access, "seating.manage")
        ? [
            {
              path: "seating",
              label: "Seating",
              description: "Browse seating charts from your events.",
            },
          ]
        : []),
      // Room blocks for guests, so it needs the guest list (ADR-080; was under Plan, URL unchanged
      // until VEN-3).
      ...(guests && lodgingEnabled()
        ? [
            {
              path: "plan/lodging",
              label: "Lodging",
              description: "Manage hotels and room blocks.",
            },
          ]
        : []),
    ],
    money: [
      // Money's landing is listed like the Guests Dashboard, so it is marked when open (ADR-080).
      {
        path: "money",
        label: "Overview",
        description: "Where you stand: the forecast, what's paid and what's due.",
        exact: true,
      },
      {
        path: "plan/budget",
        label: "Budget",
        description: "Track estimates, actual costs and event allocations.",
      },
      {
        path: "plan/budget/bookings",
        label: "Bookings & payments",
        description: "Track commitments, invoices, deposits and payment deadlines.",
      },
    ],
    share: hasCapability(access, "exports.create")
      ? [
          // Share opens onto its packages, so the menu doesn't list them again (ADR-080).
          {
            path: "plan/packages",
            label: "Packages",
            description: "Create recipient-specific PDFs and CSVs from the plan.",
            menu: false,
          },
        ]
      : [],
    settings: [
      {
        path: "settings/event",
        label: "Wedding details",
        description: "Set your date, location, guest target and budget.",
      },
      {
        path: "settings/planning-preferences",
        label: "Planning preferences",
        description: "Dates, regions, priorities, travel time and how venue ratings are weighted.",
      },
      {
        path: "settings/regions",
        label: "Regions",
        description: "Your own groupings for venues and vendors, like “Wine country”.",
      },
      {
        path: "settings/reading",
        label: "Reading files",
        description: "Let the app read vendor files and fill in what it finds.",
      },
      {
        path: "settings/forwarding",
        label: "Forwarding email",
        description: "Your wedding's own address for forwarding vendor emails into To check.",
      },
      {
        path: "settings/display",
        label: "Display",
        description: "Light or dark, and whether lists open as a table, list or grid.",
      },
      ...(hasCapability(access, "members.view")
        ? [
            {
              path: "settings/members",
              label: "People & access",
              description: "Invite collaborators and manage their permissions.",
            },
          ]
        : []),
    ],
  };
}
