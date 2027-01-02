# UX refresh plan

This is the build brief for the second UX review, held on 2026-12-20. The review used the running app as a guest, as a new couple and as a returning owner. The [ledger](16-IMPLEMENTATION-STATUS.md) shows the [RD redesign](20-UX-IMPLEMENTATION-PLAN.md) complete, and this plan follows on from it.

- **Status.** The owner accepted the direction on 2026-12-20, saying "most all are good suggestions." Every ticket is still proposed. The [decisions below](#decisions-to-confirm) need answers before the tickets they gate.
- **Once the decisions are answered:** add the RF group to the [backlog](14-BACKLOG.md), record the new ADRs, and keep this file as the specification.
- **What still applies:** the [roadmap](02-ROADMAP.md) governs release.
- **What this plan never does:** turn on integrations, send messages, move money or widen anyone's access.

## Start the next conversation

Open the same working tree with one writer.

When this plan was written, `day-of-checkin-and-e2e-speed` held uncommitted VEN-4 and ADR-052 work. That work still owes an independent review of its migration. Commit or review it first, so RF changes do not mix into the same diff.

> Implement RF-01A only from docs/21-UX-REFRESH-PLAN.md. Follow AGENTS.md. Before writing code, read the Next.js docs in node_modules/next/dist/docs on loading.js, error.js (use `retry`), global-error.js and useLinkStatus. Add route-level loading and error states for the workspace, RSVP and website routes. Do not change data loading or permissions. Verify on phone and desktop with a throttled connection. Record actual results and the next ticket in docs/16-IMPLEMENTATION-STATUS.md, then stop without committing.

For later sessions, name the next unfinished ticket and use its brief.

## Keep these

The refresh changes presentation and flow, not the app's character. Preserve all of the following:

- **Honest unknowns.** Examples include "At least $31,550" and "Not entered yet". Never invent prices or availability.
- **Choosing and comparing venues.** Keep venue selection, the selection bar, and side-by-side comparison with "Show only differences".
- **Accessibility basics.** Keep 44px targets, visible focus rings, the skip link and bottom sheets on phones.
- **Other surfaces.** Keep the seating floor plan, dark mode, the guest page theme choice and the 404 page.
- **The underlying system.** Keep URLs, server actions, permissions, recipient projections, money maths and audit behaviour. A ticket may change one of these only by naming the change and having it reviewed.

## Decisions to confirm

### D1 · Main action colour

- **Question:** which colour marks the main action?
- **Recommendation:**
  - Deep rose with white text marks the one main action on each screen.
  - Blush becomes the colour for selected and highlighted items.
  - Eucalyptus stays for progress, confirmed status and focus, but not for buttons.
  - Secondary actions use a rose outline. (Amended by ADR-081, 2026-12-30: outline buttons are now neutral, with ink text and the control border; deep rose is kept for the one filled action and links.)
- **What it changes:**
  - Replaces the button roles in ADR-014 and the matching dark pairs in ADR-041.
  - Needs the owner's go-ahead to edit the UI bullet in `AGENTS.md`.
  - Also updates `03-DESIGN.md` and `tokens.test.ts`.
- **Gates:** RF-02A, and every ticket after it.

### D2 · Phone bottom bar

- **Question:** what goes in the bottom bar on a phone?
- **Recommendation:**
  - The bar holds Home, Vendors, Plan, Guests and Money.
  - Share moves into an account sheet, alongside Settings, Shared with you, Appearance and Sign out.
- **What it changes:** placement only, so it amends ADR-042. The seven sections and their URLs stay.
- **Gates:** RF-06A.

### D3 · A new couple's checklist

- **Question:** how should a new couple's checklist start?
- **Recommendation:**
  - Suggested tasks whose date had already passed when they were added go under "Catch up", in a calm colour.
  - Red stays for fixed deadlines and money.
- **What it changes:**
  - Presentation only. It uses `date_kind` and `created_at`, which `tasks` already has.
  - The template offset rule in `07-DOMAIN-RULES.md` stays as it is.
- **Gates:** RF-01D.

### D4 · Getting links to guests

- **Question:** how do invitation links reach guests?
- **Recommendation:**
  - Yes to "Create links for everyone", with a one-time CSV download for mail merge.
  - Yes to QR codes on a printable sheet.
  - No to a public "Find your invitation" name search for now.
- **What it changes:**
  - The CSV and the QR codes carry full links created at that moment. Those links are never stored in plain text.
  - A name search conflicts with the no-enumeration rule in `10-SECURITY.md`, so it would need its own security design.
- **Gates:** RF-03D and RF-04A.

### D5 · Photos on the guest website

- **Question:** can the couple add photos to the guest website?
- **Recommendation:**
  - Yes: a cover photo, plus an optional photo in the story section.
  - Each photo needs alt text before it can be saved.
- **What it changes:**
  - Ends the "text only" rule in `domain/website/site.ts`.
  - Needs an ADR and a migration.
  - Photos go into public storage only after publishing, and their metadata is stripped.
  - Needs a security review.
- **Gates:** RF-04B, and the photo in RF-05B.

### D6 · Event times in calendar files

- **Question:** should a guest's calendar file include event times?
- **Recommendation:** yes, where the couple has set a start time. Otherwise the file keeps an all-day entry.
- **What it changes:**
  - Adds the start time and time zone to the guest RSVP and website projections.
  - That is an allowlist change, so it needs integration tests.
- **Gates:** RF-03C.

### D7 · Celebrating milestones

- **Question:** should the app celebrate milestones?
- **Recommendation:**
  - Yes, kept small.
  - The celebration stays still when the device asks for reduced motion.
  - Display settings get an off switch.
- **What it changes:** adds a preference stored in the browser, like the theme.
- **Gates:** RF-05D.

### D8 · Search everything

- **Question:** should ⌘K open a search across the whole wedding?
- **Recommendation:** yes. It searches names and titles only, and the server filters results by permission.
- **What it changes:** adds a new read endpoint, and possibly an index migration.
- **Gates:** RF-06D.

### D9 · Whole-number amounts

- **Question:** should whole amounts drop ".00"?
- **Recommendation:**
  - Yes, in on-screen summaries and lists.
  - Inputs, ledgers, exports and package snapshots keep their current format.
- **What it changes:** adds a display-only option to the money formatter.
- **Gates:** RF-07G.

### D10 · Plain text for short notes

- **Question:** should short notes become plain text?
- **Recommendation:**
  - Yes for dietary needs, cost notes, guest and household notes, and seating, shuttle and lodging notes.
  - Keep formatting for long notes on vendors, tasks, quotes and comments.
  - The ticket lists each field before changing it.
- **What it changes:**
  - A formatted note opened in a plain field shows its text, and is saved without formatting.
  - Notes already stored stay readable.
- **Gates:** RF-02E and RF-03B.

## Build order

Work through the passes in order. Each ID is one reviewable change. Each pass ends with a check before the next one starts.

1. **Quick fixes and safety nets:** RF-01A → RF-01B → RF-01C → RF-01D.
   - Check: slow and failed loads show something useful.
   - Check: navigation names the right place.
   - Check: Home and the checklist agree with the data.
2. **Visual foundations:** RF-02A → RF-02B → RF-02C → RF-02D → RF-02E.
   - Check: each screen has one main action, in light and dark.
   - Check: every page uses one header pattern.
   - Check: sheets keep Save in view.
3. **Guest replies:** RF-03A → RF-03B → RF-03C → RF-03D.
   - Check: on a 320px phone, one household can open its link, reply, change the reply and add the day to a calendar.
4. **Guest website:** RF-04A → RF-04B.
   - Check: public and invited views look finished, and neither shows anything private.
5. **First visit:** RF-05A → RF-05B → RF-05C → RF-05D.
   - Check: a new couple starts with no red items.
   - Check: every empty page offers its next step.
6. **Navigation:** RF-06A → RF-06B → RF-06C → RF-06D.
   - Check: there is one control per level.
   - Check: seating fits on a laptop screen.
   - Check: search respects permissions.
7. **Working screens:** RF-07A → RF-07B → RF-07C → RF-07D → RF-07E → RF-07F → RF-07G.
   - Check: long lists fit more on screen without smaller targets.
8. **Copy and release check:** RF-08A → RF-08B.
   - Check: the whole journey reads calmly.
   - Check: regression evidence is recorded.

Guest replies could go before the visual foundations if guests should see changes sooner. The guest screens would then be restyled again when RF-02A lands, so the order above is recommended.

### Tickets at a glance

Size is relative: S is under a day of focused work, M is one to two days, and L is longer or needs review.

| ID | Ticket | Size | Data change | Independent review |
|---|---|---|---|---|
| RF-01A | Loading, pending and error states | M | None | No |
| RF-01B | Navigation highlight and record breadcrumbs | S | None | No |
| RF-01C | Home tells one story | S | None | No |
| RF-01D | No red on day one (D3) | S | None | No |
| RF-02A | One main action colour (D1) | M | None | No |
| RF-02B | Page templates, piloted on four screens | M | None | No |
| RF-02C | Roll the templates out | L | None | No |
| RF-02D | Short status labels and one view switcher | M | None | No |
| RF-02E | Sheets and forms (D10) | L | None | No |
| RF-03A | RSVP flow | M | None expected | No |
| RF-03B | Dietary and access step | S | None | No |
| RF-03C | Confirmation moment (D6) | M | Guest projection | Yes |
| RF-03D | Getting links to guests (D4) | L | Probably a bulk RPC | Yes |
| RF-04A | Website template refresh | L | None | No |
| RF-04B | Couple photos on the website (D5) | L | Migration and storage | Yes |
| RF-05A | Onboarding, one question per screen | M | None | No |
| RF-05B | Home hero | S | None | No |
| RF-05C | Empty states with one action | M | None | No |
| RF-05D | Celebrations (D7) | S | None | No |
| RF-06A | Phone bar, masthead and account menu (D2) | M | None | No |
| RF-06B | One desktop navigation control per level | S | None | No |
| RF-06C | Seating focus mode | M | None | No |
| RF-06D | Search everything (D8) | L | Endpoint, possibly an index | Yes |
| RF-07A | Guests table and reply filters | M | None | No |
| RF-07B | Checklist quick add, months and swipe | M | None | No |
| RF-07C | Budget chart, empty categories and inline amounts | M | None | No |
| RF-07D | Wedding-day timeline | M | None | No |
| RF-07E | Venues on phones | S | None | No |
| RF-07F | Mood boards | S | None | No |
| RF-07G | Money and number formatting (D9) | S | None | No |
| RF-08A | Copy pass | M | None | No |
| RF-08B | End-to-end check and handoff | M | None | No |

## How to deliver one ticket

Follow [How to deliver one ticket](20-UX-IMPLEMENTATION-PLAN.md#how-to-deliver-one-ticket) in the RD plan, and the definition of done in `AGENTS.md`. Then add these steps:

1. **Measure before and after.** Before changing anything, re-measure the matching baseline below on the current branch. Measure again afterwards, with the same viewport and fixture.
2. **Check every visual change in each condition.**
   - Light and dark themes.
   - Reduced motion.
   - Keyboard use.
   - Widths of 320, 390, 768, 1280 and 1440px, wherever the screen exists.
3. **Use synthetic data only.**
   - Create it the way the e2e specs do.
   - Never put a real token in a screenshot, a log or the ledger.
4. **Path conventions.**
   - Paths follow the RD plan.
   - Workspace paths such as `plan/budget` are page folders under `src/app/app/[w]/`.
   - Other source paths are relative to `src/`.
   - Test names refer to `tests/e2e/<name>.spec.ts`.

## Baselines from the review

Measured on 2026-12-20 with the demo wedding of 31 guests and an almost empty second workspace. The browser was Chromium at 390×844 and 1280×800. Code counts come from the working tree on that date.

| Measure | Found | Target |
|---|---|---|
| Guest list row height, desktop List view | About 85px. 31 guests made a 3,600px page | Table rows of about 48px, with 44px targets kept |
| Words on the first phone screen | Venues 441, Guests 362, Budget 261 | About half, with no warnings hidden |
| Seating floor plan on a laptop | Starts about 940px down the page | Visible within the first 800px |
| Type sizes on one page | 6 to 8, from 11 to 28px | At most five, and none under 12px |
| Main content width | About 770px and 945px on neighbouring pages | Three fixed widths, one per page template |
| Pages using the shared heading | 17 of 72 workspace pages. 6 use the section overview, and about 40 draw their own heading | All of them |
| Button variants in use | Primary 31, emphasis 20, secondary 48, outline 130, quiet 57 | One filled main action per screen |
| A new workspace's checklist | 3 red "Overdue" items on the first day | None |
| Loading and error files | No `loading.tsx`, no `error.tsx` and no `global-error.tsx` | Every workspace, RSVP and website route covered |

## RF-01 · Quick fixes and safety nets

### RF-01A Loading, pending and error states

**Trace**

- Neither `loading.tsx` nor `error.tsx` exists yet. Only `app/not-found.tsx` does.
- Pages and features contain a single `Suspense` boundary.
- `next.config.ts` does not enable `cacheComponents`, so the `instant` segment option is unavailable. Plain `loading.tsx` works.

**Build**

1. **Loading skeletons.** Add `loading.tsx` to the workspace segment and to the heavy sections: Home, Guests, Venues, Budget, Checklist, event pages and seating.
   - Shape each skeleton like its page template.
   - Use tokens only, and no full-page spinners.
2. **Pending links.** Show a subtle pending state on links with `useLinkStatus`.
   - Cover the sidebar, the bottom bar and the section choosers.
   - Mark the indicator `aria-hidden`.
3. **Error pages.** Add `error.tsx` for `app/app/[w]`, `rsvp`, `w/[slug]` and the root.
   - Each shows a warm message, "Try again" (which calls `retry()`) and a link home.
   - Each shows the error's `digest` as a reference code.
   - Never show a server error's message.
   - An error on a guest route never reveals whether a token exists.
4. **Global error page.** Add `global-error.tsx` with its own `<html>` and `<body>`.
   - This page gets neither the global CSS nor the theme.
   - Inline the minimal styles, and apply the saved theme the way the head script does.

**Finding (2026-12-20).** Route-level `loading.tsx` was built and removed. A streamed page answers HTTP 200 before it can call `notFound()`, so page-level 404s become 200, and a visitor without scripts stays on the skeleton. About 50 e2e assertions and RD-01D rely on both. Error pages, `global-error` and the pending dot shipped; `PageSkeleton` is built but not wired. See the [ledger](16-IMPLEMENTATION-STATUS.md) for the three options.

**Verify**

- Render the error components in unit tests.
- In Playwright, throttle the network and capture the skeletons.
- Force an error locally to check the error pages, and record the result in the ledger.
- Do not add test-only routes to production code.

### RF-01B Navigation highlight and record breadcrumbs

**Trace**

- In `server/workspace/navigation.ts`, My team has `aliases: ["discover"]`.
  - As a result, every `/discover/<id>` record highlights My team in the sidebar.
  - Meanwhile the breadcrumb says Venues or Vendors.
- `components/shell/nav-groups.ts` picks the item with the longest matching path prefix.
- Event child pages say "Event details" in the trail.

**Build**

1. **Correct highlight on record pages.** On the server, the record page knows whether a record is a venue or a vendor. Pass that to the shell, for example through a small provider in a `discover/[candidateId]` layout. Path matching remains the fallback.
2. **Breadcrumbs that name the record.** For example "Events › Reception › Seating" and "Venues › <venue name>".
3. **Return to the list as it was.** Keep the existing return to the filtered list.

**Verify**

- Extend `components/shell/nav-groups.test.ts`.
- Extend `navigation` and `record-layout` to cover venue, vendor, All saved and event child routes.
- Include a member with a restricted role.

### RF-01C Home tells one story

**Trace**

- On the demo wedding, Home showed "Draft a first guest list" as overdue while 31 guests were on the list.
- It also showed "Nothing needs you right now" (from `domain/attention/attention.ts`) next to overdue tasks.
- Task hints come from `looksDoneReason` in `domain/tasks/signals.ts` (FLOW-5).
- Home itself is `features/home/dashboard-overview.tsx`.

**Build**

1. **More "looks done" hints.** Add them for template tasks with a clear data signal: a guest list started, a budget set, a date set.
2. **Manual completion only.** Never complete a task automatically.
3. **No contradictions.** Home's summary must take overdue tasks into account. For example, show "2 tasks are past their date" rather than "Nothing needs you".

**Verify**

- Unit tests in `signals.test.ts` and `attention.test.ts`.
- `home` and `attention`, on an empty workspace and on a populated one.

### RF-01D No red on day one (D3)

**Trace**

- Template offsets in `domain/tasks/templates.ts` start at −400 days. Anyone engaged for less than about 13 months starts with overdue tasks.
- `domain/tasks/summary.ts` sorts tasks by due date alone.
- The checklist and `features/plan/related-tasks.tsx` paint overdue tasks red.

**Build**

1. **A pure Catch up bucket.** It holds tasks with `date_kind = 'relative'` whose due date fell before the day they were added. Read `created_at` in the wedding's time zone.
2. **Catch up styling.** Show them under "Catch up" in the neutral status style. Nothing there turns red.
3. **Other relative tasks.** Those that go past their date later read "Past suggested date", in the pending tone.
4. **Red only for fixed deadlines and money.** Fixed tasks past their date keep the red "Overdue", as do payment and money items.
5. **One rule everywhere.** Home and Needs attention use the same buckets.
6. **No data change.** Rescheduling stays the reviewed flow in `plan/review-dates`.

**Verify**

- Unit tests for the edge cases: added today, no wedding date, the time zone boundary, fixed versus relative, completed tasks.
- `checklist`, `home` and `attention`, with a wedding nine months away.

## RF-02 · Visual foundations

### RF-02A One main action colour (D1)

**Trace**

- `components/ui/button.tsx` has five variants. Their usage counts are in the baselines.
- Colours come from the `--color-action-*` tokens in `styles/tokens.css`, which `styles/tokens.test.ts` checks.
- Some main actions are filled eucalyptus: "Add a table" in `features/seating/seating-forms.tsx` and "Add to calendar" in `features/events/add-to-calendar.tsx`.
- "Reply to your invitation" in `features/website/site-view.tsx` uses deep rose.
- The checklist (`features/plan/plan-actions.tsx`) shows two filled blush buttons.

**Build**

1. **New primary.** Map `primary` to deep rose with white text. In dark mode it becomes the existing light rose with a dark label.
2. **Retire `emphasis`.** Keep it as an alias until every use has moved over, then remove it.
3. **Retire filled `secondary` for actions.** Each use becomes `primary` if it is the main action, otherwise `outline`.
4. **Outline in rose.** `outline` uses a rose border and rose text.
5. **Blush for selection.** Use it for the navigation selection, selected chips and toggles, and highlighted rows.
6. **One filled button per screen.** Where two filled buttons share a screen, one becomes an outline.
7. **Design-system page.** Update `app/design-system`.

**Verify**

- `tokens.test.ts` contrast in both themes.
- Axe through `accessibility`.
- Light and dark screenshots of Home, Guests, a venue record, a booking, the RSVP flow, the website and the checklist.
- List the screens checked in the ledger.

### RF-02B Page templates, piloted on four screens

**Trace**

- `components/shell/workspace-page-heading.tsx` is used by 17 pages.
- `section-overview.tsx` is used by 6.
- About 40 pages draw their own heading, some inside a `Card`. Examples are the seating page and the event layout.
- Content widths vary: `max-w-3xl` 38 times, `max-w-5xl` 11 times, `max-w-4xl` 4 times, plus `max-w-6xl` and `max-w-2xl`.

**Build**

1. **Three templates in `components/shell/`.**
   - **Reading:** forms and detail pages, in one column of about 720px.
   - **List:** collections, about 1120px wide, with an optional side rail.
   - **Canvas:** seating, floor plans and comparison, at full width.
2. **One header pattern:** a title, an optional count, one main action, and a ⋮ menu from `components/ui/action-menu.tsx`.
3. **Fewer boxes.**
   - Never put a page heading inside a card.
   - Separate sections with space and thin lines.
   - Keep cards for things you can open, move or select.
4. **Type.**
   - At most five type sizes on a page, and none under 12px.
   - Helper text in regular style, not italic.
5. **Pilot first.** Try the templates on the four RD reference screens: Home, Guest list, a venue record and a booking. Compare their narrow and wide screenshots before rolling out further.

**Verify**

- `home`, `guests`, `record-layout`, `ledger`, `responsive` and `accessibility`.
- Record the type sizes and widths you measured.

### RF-02C Roll the templates out

Apply RF-02B to the remaining workspace pages, one section at a time, in this order:

1. Vendors
2. Plan
3. Guests
4. Money
5. Share
6. Settings

Keep URLs, anchors and Back paths. For each section, run its own specs plus `navigation`, `responsive` and `empty-states`.

### RF-02D Short status labels and one view switcher

**Trace**

- `components/ui/badge.tsx` draws status labels as uppercase pills.
- Long labels such as "TENTATIVE, NOT BOOKED YET" and "READY TO FINALIZE" come from label maps in the domain code.
- There are three different view switchers:
  - Icon buttons on the Checklist.
  - The View menu on Venues (`components/ui/view-menu.tsx`).
  - Pill buttons on Seating (`components/ui/view-toggle.tsx`).

**Build**

1. **Short status labels.** Each label becomes sentence case: a coloured dot plus one or two words.
2. **Longer explanations move.** The detail goes to the record page, as a visible line of text rather than a tooltip.
3. **One way to switch collection layouts.** Use `ViewMenu` everywhere.
4. **One control for modes inside a canvas.** Use the segmented control from RF-02E, for example for Seating's plan and list.
5. **Keep existing behaviour.** `?layout=` and saved defaults still work.

**Verify**

- Unit tests that cap label length.
- `list-views`, `checklist`, `seating` and `accessibility`. The dot is decorative, so the label alone must carry the meaning.

### RF-02E Sheets and forms (D10)

**Trace**

- The components involved:
  - `components/ui/tray.tsx` and `save-bar.tsx`.
  - `select-field.tsx` and `text-field.tsx`.
  - `rich-note-field.tsx`, which 19 feature files use.
  - `form-error-focus.tsx` and `toast.tsx`.
- Problems seen in the review:
  - "Add a guest" (`features/guests/add-guests-form.tsx`) opens with the optional household field.
  - In "Add a venue" (`features/discover/candidate-form.tsx`), Save starts below the visible area.
  - The pricing dropdown clips its own options.
  - The venue status sheet explains autosave more than once. One instance is in `features/discover/record-status.tsx`.

**Build**

1. **Pinned footer.** The tray footer stays above the keyboard and the safe area, and always shows Cancel and the main action.
2. **Required fields first.** Optional groups collapse under "Add more details", with a summary of what has been filled in.
3. **Segmented choices.** Add a new `segmented-field.tsx`: a radio group for two to four choices. It replaces short dropdowns such as pricing basis and yes/no questions.
4. **Units inside inputs.** `text-field.tsx` gains prefixes and suffixes such as "$", "guests" and "%". The currency comes from the wedding.
5. **Plain notes.** Add a new `note-field.tsx` for short notes (D10). It reads stored formatted notes through `plainNote` in `domain/notes/rich-notes.ts`.
6. **Autosave explained once.** Show one inline "Saved ✓" beside fields that save themselves, and explain autosave once per sheet.

**Verify**

- `trays`, `keyboard`, `guests`, `discover` and `budget`.
- At 320px, check with the phone keyboard open.
- Check how a screen reader names the segmented controls.

## RF-03 · Guest replies

### RF-03A RSVP flow

**Trace**

- **Page headers.**
  - `app/rsvp/[token]/page.tsx` titles the page with the event name.
  - `app/rsvp/party/[token]/page.tsx` says "Your invitation".
  - `app/w/[slug]/invite/[token]/page.tsx` greets the household by its name ("Welcome, The Examples").
- **Buttons.** `StepButtons` in `features/events/rsvp-parts.tsx` puts Next before Back.
- **Step count.** `StepHeading` in `components/ui/stepper.tsx` shows "Step X of Y".
  - The count comes from `partyApplicableSteps(facts, draft)`, so it changes as guests answer.
- **First step.** `partyInitialStep` in `domain/guests/rsvp-party-steps.ts` opens on review as soon as any event has an answer.
  - So a household that has answered one event lands on review, with the other event still unanswered.

**Build**

1. **Header.**
   - The couple's names are the title, in the guest theme's serif.
   - Below them come the event, the date and the place.
   - After the first step, the header shrinks to a slim bar.
2. **Named steps, without numbers:** "Your replies", "Meals", "Dietary and access", "Check and send". Show a progress bar only if it can never move backwards.
3. **Buttons.**
   - A full-width main button sits at the bottom, labelled with what comes next: "Next: Meals", then "Send my reply".
   - Back is a quiet text link above it.
   - On phones the buttons stay fixed at the bottom, clear of the safe area.
4. **Greeting.**
   - Greet the invited people by first name, for example "Welcome, Ada and Bo". The household name is the fallback.
   - Use fields the guest projection already returns. Any addition is an allowlist change that needs review.
5. **Where it opens.**
   - Open at the first event that still has someone unanswered.
   - Go to review only when everything is answered.
   - Review lists any unanswered events first, each with "Answer now".

**Verify**

- Unit tests for the step a household lands on.
- `rsvp`, `rsvp-stepper`, `party-rsvp`, `reply-by-zone` and `rsvp-details`.
- At 320px, check that screen readers announce each step change.
- Confirm revoked and expired links behave as before.

### RF-03B Dietary and access step (D10)

**Trace**

- `DetailsFields` in `features/events/rsvp-parts.tsx` uses a `RichNoteField` for each question and each person. Two people get four editors.
- Answers go only to `guest_private_details` (UX-07 in `10-SECURITY.md`).

**Build**

1. **One question first:** "Any dietary or access needs?"
2. **If yes, chips for each person:** Vegetarian, Vegan, Gluten-free, Dairy-free, Nut allergy, Shellfish allergy, Wheelchair access and Other. Add one plain text field after the chips.
3. **No schema change.** Chips write standard phrases into the same private text, so no schema or RPC changes.
4. **Privacy line.** Keep "Only the couple can read this".
5. **Later.** Structured dietary tags for the caterer's counts are a separate, future ticket.

**Verify**

- `rsvp-details`.
- An integration test that the text lands only in `guest_private_details` and never in a view guests can see.
- The `DETAILS_MAX` length limit.

### RF-03C Confirmation moment (D6)

**Trace**

- The confirmation in `party-rsvp-form.tsx` reads "Thank you. Your reply is saved."
- `features/events/add-to-calendar.tsx` adds each event as all-day, saying "Times are in your invitation".
- The calendar file is built with `domain/calendar/ics.ts`, which already supports timed entries.

**Build**

1. **Couple first.** Show the couple's names.
2. **The right message.** "We can't wait to see you" for guests who are coming, and a kind message for guests who declined.
3. **Event details.** For each event attended, show the day, time and place, with an "Open in Maps" link. It is a plain link with `rel="noreferrer"`.
4. **Real times in the calendar file.** Include them where set. A migration adds the start time and time zone to `rsvp_view` and to the party view, both allowlisted.
5. **Keep the way back.** Link to the website if it is published, and keep "Change my reply".
6. **Later.** The cover photo appears here once RF-04B ships.

**Verify**

- Integration tests that the projection adds times only, and no private fields.
- In `ics.test.ts`, timed entries in the event's time zone.
- `rsvp-stepper` and `party-rsvp`.
- Confirm the calendar file contains no token.

### RF-03D Getting links to guests (D4)

**Trace**

- `features/events/event-forms.tsx` shows each link once ("For privacy, a link is shown only once").
- Links are created by `create_invitations` (`server/events/actions.ts`) and `create_party_link` (`server/events/party-actions.ts`).
- Tokens are stored only as hashes.

**Build**

1. **Create links in bulk.** "Create links for everyone not yet invited" sits on Invitations & RSVPs.
   - It creates one party link per household (UX-06) in one atomic, idempotent call.
   - It returns the new links once.
2. **One-time CSV for mail merge.**
   - Columns: name, household, events and link.
   - The server builds it from that same response and sends it once. Nothing is stored.
   - Neutralise spreadsheet formulas in every cell.
   - Warn clearly that anyone with the file can reply for those guests.
3. **QR codes for the same links.**
   - On a printable sheet, in A4 and Letter, and per household.
   - Generated in the browser.
   - Needs a dependency decision: a small, maintained, MIT-licensed library, or an encoder written in-house.
4. **Existing links are never replaced silently.**
   - Households that already have a link show "Already has a link".
   - Replacing a link is a separate, explicit action that warns the old link will stop working.

**Verify**

- Integration tests:
  - No plain-text token is stored.
  - A retry creates no duplicates.
  - Viewers are refused.
  - Requests across weddings are refused.
- `rsvp-form-builder` and `delivery`.
- Before merge, an independent security review, because these files contain working links.

## RF-04 · Guest website

### RF-04A Website template refresh (text only)

**Trace**

- `features/website/site-view.tsx` draws all three templates.
- `site-editor.tsx` holds the template dropdown.
- The public routes are `app/w/[slug]/page.tsx` and `app/w/[slug]/invite/[token]/page.tsx`.
- The site model is `domain/website/site.ts`.

**Build**

1. **Hero.** Large names in the template's serif, the date and place, and a countdown in days. The countdown counts whole days in the wedding's time zone.
2. **Sticky section menu:** Events, Travel, Stay, Registry and FAQ. Keep the skip link.
3. **Event cards.**
   - Each starts with the day and time, then the place, with "Open in Maps".
   - Remove the line that repeats the event name.
4. **Hotels and registries.** Show each as a card with a clear button.
5. **RSVP section.**
   - The invited view has a main "Reply" button.
   - The public view briefly explains to use the link or QR code from the invitation (D4). There is no name search.
6. **Template picker.** Three thumbnails drawn from the real templates.
7. **Three distinct templates.** Make them differ in type, spacing and ornament, within the tokens and both guest themes.

**Verify**

- `website`, on both the public and the invited view.
- Projection tests that show no new fields.
- Widths from 320 to 1440px.
- The guest theme in light and dark.
- Print.

### RF-04B Couple photos on the website (D5)

**Build**

1. **Upload in the editor.**
   - A cover photo, and an optional story photo.
   - Alt text and a rights confirmation are required.
2. **Validation.** Reuse the checks in `server/design/actions.ts` and `server/candidates/photo.ts`: file signature, type and size.
3. **Metadata.** Strip metadata before publishing.
4. **Storage and access.**
   - Keep the draft image private.
   - Copy it to a public location only on Publish, and remove it on Unpublish.
   - Serve responsive sizes.
5. **Public view.** `public_site_view` gains a reference to the image.
6. **Where the photo appears.** On the website hero and in the confirmation (RF-03C). Home (RF-05B) may use it too.

**Verify**

- A review of the migration.
- Integration tests:
  - A draft photo is never public.
  - Unpublishing removes access.
  - Other weddings cannot read it.
- Upload failure states.
- `website`.
- Before merge, an independent security review.

## RF-05 · First visit

### RF-05A Onboarding, one question per screen

**Trace**

- `app/app/onboarding/page.tsx` draws `features/workspace/settings-form.tsx`, which Settings also uses.
- That form labels its fields "Partner 1 name" and "Partner 2 name".
- It shows a time zone dropdown, which the browser preselects.

**Build**

1. **Questions, one per screen.**
   - "Your name" and "Your partner's name".
   - The date, with "Not sure yet" allowed.
   - The place.
   - The guest count and budget, with "Not sure yet" allowed.
   - A summary such as "Pacific Time · US dollars · Change".
2. **Create once.** One create at the end, idempotent as it is today.
3. **Settings.** Settings keeps the full form, with the new labels.

**Verify**

- `onboarding`, `smoke` and `membership`.
- A retry never creates a second wedding.
- If time zone detection fails, a searchable time zone picker appears.

### RF-05B Home hero

**Build**

1. **Hero at the top of Home.** The couple's names and a countdown.
2. **Photo.**
   - Use the website cover photo when there is one (RF-04B).
   - Otherwise show a hero made from type alone.
3. **Then Next up.** Keep the journey strip compact.
4. **No date yet.** Handle a wedding without a date gracefully.

**Verify:** `home`, in both themes and as a restricted member.

### RF-05C Empty states with one action

**Trace:** `components/ui/collection-empty.tsx`, and the empty-state copy on each page.

**Build**

1. **Take stock.** Inventory every empty state.
2. **One main action each.** It respects permissions: "Add your ceremony", "Add or import guests", "Save your first venue". Add one line of help.
3. **Viewers.** A viewer sees what will appear here, not a disabled button.
4. **Two kinds of empty.** Keep "nothing here yet" separate from "no matches".

**Verify:** `empty-states`, with an empty workspace and as a viewer.

### RF-05D Celebrations (D7)

**Build**

1. **A small reusable flourish.** Gold decoration that lasts under a second, with a warm message.
2. **When it appears.**
   - A checklist task is completed.
   - A booking is recorded.
   - The first RSVP arrives, shown once on Home.
   - Everyone has replied.
3. **Reduced motion.** It stays still when the device asks for reduced motion.
4. **Off switch.** In Display settings, kept in the browser like the theme.
5. **Never in the way.** It never blocks input or moves focus, and screen readers announce it politely.

**Verify**

- Unit tests that each celebration triggers once only.
- An e2e run with reduced motion.

## RF-06 · Navigation

### RF-06A Phone bar, masthead and account menu (D2)

**Trace**

- **Bottom bar.** `BottomNav` in `components/shell/workspace-nav.tsx` shows five sections. Home and Settings sit in the masthead instead.
- **Masthead.** The header in `workspace-shell.tsx` holds the Home link, Quick add, the theme toggle, Settings and a header action that includes the role badge.
- **Sidebar.** The desktop sidebar ends with a full-width "Sign out" (`app/app/[w]/layout.tsx`).

**Build**

1. **Bottom bar:** Home, Vendors, Plan, Guests and Money.
2. **Masthead:** the wedding name, Quick add, and an avatar button.
3. **Account sheet.** The avatar opens it.
   - It holds Share, Shared with you, Settings, Appearance, your other workspaces and Sign out.
   - The member's role is shown inside it.
4. **Desktop.** The sidebar footer becomes the same avatar menu.

**Verify**

- `navigation`, `responsive`, `keyboard`, `trays` and `membership`.
- At 320px.
- Focus returns to the avatar button when the sheet closes.
- A member without access to Share.

### RF-06B One desktop navigation control per level

**Trace**

- On desktop the sidebar lists the section's pages.
- The Vendors pages also draw their own tab row (`VendorsTabs`; see `sectionsWithTabs` in `workspace-nav.tsx`).

**Build**

1. **Desktop.** The sidebar owns a section's pages.
2. **Below 1024px.** The in-page tab row appears only there, where it acts as the phone chooser.
3. **Breadcrumbs.** Only below section level.

**Verify:** `navigation`, `my-team` and `discover`.

### RF-06C Seating focus mode

**Trace**

- In `plan/events/[eventId]/seating/page.tsx`, the floor plan comes after several things:
  - The event header card from `plan/events/[eventId]/layout.tsx`.
  - The event chooser.
  - Two rows of tabs.
  - A view toggle.

**Build**

1. **Canvas template.**
2. **Slim event header.** On tool pages it shrinks to one line.
3. **Desktop layout.** The queue and the plan sit side by side.
4. **Focus button.** Hides the app's navigation. Escape brings it back.
5. **Phones.** Keep the queue-first layout.

**Verify**

- `seating`, `events` and `keyboard`.
- At 1280×800, the floor plan is visible within the first 800px.

### RF-06D Search everything (D8)

**Build**

1. **Opening search.** ⌘K or Ctrl+K, or a search button in the masthead, opens a dialog.
2. **What the server searches.** Names and titles only:
   - Guests and households, for members with `guests.manage`.
   - Venues and vendors.
   - Tasks and events.
   - Bookings, by vendor name.
3. **Access and limits.** It uses the user's own database client so row-level security applies, with result limits and a rate limit.
4. **Results.** Grouped by type and usable from the keyboard.
5. **Recent items.** Kept per browser, with no private details.

**Verify**

- Integration tests for isolation between weddings and for filtering by role.
- `keyboard` and `accessibility`.
- Results never include notes, contact details or dietary information.

## RF-07 · Working screens

### RF-07A Guests table and reply filters

**Trace**

- The page is `guests/page.tsx`.
- `components/ui/collection-view.tsx` offers Table, List and Grid views.
- `domain/display/view.ts` already has a compact row spacing, chosen per visit.
- Filters live in `features/guests/guest-filters.tsx`.

**Build**

1. **Default view by screen size.** When nobody has chosen a layout, use Table on desktop and List on phones.
2. **Reply filters.** Buttons for All, Attending, Waiting and Declined, each with its count.
3. **Household colours.** Avatars take their household's colour, from a fixed palette.
   - Add the palette to the tokens.
   - Test its contrast.

**Verify**

- `guests`, `list-views` and `guest-replies`.
- Rows meet the target row height.
- Saved defaults still apply.

### RF-07B Checklist quick add, months and swipe

**Trace:** `plan/page.tsx`, `features/plan/quick-task-form.tsx`, `task-toggle.tsx` and `domain/tasks/summary.ts`.

**Build**

1. **"Add a task…" at the top.** Reuse the quick task form.
2. **Group by month.** Catch up comes first (RF-01D).
3. **Swipe right to complete** on touch screens, with an undo toast. The checkbox stays as the accessible way to complete a task.

**Verify**

- `checklist` and `task-links`.
- Keyboard use and reduced motion.

### RF-07C Budget chart, empty categories and inline amounts

**Trace:** `plan/budget/page.tsx`, `features/budget/` and `domain/budget/summary.ts`.

**Build**

1. **Chart.** A bar comparing planned spend with the target, plus a text summary and a table alternative.
2. **Empty categories.** Each folds to one line.
3. **Inline amounts.** Amounts can be edited in place, using the existing update action and its version check.
4. **Money rules unchanged.** Forecast and unknown-amount rules stay as they are.

**Verify**

- `budget` and `budget-counts`.
- An unknown amount never shows as zero.
- A stale version produces the conflict message.

### RF-07D Wedding-day timeline

**Trace**

- `features/timeline/event-agenda.tsx`.
- `agenda-forms.tsx`, whose 10-field add form is always open.
- `now-strip.tsx`.
- The timeline appears in `plan/day-of` and on each event's `agenda`.

**Build**

1. **Vertical timeline.** Times run down the left.
2. **One-line quick add.** For example "4:30 PM Ceremony".
   - It is read in the event's time zone.
   - It checks for daylight-saving gaps.
3. **Full form in a tray,** opened from each entry.

**Verify**

- Unit tests for the parser: 12- and 24-hour times, a missing time, a daylight-saving gap.
- `day-of` and `events`.

### RF-07E Venues on phones

**Trace:** `discover/venues/page.tsx`, `features/discover/candidate-row.tsx` and `candidate-directory.tsx`.

**Build**

1. **Photo grid** as the usual view on phones.
2. **Shorter rows.** Each row shows only the name, place, capacity, price and one warning.
3. **Everything else on the record.**

**Verify**

- `discover` and `list-views`.
- Count the words on the first phone screen.

### RF-07F Mood boards

**Trace:** `design/[boardId]` and `FavoriteButton` ("★ Favourite") in `features/design/design-forms.tsx`.

**Build**

1. **Image-first masonry,** using CSS columns.
2. **Heart icon** in the image corner, a toggle button with `aria-pressed`.
3. **Details in the item menu.**

**Verify**

- `design`.
- Missing images.
- Keyboard use.

### RF-07G Money and number formatting (D9)

**Build**

1. **Whole amounts without ".00".** A display option in the money formatter drops ".00" on whole amounts in summaries and lists.
2. **Aligned figures in tables.** Use tabular figures, aligned right.
3. **Unchanged formats.** Inputs, ledgers, exports and snapshots stay as they are.

**Verify**

- Formatter unit tests.
- Output from `budget`, `ledger` and `packages` stays the same.

## RF-08 · Copy and release check

### RF-08A Copy pass

**Build**

1. **Say each caveat once.**
2. **Move long disclaimers** into an info button or a first-time tip. Examples are "'Shared' means you told us…" and "not a safety, aisle-width or venue clearance check".
3. **Trim three screens.** Bring Venues, Guests and Budget toward the word targets.
4. **Update the copy guide,** `18-UX-COPY-AND-DEMO.md`.

**Verify**

- Update copy assertions in the e2e specs; do not delete them.
- Record the word counts.

### RF-08B End-to-end check and handoff

**What to run**

- The golden path and the redesign checks.

**Across these conditions**

- Public, guest, member and restricted views.
- Both themes.
- Widths from 320 to 1440px.
- Keyboard use, reduced motion and 200% zoom.

**Then**

- Compare the results with the baselines.
- Record results and gaps in the ledger.

## Documents to update as tickets land

- **Design rules.**
  - `AGENTS.md` UI bullet, for D1, only with the owner's direction.
  - `03-DESIGN.md`: colour roles, page templates, status labels and view switchers.
  - New ADRs from ADR-054 onward, amending ADR-014, ADR-041 and ADR-042.
- **Flows and copy.**
  - `04-UX-FLOWS.md`: the RSVP flow and navigation.
  - `18-UX-COPY-AND-DEMO.md`.
- **Security, data and API.**
  - `10-SECURITY.md`: the link CSV and QR codes, website photos and search.
  - `06-DATA-MODEL.md` and `08-API.md`: projection, photo and search changes.
- **Testing and tracking.**
  - `12-TESTING.md`: new checks and the baselines.
  - `14-BACKLOG.md`: add the RF group.
  - A ledger entry for each ticket.

## Not in this plan

- A public name search for invitations. It needs its own security design first.
- Structured dietary tags, and caterer counts built from them.
- Guest photo uploads, a guestbook and custom domains. These are roadmap R3 and R4.
- Any change to sending, booking, payments or integrations.
