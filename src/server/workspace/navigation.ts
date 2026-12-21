import "server-only";

import type { WorkspaceNavItems } from "@/components/shell/nav-groups";
import { hasCapability, type WorkspaceAccess } from "@/server/auth/workspace-guard";
import { lodgingEnabled } from "@/server/lodging/flag";
import { guestEmailEnabled } from "@/server/rsvp/flags";

/**
 * Subpages of each workspace section, filtered by the member's permissions and enabled
 * features. Tools keep their URLs; this only decides where each one is listed
 * (docs/04-UX-FLOWS.md, ADR-042). Pages re-check access themselves.
 */
export function workspaceNavigation(access: WorkspaceAccess): WorkspaceNavItems {
  const guests = hasCapability(access, "guests.manage");
  const plan = hasCapability(access, "plan.edit");

  return {
    home: [
      { path: "plan/attention", label: "Needs attention" },
      {
        path: "shared",
        label: "Shared with you",
        description: "Review choices and comments your collaborators shared.",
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
      {
        path: "design",
        label: "Mood boards",
        description: "Collect images, palettes and ideas.",
      },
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
    // Guest list holds private contact details (guests.manage). Without it, the Guests section opens
    // on the first page left here (sectionsFor), and the Guest list URL explains who to ask.
    guests: [
      ...(guests
        ? [
            {
              path: "guests",
              label: "Guest list",
              description: "Manage people and households.",
            },
            {
              path: "guests/invitations",
              label: "Invitations & RSVPs",
              description:
                "Create event invitations, configure guest questions and follow replies.",
            },
          ]
        : []),
      ...(guests && guestEmailEnabled()
        ? [
            {
              path: "guests/messages",
              label: "Guest emails",
              description: "Review guest communications and delivery.",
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
      ...(hasCapability(access, "seating.manage")
        ? [
            {
              path: "seating",
              label: "Seating",
              description: "Browse seating charts from your events.",
            },
          ]
        : []),
      {
        path: "plan/meals",
        label: "Meals",
        description: "Browse meal choices and totals from your events.",
      },
    ],
    money: [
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
          {
            path: "plan/packages",
            label: "Packages",
            description: "Create recipient-specific PDFs and CSVs from the plan.",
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
