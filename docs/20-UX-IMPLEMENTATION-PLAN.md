# Workspace redesign implementation plan

This is the build brief for the December 2026 UX review. All tickets start as planned. Look up actual progress in the [implementation ledger](16-IMPLEMENTATION-STATUS.md). The [backlog](14-BACKLOG.md#workspace-redesign) owns scope, [ADR-051](15-DECISIONS.md#adr-051) records the direction, and [the roadmap](02-ROADMAP.md) still governs release.

## Start the next conversation

Open the same working tree with one writer. The review included uncommitted FLOW work on `day-of-checkin-and-e2e-speed`. A fresh checkout of the last commit alone can omit both the work being reviewed and these instructions. Check the current branch, status and recent changes first. If a prerequisite has moved, locate its current equivalent before editing.

> Implement RD-01A only from docs/20-UX-IMPLEMENTATION-PLAN.md. Follow AGENTS.md and ADR-051. Check the current FLOW-6 behavior and preserve existing changes. Reproduce the unresolved cancellation case with synthetic data, fix the presentation across affected summaries and previews, and add regression coverage. Keep forecast math, stored data, permissions and existing snapshots intact. Verify on mobile and desktop, record actual results and the next ticket in docs/16-IMPLEMENTATION-STATUS.md, then stop without committing or deploying.

For later sessions, name the next unfinished ticket and use its own brief in place of the cancellation instructions. The separate FLOW-1 and FLOW-6 financial review remains due before merge. VEN-3 remains a separate product ticket. The redesign does not turn on integrations, move data, expand access or authorize new booking, messaging or publishing behavior.

## Build order

Each ID below is one reviewable change. Work left to right. Each ticket assumes the preceding work in this sequence unless the ledger shows an equivalent already exists. The numbers group related surfaces. The four reference screens deliberately cross those groups.

| Pass | Order | What to verify before continuing |
|---|---|---|
| Correctness and shared controls | [RD-01A](#rd-01a-separate-an-unknown-cancellation-from-a-bill) → [RD-01B](#rd-01b-clear-covered-controls) → [RD-01C](#rd-01c-prove-the-three-dot-menu-on-a-guest) → [RD-01D](#rd-01d-make-the-collection-toolbar-reusable) → [RD-01E](#rd-01e-short-edits-and-disclosure) | Financial truth, touch access, a real menu and collection, and a short edit work at phone and desktop sizes. |
| Navigation | [RD-02A](#rd-02a-open-each-section-at-useful-work) → [RD-02B](#rd-02b-show-selection-actions-only-when-needed) | Deep links, role fallback and selected actions work across the shell. |
| Four reference screens | [RD-03A](#rd-03a-home-reference-screen) → [RD-05A](#rd-05a-guest-list-reference-screen) → [RD-04A](#rd-04a-venue-detail-reference-screen) → [RD-06A](#rd-06a-booking-detail-reference-screen) | Review Home, Guest list, Venue detail and Booking detail together before reusing their layouts. |
| Entry and planning | [RD-03B](#rd-03b-public-entry-onboarding-and-sample) → [RD-03C](#rd-03c-checklist-reminders-and-reviewed-dates) | A new member can start, find the next task and review date changes. |
| Vendor decisions | [RD-04B](#rd-04b-my-team-directories-and-quick-entry) → [RD-04C](#rd-04c-comparison-quote-evidence-and-choice) | Save, compare and choose while preserving the evidence behind the decision. |
| Guests and events | [RD-05B](#rd-05b-households-import-and-the-event-roster) → [RD-05C](#rd-05c-invitations-and-guest-communications) → [RD-05D](#rd-05d-accountless-rsvp) → [RD-05E](#rd-05e-compact-event-workspace) → [RD-05F](#rd-05f-seating-and-meal-counts) → [RD-05G](#rd-05g-wedding-day-and-logistics) | Trace one household from import through reply, seating and the day itself. |
| Money | [RD-06B](#rd-06b-record-a-booking) → [RD-06C](#rd-06c-money-overview-costs-and-booking-changes) | Trace a booking, costs, payment and correction through the budget. |
| Publishing, collaboration and release checks | [RD-07A](#rd-07a-guest-website) → [RD-07B](#rd-07b-packages-and-coordinator-handoffs) → [RD-07C](#rd-07c-mood-boards-and-incoming-feedback) → [RD-07D](#rd-07d-settings-and-membership) → [RD-07E](#rd-07e-end-to-end-check-and-handoff) | Check what each recipient sees and complete the cross-workspace regression pass. |

## How to deliver one ticket

1. Read [design](03-DESIGN.md#workspace-design-standard), [flows and action placements](04-UX-FLOWS.md#target-flows), [copy](18-UX-COPY-AND-DEMO.md#workspace-action-labels) and [acceptance checks](12-TESTING.md#redesign-acceptance-checks). Trace the actual route, data loader, permissions, flags and tests. Reproduce the problem with synthetic data before changing it.
2. Reuse the smallest existing component or domain projection that can solve it. Start with the named consumer. Check other callers of a shared change. Preserve URLs and server actions. If the slice needs new persistence or a change to financial or authorization rules, document that dependency separately before expanding scope.
3. Add the regression test with the change. Inspect before and after at the same sizes and fixture state. Record coverage, gaps, touched paths, results, flags and the next ID in the ledger. Keep this plan as the specification. Never mark a whole group done from its pilot.
4. After the four reference screens, compare their narrow and wide screenshots together. Check heading height, first useful content, location of the next action, menu order, focus and return paths. Correct shared inconsistencies before the wider rollout. This is a verification step within RD-06A.

**Reading the tickets.** Workspace paths such as `plan/budget` refer to page directories under `src/app/app/[w]/`. Other source paths are relative to `src/`. Test names such as `ledger` refer to `tests/e2e/ledger.spec.ts`. Extend relevant cases and the shared responsive and accessibility suites. The named specs are starting points, not a claim of coverage.

**Review evidence.** In the reviewed 320px layout, floating Quick add intercepted the center of Filters on Guests and Venues, and the landing header crowded Sign in. At 390px, Home placed Next up around 1,981px down and the seating panel began near 872px. The website draft reached about 6,317px in one example. These are observations from the review fixture. Reproduce on the current branch and measure useful content and working actions rather than matching old page heights. The December 16 FLOW-6 ledger also reports two lint warnings in invitations and three Chromium failures involving `/vendors` in `navigation`, `onboarding` and `venue-scorecard`. Recheck them and distinguish pre-existing failures from regressions. Do not suppress assertions.

## RD-01 · Correctness and shared controls

### RD-01A Separate an unknown cancellation from a bill

**Reproduce.** Record a synthetic booking, cancel with the final amount unknown and compare the cancellation preview, closed booking, Bookings & payments, Money, Budget and a permitted new budget package. Include a workspace where this is the only booking and nothing has been paid. Inspect applicable Home, reminder and event totals too.

**Trace.** Start with `domain/ledger/cancellation.ts`, `domain/budget/summary.ts` and `server/budget/view.ts`. Follow `keptMinor` and `stillToPayMinor` to `features/ledger/close-forms.tsx`, `features/workspace/phase-overview.tsx`, `plan/budget`, `plan/budget/bookings` and its detail, plus `domain/packages/sections.ts`. The existing fallback can retain the full contract and produce a positive difference even while the amount is unknown. The list sums that difference. The budget empty state can overlook the retained amount.

**Build.** Reuse the known/unknown signal to derive confirmed obligations and amounts held in forecast separately. Share the distinction across readers. Show “Cancellation amount not confirmed” beside the retained amount and a path to the booking. Avoid false “Nothing booked or paid yet”, paid-in-full, signed, overdue or refund claims. Keep confirmed subtotals visible in mixed lists. Apply the same labels to newly rendered authorized previews and packages without expanding their fields. Preserve historical snapshots, recorded payments, allocations, forecast totals and write paths. No new settlement editor, migration or RPC change.

| Synthetic case | Required result |
|---|---|
| $10,000 contract, unknown settlement, $0 or $4,000 paid | Keep the $10,000 booking contribution once in forecast. Show actual net paid. Neither $10,000 nor $6,000 is a confirmed bill. No invented refund or future installment. |
| Final amount $1,000, paid $4,000 | Show $3,000 expected back until a refund is recorded. |
| Confirmed zero, paid $0 or $4,000 | Distinguish a known zero from unknown. Only the paid case expects a refund. |
| Confirmed $2,000, paid $500, plus an unknown cancellation and an active $800 balance | Show $2,300 confirmed outstanding and the separate unresolved amount. Do not net unrelated refunds against it. |
| Entered by mistake or superseded | Preserve history. Exclude the obsolete amount from current totals. |

**Verify.** Extend `domain/ledger/cancellation.test.ts`, budget and package projection tests plus `ledger`, `budget` and `packages` where affected. Compare list and detail to the same fixture before and after refresh. Check a restricted role and avoid disclosing any new financial detail. Follow [money rules](07-DOMAIN-RULES.md#money-definitions) and [export rules](11-EXPORTS-AND-OPERATIONS.md).

### RD-01B Clear covered controls

Move the floating Quick add into reserved masthead space in `components/shell/workspace-shell.tsx` and `features/workspace/quick-add-menu.tsx`. Use the compact `components/shell/hallmark.tsx` on `app/page.tsx` where needed. Keep the wedding Home link, Settings and permitted add choices reachable. Account for the bottom bar and safe area. Verify actual center taps on Sign in, Guests and Venues Filters and the last row at 320px. Check Escape, outside dismissal, to-do context, missing cost category and a viewer with no add permission. Start with `navigation`, `responsive` and `trays`.

### RD-01C Prove the three-dot menu on a guest

Inspect `components/ui/menu-button.tsx`, `components/ui/tray.tsx` and `features/guests/guest-row-menu.tsx`. The guest row already has a three-dot menu for Edit and Delete. Reuse it to prove the [menu contract](03-DESIGN.md#three-dot-menus-and-trays) across phone and desktop layouts. Keep the name link and reply status visible. Group authorized edits and isolate removal last. Test the last row, a long name, read-only access, keyboard and touch, a menu opening an edit, a cancelled removal and focus after a successful removal. Avoid nested dialogs and row click-through. Extend `guests`, `keyboard` and `trays`.

### RD-01D Make the collection toolbar reusable

Use Guests as the first consumer of `components/shell/workspace-page-heading.tsx` and `components/ui/` search, filter, collection and view controls. Combine Table, List and Grid under View. Keep applied criteria removable, preserve supported sort and scope, and distinguish no records from no matches. Follow `domain/display/view.ts` and `server/display/view.ts` for `?layout=` → saved default → usual layout. Preserve `?view=` for archive state. The reviewed Display page offers appearance and default layout. Verify the older spacing reference in ADR-038 against the working tree. Reuse any existing control, otherwise introduce Comfortable and Compact for this visit, defaulting to Comfortable. Preserve the saved layout and target sizes. Check back, refresh, non-scripted fallback and all layouts with `list-views`, `empty-states` and `guests`.

### RD-01E Short edits and disclosure

Use one existing guest edit to exercise `components/ui/tray.tsx`, `form-error-focus.tsx`, `toast.tsx` and `impact-preview.tsx`. Put required fields first and give optional sections a summary. Test pristine close, dirty cancel, server failure, invalid collapsed fields, duplicate submit and success. Preserve entered values, reveal and focus the first error, keep Save reachable above the phone keyboard and announce the result once. Check the separate household save boundary in `guests`, `trays` and `keyboard`.

## RD-02 · Navigation and selection

### RD-02A Open each section at useful work

Trace `components/shell/nav-groups.ts`, `workspace-nav.tsx`, `breadcrumb-trail.tsx`, `server/workspace/navigation.ts` and `features/workspace/phase-overview.tsx`. Apply the [destination map](04-UX-FLOWS.md#navigation-and-return-paths). Link Plan to Checklist and Guests to Guest list where authorized. Preserve direct overview URLs, calendar download, anchors and old redirects. Keep My team first. Use one control per level and a safe parent link for direct entry. Verify the five bottom destinations, sidebar, current item, Back, a restricted role, disabled features and a wedding switch with `navigation`, `membership` and `grants`. Reconcile obsolete vendor expectations against the real route contract.

### RD-02B Show selection actions only when needed

Start in `features/discover/candidate-selection.tsx` and `bulk-actions.tsx`. Keep selectors visible but remove the empty sticky bar. One pick shows the count and minimum, two to four enable Compare, and larger sets retain eligible bulk actions and explain the limit. Keep Clear and the hidden-by-filter count visible. Bound the bar above navigation without covering the last row. Test zero, one, two, four, five, the existing bulk maximum, a filter change and cancellation of a preview. Mixed All saved stays outside comparison. Use `side-by-side` and `bulk-edit`.

## RD-03 · Home, entry and planning

### RD-03A Home reference screen

Start with the workspace root `app/app/[w]/page.tsx`, `features/home/dashboard-overview.tsx`, `journey-strip.tsx` and `domain/home/journey.ts`. Compress progress above Next up and combine duplicate suggestions by record and action. Use the [reference screen priority](04-UX-FLOWS.md#four-reference-screens). Keep one lead action, up to two follow-ups and a link to all issues. Use a supporting rail on wide screens. Verify overdue and unknown amounts, a dismissed suggestion, a wedding without a date, a restricted member and an empty workspace. No automatic task completion. Run `home`, `attention` and `reply-strip`. Apply the first-screen checks in the testing guide.

### RD-03B Public entry, onboarding and sample

Trace `app/page.tsx`, `app/(auth)`, `app/invite`, `app/app/page.tsx`, `app/app/onboarding` and `features/preview`. Keep Start planning and Sign in obvious. Preserve invitation destination, workspace choice and role context. Show essentials first, group optional details under “Add what you know”, and retain existing validation, currency and time zone confirmation. Align sample navigation labels with live destinations while keeping synthetic data isolated. Verify sign-in errors, optional unknowns, invitation expiry, retry without duplicate weddings and no live writes from preview with `smoke`, `onboarding` and `membership`.

### RD-03C Checklist, reminders and reviewed dates

Use `plan`, `plan/tasks/[taskId]`, `plan/attention`, `plan/review-dates` and `features/plan`. Show task title, completion, owner and due date in compact rows. Use a short edit for details and preserve linked records. Take a reminder to its source and return to the same filter. Keep suggested completion manual. Preview flexible date changes separately from fixed deadlines. Test undo where supported, no date, dismissed reminders, recurrence of a real issue and stale previews with `checklist`, `task-links` and `attention`.

## RD-04 · Venues and vendors

### RD-04A Venue detail reference screen

Use `discover/[candidateId]`, `features/discover/candidate-actions.tsx`, `features/venues` and `components/ui/section-tabs.tsx`. Keep full photography on Overview and a compact identity, stage, warning and next action elsewhere. Group Fit destinations with a named chooser and keep direct URLs. Audit every prior tab, including vendor-only and venue-only differences, for a reachable equivalent. Test a long name, missing photo, expired hold, capacity conflict, edit, notes and Back to filtered results with `record-layout`, `availability` and `venue-scorecard`.

### RD-04B My team, directories and quick entry

Apply RD-01D and RD-02B to `vendors`, `discover`, `discover/venues` and `discover/vendors`. Start in `features/discover/candidate-directory.tsx`, `candidate-row.tsx` and `candidate-form.tsx`. Lead My team with coverage gaps, chosen and booked state. Preserve quick entry and reveal extra details on demand. Keep favorite, selection and name independently operable in every layout. Test filters, regions, a repeated name, photo fallback, adding from an empty list and previewing a bulk change with `my-team`, `discover`, `needs` and `bulk-edit`.

### RD-04C Comparison, quote evidence and choice

Use both quick comparison routes, `discover/compare`, `discover/[candidateId]/quotes` and `features/compare`. Keep quick comparison read-only. Retain event, currency, count, evidence, exclusions, incomplete charges, hard limits and explainable scoring when comparing quotes. Use stacked options on phones and a matrix with row labels on desktop. Separate preferred quote, chosen vendor and recorded booking. Verify mismatched scopes, unknown prices, tied options, capacity failure and Back to the selection with `side-by-side`, `compare`, `comparison-count`, `included-compare`, `quotes` and `choose`.

## RD-05 · Guests, invitations and events

### RD-05A Guest list reference screen

Build on the guest pilots in `guests`, `guests/[guestId]` and `features/guests/guest-filters.tsx`. Prioritize names, household context, event scope and relevant reply exceptions. Put import and download in page actions while keeping import visible for a new list. Keep protected notes in authorized detail. Verify the first-screen row targets, filtered return, archived guests, missing meal, multiple events and no guest permission with `guests`, `guest-replies` and `list-views`.

### RD-05B Households, import and the event roster

Use `features/guests/guest-forms.tsx`, `import-wizard.tsx`, `consequences-panel.tsx`, `guests/import` and the event `guests` page. Label separate household saves. Keep mapping, validation and duplicate review on a dedicated import path. Show which people and event will change. Distinguish event removal from wedding removal and preview affected seats, meals and snapshots. Check draft retention, invalid rows, a repeated import attempt, plus-one removal and totals-only access with `guests`, `guest-consequences` and `plus-one-removal`.

### RD-05C Invitations and guest communications

Use `guests/invitations`, `guests/messages` and `features/guests/message-controls.tsx`. Show event, eligible recipients, reply progress, deadline and delivery state together. Separate configuring questions, creating a link, copying and sending. Keep revocation explicit. Check unconfigured delivery, manual copy, expired links, duplicate submission and a restricted role with `rsvp-form-builder`, `guest-emails` and `delivery`. Use a test sink only.

### RD-05D Accountless RSVP

Trace `app/rsvp` and `app/w/[slug]/invite`. Keep the event and person clear through conditional steps, review, submit, correction and confirmation. Suppress inapplicable questions and preserve valid answers on Back or validation failure. Test one guest, a mixed household across events, decline, conditional plus-one, deadline in the event zone, revoked token and retry. Check isolation with real authorization tests and `rsvp`, `rsvp-stepper`, `party-rsvp`, `reply-by-zone` and `rsvp-details`. Never save real tokens in screenshots or logs.

### RD-05E Compact event workspace

Start in `plan/events` and `plan/events/[eventId]/layout.tsx`. Keep event choice, active tool, time, attendance and urgent conflicts visible. Collapse other facts with a summary. Replace clipped mobile tabs with a labeled chooser and preserve child routes, tool choice and Back. Exercise Venue, Vendors, Guests, Meals, Seating, Agenda, Budget and enabled Shuttles. Test totals-only access, missing location, a venue change preview, a blocked tool and time zone changes with `events`, `event-location`, `event-vendors` and `event-time-zone`.

### RD-05F Seating and meal counts

Use `seating`, `plan/meals`, event `seating` and `meals`, and `features/seating`. Start with the queue and table choice on phones. Pair queue and plan on desktop. Keep keyboard assignment alongside drag, capacity warnings, tentative state, version history and stale indicators. Distinguish live meal counts from a locked guarantee. Test full tables, declined guests, reassignment, stale versions and mismatched totals with `seating`, `catering-guarantee` and `guest-consequences`.

### RD-05G Wedding day and logistics

Use `plan/day-of`, the event agenda, `features/timeline`, `features/checkin`, `features/shuttles` and `features/lodging`. Reuse one agenda from both entries. Put current timing and check-in search first, with a clear recorded state. Keep attendance separate from replies. Show transport or lodging only where enabled and retain their existing placement until VEN-3 changes it. Check narrow phones, repeated check-in, no results, denied access and feature-off navigation with `day-of`, `checkin`, `shuttles` and `lodging`.

## RD-06 · Booking and money

### RD-06A Booking detail reference screen

Use `plan/budget/bookings/[commitmentId]` and `features/ledger`. Lead with status, next installment and the next permitted action. Show the agreement, net paid and confirmed balance together. For a cancellation, use RD-01A and make review of recorded terms easy to find. Group invoices, refunds, schedule and history under labeled sections. Place amendment, cancellation and mistake correction in the appropriate menu groups with consequence review. Verify active, overdue, paid, overpaid, unknown, cancelled, voided and superseded states with `ledger` and `invoices`. Complete the four-screen comparison described above.

### RD-06B Record a booking

Use `discover/[candidateId]/book`, `features/ledger/booking-form.tsx` and `domain/ledger/booking-cost.ts`. Organize the existing form into agreement, linked or new budget cost, schedule and payments, then review. Keep a compact mobile summary and a desktop summary alongside the form. Let users revisit sections without losing inputs. Show the effect of previous payments and an already-paid deposit before one explicit Record booking action. Test direct and quote-based entry, mismatched amounts, existing costs, duplicate submit and stale state with `ledger`, `budget` and `choose`. Preserve the single atomic write and existing integration tests.

### RD-06C Money overview, costs and booking changes

Apply RD-01A and RD-06A across `money`, `plan/budget`, event budgets, `plan/budget/bookings` and its amendment route. Lead with the next confirmed payment when present. Separate forecast, reserve, paid, confirmed outstanding and unknowns. Use compact category rows, contextual cost actions and an explicit impact review for amendments, refunds and cancellation. A payment is a record only. Reconcile the same figures after a count change, amendment, cancellation and refund with `budget`, `budget-counts`, `ledger` and `invoices`.

## RD-07 · Publishing, sharing and settings

### RD-07A Guest website

Use `website`, `website/preview`, `features/website/website-forms.tsx`, `site-view.tsx` and `app/w/[slug]`. Split the long draft into the [named editor sections](04-UX-FLOWS.md#connected-journeys) with one saved draft and clear dirty state. Keep Save draft and Preview visible. Review audience and content separately before Publish or Unpublish. Verify a section with errors, interrupted editing, private preview, public and invited views, unpublished content and private-field exclusion with `website` and real projection tests.

### RD-07B Packages and coordinator handoffs

Use `share`, `plan/packages`, the event handoff page and `features/packages`. Begin with recipient or recent copy. Show inclusions, exclusions and exact authorized preview before creating a dated version. Keep Download, stale reason and the path to a fresh copy easy to find. Preserve access from Wedding day. Test two recipients, financial exclusions, RD-01A labels, stale data, revocation and immutable old output with `packages`, `day-of` and the [export checks](11-EXPORTS-AND-OPERATIONS.md).

### RD-07C Mood boards and incoming feedback

Use `design`, `design/[boardId]`, `shared`, `features/design` and `features/comments`. Lead boards with their cover and a single Add inspiration chooser for supported sources. Keep image alternatives, categories, edit and archive available. Keep incoming feedback under Home and return from the referenced record with context intact. Test missing media, an empty board, a failed save and revoked access with `design`, `comments` and `feedback`.

### RD-07D Settings and membership

Use `settings`, `features/workspace/settings-form.tsx`, `planning-preferences-form.tsx` and `features/members`. Separate wedding details, preferences, regions, display and people. Explain which browser or workspace a choice affects. Group related fields by save boundary. Preserve date impact review, role descriptions, invitations, revocation and last-owner safeguards. Test a narrow display, invalid inputs, read-only access, workspace switching and each appearance with `regions`, `theme`, `membership`, `grants` and `list-views`.

### RD-07E End-to-end check and handoff

Run the [golden path](12-TESTING.md#e2e-golden-path) and [redesign checks](12-TESTING.md#redesign-acceptance-checks) across public, guest, member and restricted views. Include legacy links, missing and denied resources, long content, no data, populated data, failed saves, all enabled tools and disabled feature fallbacks. Verify changes against the four reference screens, review print output and rerun the repository gates. Record evidence, outstanding issues, owners or next tickets and any unverified environments in the ledger. Keep release and deployment decisions separate.
