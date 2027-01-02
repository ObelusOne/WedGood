---
name: Vow & Bloom
# The original Google Stitch colour palette, kept verbatim as the --stitch-* layer of
# src/styles/tokens.css (src/styles/tokens.test.ts checks every value against this list).
# Application code never uses these directly: it uses the semantic aliases under "Colour".
colors:
  surface: '#fbf9f6'
  surface-dim: '#dbdad7'
  surface-bright: '#fbf9f6'
  surface-container-lowest: '#ffffff'
  surface-container-low: '#f5f3f0'
  surface-container: '#efeeeb'
  surface-container-high: '#eae8e5'
  surface-container-highest: '#e4e2df'
  on-surface: '#1b1c1a'
  on-surface-variant: '#524345'
  inverse-surface: '#30312f'
  inverse-on-surface: '#f2f0ed'
  outline: '#847375'
  outline-variant: '#d7c1c4'
  surface-tint: '#8b4b58'
  primary: '#8b4b58'
  on-primary: '#ffffff'
  primary-container: '#d88c9a'
  on-primary-container: '#5d2633'
  inverse-primary: '#ffb2bf'
  secondary: '#47645a'
  on-secondary: '#ffffff'
  secondary-container: '#c9eadc'
  on-secondary-container: '#4d6a60'
  tertiary: '#735c00'
  on-tertiary: '#ffffff'
  tertiary-container: '#c19d25'
  on-tertiary-container: '#453600'
  error: '#ba1a1a'
  on-error: '#ffffff'
  error-container: '#ffdad6'
  on-error-container: '#93000a'
  primary-fixed: '#ffd9de'
  primary-fixed-dim: '#ffb2bf'
  on-primary-fixed: '#390917'
  on-primary-fixed-variant: '#6f3441'
  secondary-fixed: '#c9eadc'
  secondary-fixed-dim: '#aecdc1'
  on-secondary-fixed: '#022018'
  on-secondary-fixed-variant: '#304c43'
  tertiary-fixed: '#ffe088'
  tertiary-fixed-dim: '#e9c349'
  on-tertiary-fixed: '#241a00'
  on-tertiary-fixed-variant: '#574500'
  background: '#fbf9f6'
  on-background: '#1b1c1a'
  surface-variant: '#e4e2df'
# The live type scale (tokens.css --text-*). The serif is for page titles and editorial moments;
# every working heading, label and figure is in the sans (ADR-081).
typography:
  display-lg:
    fontFamily: EB Garamond
    fontSize: 3.5rem
    fontWeight: '400'
    lineHeight: 4rem
    letterSpacing: -0.01em
  display-mobile:
    fontFamily: EB Garamond
    fontSize: 2.5rem
    fontWeight: '400'
    lineHeight: 3rem
    letterSpacing: -0.01em
  headline-lg:
    fontFamily: EB Garamond
    fontSize: 2.25rem
    fontWeight: '400'
    lineHeight: 2.75rem
  headline-mobile:
    fontFamily: EB Garamond
    fontSize: 1.75rem
    fontWeight: '400'
    lineHeight: 2.25rem
  headline-md:
    fontFamily: EB Garamond
    fontSize: 1.5rem
    fontWeight: '400'
    lineHeight: 2rem
  headline-sm:
    fontFamily: EB Garamond
    fontSize: 1.25rem
    fontWeight: '400'
    lineHeight: 1.75rem
  title:
    fontFamily: Manrope
    fontSize: 1.125rem
    fontWeight: '600'
    lineHeight: 1.5rem
    letterSpacing: -0.01em
  figure:
    fontFamily: Manrope
    fontSize: 1.5rem
    fontWeight: '600'
    lineHeight: 2rem
    letterSpacing: -0.015em
  body-lg:
    fontFamily: Manrope
    fontSize: 1.125rem
    fontWeight: '400'
    lineHeight: 1.75rem
  body-md:
    fontFamily: Manrope
    fontSize: 0.9375rem
    fontWeight: '400'
    lineHeight: 1.5rem
  body-sm:
    fontFamily: Manrope
    fontSize: 0.8125rem
    fontWeight: '400'
    lineHeight: 1.25rem
  label-lg:
    fontFamily: Manrope
    fontSize: 0.875rem
    fontWeight: '600'
    lineHeight: 1.25rem
  label-md:
    fontFamily: Manrope
    fontSize: 0.75rem
    fontWeight: '600'
    lineHeight: 1rem
    letterSpacing: 0.01em
  label-sm:
    fontFamily: Manrope
    fontSize: 0.75rem
    fontWeight: '600'
    lineHeight: 0.875rem
    letterSpacing: 0.02em
rounded:
  hairline: 0.25rem
  control: 0.5rem
  card: 0.75rem
  panel: 1rem
  sheet: 1.25rem
  full: 9999px
spacing:
  gutter: 1.5rem
  gutter-mobile: 1rem
  margin: 3rem
  margin-mobile: 1.25rem
  space-xs: 0.25rem
  space-sm: 0.5rem
  space-md: 1rem
  space-lg: 1.5rem
  space-xl: 2.5rem
  space-2xl: 4rem
---

# Vow & Bloom: the workspace design system

This is the visual and interaction standard for the workspace and, where noted, for guest pages. Values live in [`src/styles/tokens.css`](../src/styles/tokens.css); this document says what each one is for. [Flows](04-UX-FLOWS.md) specify screen content, [testing](12-TESTING.md) defines evidence, and the [ledger](16-IMPLEMENTATION-STATUS.md) and the running app show current behavior. Decisions behind the rules: ADR-014 (semantic tokens), ADR-041 (dark mode), ADR-051 (action hierarchy), ADR-054 (one main action colour) and ADR-081 (this refresh). Where an older ADR or ticket describes a different look, this document wins for presentation; capabilities, permissions and URLs are unchanged.

The in-app [design reference](../src/app/design-system/page.tsx) (`/design-system`) draws the tokens and components below. Update it with this file.

## Principles

1. **Warm and calm, never precious.** Ivory, rose and eucalyptus make the workspace feel personal. Ornament does not: a working screen earns its warmth from type, colour and space, not from decoration.
2. **One clear next step.** A couple can tell which wedding, event or record they are on, what needs a decision and what happens if they act. One filled button per task area.
3. **Brand at the edges, clarity in the middle.** The serif sets page titles and editorial moments (Home's wedding name and countdown, confirmations, guest pages). Everything people scan and act on (section headings, record names, figures, labels) is in the sans.
4. **Colour has a job.** Deep rose: the main action and links. Blush: what is selected. Eucalyptus: progress, confirmed and focus. Gold: decoration only. Neutral greys: everything else, including secondary buttons.
5. **Depth means "this opens".** A card that opens or selects lifts under the pointer; a card that only groups content stays still. Menus float above cards, and sheets above menus.
6. **Motion explains, never performs.** Things arrive and settle quickly. Nothing moves for its own sake, and reduced motion removes movement entirely.
7. **Accessible by default.** WCAG 2.2 AA contrast, 44px targets, visible focus, labels and text equivalents are part of every component, not a later pass.

## Foundations

### Colour

The palette began as Google Stitch's Vow & Bloom tokens (front matter above). Application code uses only the semantic aliases in `tokens.css`, never raw hex values, the `--stitch-*` layer or Tailwind's default palette (which is disabled). Every alias is a `light-dark()` pair, so dark mode needs no extra classes. `src/styles/tokens.test.ts` checks every text, focus and boundary pair against WCAG 2.2 AA (4.5:1 text, 3:1 non-text) in both themes.

| Alias | Light | Dark | Job |
|---|---|---|---|
| `canvas` | `#fbf9f6` | `#1c1917` | Page background |
| `surface` / `surface-sunken` / `surface-muted` | `#ffffff` / `#f5f3f0` / `#efeeeb` | `#26211f` / `#161312` / `#2f2927` | Cards, sheets, outline buttons / inputs and quiet panels / hover and pressed fills |
| `ink` / `ink-muted` | `#1b1c1a` / `#524345` | `#f3ede6` / `#c4b6b1` | Body and secondary text |
| `action-primary` / `on-action-primary` | `#8b4b58` / `#ffffff` | `#efbdc7` / `#3d1520` | The one filled main action (hover `#6f3441`, pressed `#5d2633`) |
| `action-emphasis` | `#8b4b58` | `#efbdc7` | Rose ink for links. Always the same values as `action-primary` (a test keeps them equal) |
| `selected` / `on-selected` | `#d88c9a` / `#1b1c1a` | same | A selected chip or toggle. Charcoal on blush, never white (2.58:1) |
| `selected-subtle` | `#ffd9de` | `#45262e` | A selected card, row or menu choice, and the navigation highlight |
| `action-secondary` | `#3d5a50` | `#93c2b0` | Eucalyptus: progress, confirmed state, checkbox tint. Never a button |
| `focus` | `#3d5a50` | `#93c2b0` | The 2px focus outline, 2px offset |
| `border-control` | `#847375` | `#958688` | Edges that identify a control: fields, checkboxes, outline buttons (≥3:1) |
| `border-hairline` / `border-hover` | `#eae3d9` / `#d9cec2` | `#3a3330` / `#4a413d` | Decorative separation / the edge of a card under the pointer |
| `accent-gold` | `#d4af37` | `#d4af37` | Decoration only (2.0:1 on ivory): ornaments, ceremony and VIP dots |
| `danger` / `danger-bg` | `#ba1a1a` / `#ffdad6` | `#ffb4ab` / `#4a1f1c` | Errors and destructive commands |
| `status-*-bg` / `-fg` | | | Tinted status panels (confirmed, pending, ceremony, info, neutral, danger) |
| `status-pending-dot` | `#d4607f` | `#d9607f` | The pending dot, matching "waiting" in charts |
| `glass` / `scrim` | 88% ivory / 40% charcoal | 86% umber / 60% black | The frosted masthead and phone bar / the backdrop behind dialogs |

The eucalyptus in use is `#3D5A50` (`--vb-eucalyptus`), not Stitch's `secondary` `#47645a`, which is kept only in the verbatim layer.

**Charts** use their own steps of the brand hues, set apart in lightness so they survive colour-vision deficiency (checked with the dataviz validator; ADR-077): `chart-attending` `#00704e`, `chart-waiting` `#d4607f`, `chart-declined` `#d9d1d3` (a neutral grey on purpose), `chart-bar` (eucalyptus) for single series, and `chart-track`. Every chart prints its figures as text too; gold never carries a measured value. A new series colour goes into `tokens.css` with a validator check, never inline.

**Household avatars** use a fixed palette of six contrast-tested pairs (`household-1` to `-6`), always beside the name.

### Typography

Two families: **EB Garamond** for the editorial voice and **Manrope** for the interface. Garamond is a text face with a small x-height: at heading sizes on a working screen it reads quieter than the sans around it, so it is kept for large, deliberate moments.

| Role | Token | Family | Size / line | Weight | Use |
|---|---|---|---|---|---|
| Display | `display-lg`, `display-mobile` | Serif | 56/64, 40/48 | 400 | Editorial moments: a hero, a confirmation, the guest website |
| Page title | `headline-lg`, `headline-mobile` | Serif | 36/44 from 768px, 28/36 on phones | 400 | The one `h1` on every page (`PageHeader`) |
| Editorial small | `headline-sm` | Serif | 20/28 | 400 | The masthead's wedding name, a compact canvas header, guest pages and print |
| Title | `title` | Sans | 18/24, −0.01em | 600 | Section and card headings, tray titles, record names in lists |
| Figure | `figure` | Sans | 24/32, −0.015em | 600 | A headline total, count or balance, always `tabular-nums` |
| Body | `body-lg`, `body-md` | Sans | 18/28, 15/24 | 400 | Introductions; the default interface text |
| Small | `body-sm` | Sans | 13/20 | 400 | Supporting lines, counts, table cells |
| Label | `label-lg`, `label-md`, `label-sm` | Sans | 14/20, 12/16, 12/14 | 600 | Buttons, field labels, navigation, column headers |

- **At most five sizes on a page**, none under 12px. A pilot screen uses the page title, `title`, 15px body, 14px labels and 13px small text. `loading-and-templates.spec.ts` checks Home and the guest list.
- **Sentence case everywhere.** No uppercase labels, small caps or added letter-spacing on interface text; labels carry at most 0.02em. `src/styles/design-rules.test.ts` rejects the `uppercase` and wide `tracking-*` utilities in components. (A guest website template may use its own styles: `features/website/site-look.ts`.)
- **No italic interface text.** Helper text, hints, placeholders and notes are regular weight in `ink-muted`, below their control.
- **Money and counts** use `tabular-nums`, with clear labels. Headings use `text-wrap: balance` (set globally).

### Shape

| Token | Radius | Use |
|---|---|---|
| `rounded-hairline` | 4px | Inline marks, focus-hugging link targets, small tiles |
| `rounded-control` | 8px | Buttons, fields, selects, navigation items, tooltips |
| `rounded-card` | 12px | Cards, record lists, menus and popovers, toasts |
| `rounded-panel` | 16px | Large panels and image frames |
| `rounded-sheet` | 20px | The top of a phone sheet and the leading edge of a desktop tray |
| `rounded-full` | | Chips, filter pills, avatars, round icon buttons, progress bars |

Corners are soft and consistent: never mix two radii on the same kind of element, and nest a smaller radius inside a larger one.

### Elevation

Hierarchy comes first from tone (white `surface` over ivory `canvas`) and a hairline edge. Shadows are warm charcoal and two-layered (a tight one for a crisp edge, a soft one for depth), and deepen in dark mode.

| Level | Token | Use |
|---|---|---|
| Resting | `shadow-ambient-sm` | Cards (a plain `record-list` stays flat inside its hairline frame) |
| Raised | `shadow-ambient-md` | A card under the pointer (`card-interactive`), menus, popovers, toasts, pinned save and selection bars |
| Overlay | `shadow-ambient-lg` | Sheets, trays and dialogs, over the `scrim` |
| Control | `shadow-control` | The faint lift of a filled or outline button and a round icon button |

The masthead and phone bar use the `glass` utility (frosted ivory, 12px blur) over the content.

### Spacing and layout

Spacing is a 4px grid used in steps of 8px for layout (`space-sm` 8, `space-md` 16, `space-lg` 24, `space-xl` 40, `space-2xl` 64). Side gutters are 20px on phones, 32px on tablets and 48px from 1024px. Pages use one of three widths (below, "Page templates"); there is no page-wide column grid. Separate sections with space and a hairline before reaching for a box.

### Motion

| Moment | Duration | Easing |
|---|---|---|
| Hover, press, colour and border changes | 150ms | `ease-standard` |
| A menu or popover arriving (`data-pop`) | 160ms, a 4px settle with no fade, so text never passes through low contrast | `ease-standard` |
| A sheet or tray sliding in or out | 200ms (the tray's close timer waits 220ms) | `ease-standard` |
| A disclosure chevron turning | 150ms | `ease-standard` |
| A celebration (RF-05D) | under 1s, then still | ease-out |

`ease-standard` is `cubic-bezier(0.2, 0, 0, 1)`: quick to start, gentle to settle. `ease-exit` (`cubic-bezier(0.3, 0, 1, 1)`) is for something leaving on its own. Animate opacity, transforms, colours and shadows, never layout. Under `prefers-reduced-motion` the global rule in `globals.css` shortens every transition and animation to nothing, and celebrations drop their decoration.

### Iconography

One family: [Lucide](https://lucide.dev) (`lucide-react`). Sizes: 16px (`size-4`) inline with text and in buttons, 20px (`size-5`) for navigation, row actions and round icon buttons, 24px for a lone glyph such as quick add. Stroke: Lucide's default 2 at 16px; 1.5 to 1.75 at 20 to 24px, so larger icons stay light. An icon beside words is `aria-hidden`; an icon-only control has an accessible name (and a `title` where a pointer user needs one). Icons support words and are never the only way to understand a status or find a primary workflow.

### Imagery

Photos make Home, venues, boards, guest pages and confirmations feel like this wedding; working lists stay text-first. Use the couple's own or listing photos, never stock images or invented venue pictures. Fixed boxes use 4:3 for a record's cover, 3:2 for a phone hero, 16:9 for a wide hero and the photo's own shape on mood boards. `CollectionPhoto` shows a quiet placeholder for a missing or unreadable image, never a broken one, and says which photo is missing when it has alt text. Crop people from the upper third (`object-[50%_35%]`). A photo that repeats one shown elsewhere is decorative (`alt=""`).

### Dark mode: Vow & Bloom by candlelight (ADR-041)

The same room after the candles are lit: warm umber instead of black, ivory instead of white, the same blush, rose, eucalyptus and gold. A person chooses Light, Dark or Match this device (the header button or Display settings). Guest pages use the couple's choice from the Website page, light by default. PDFs and exports stay light. Never add hardcoded colours or `dark:` variants; use the aliases.

## Components

### Buttons and actions

| Kind | Look | Use |
|---|---|---|
| **Primary** (`variant="primary"`) | Filled deep rose, white label; light rose with a dark label in dark | The one main action of a task area: Add guest, Record booking, Save |
| **Outline** (`variant="outline"`) | Neutral: `surface` fill, `border-control` edge, ink label; hover `surface-sunken` | Every other action: Add several events, Open the event page, Cancel |
| **Toggle** (outline with `aria-pressed`) | Fills solid blush with a charcoal label and a deep-rose edge when on (the edge is what meets 3:1) | Selected filters, chips and two-state choices |
| **Quiet** (`variant="quiet"`) | Rose link text with a soft underline | A frequent alternative that reads as a link: Preview, See who's waiting |
| **Icon** (`iconButtonClasses`) | 44px circle, hairline edge, ink glyph | Search, quick add, scrolling and zoom arrows |
| **Destructive** | A separated last group in a menu, `danger` text, a specific verb | Remove guest, Cancel booking; opens the consequence review |

Buttons are 48px tall by default (44px small), with 8px corners, a 14px semibold sentence-case label and no added tracking. Disabled controls stay identifiable and are announced as disabled. Never fill a button with blush or eucalyptus, never put white text on blush, and never place two filled buttons in one task area.

### Links

Links are `action-emphasis` (rose ink), semibold when they stand alone, and underlined when they sit in running text. The underline is a softer step of the link's own colour and firms under the pointer (set globally; a component may override it). A record's name in a table, list or card is ink, not rose: the row's hover state, a chevron or the underline on hover shows it opens.

### Cards

A card groups one decision, form or object. `Card` is white over ivory with a hairline edge, `rounded-card` and `shadow-ambient-sm`, padded 20px (24px from 640px). Use `Card interactive` (or the `card-interactive` utility) when the whole card opens or selects something: it lifts to `shadow-ambient-md` and its edge firms under the pointer. Card headings use `CardTitle` (the sans `title`). Avoid cards within cards and separate boxes for a heading and its own content; prefer aligned rows and hairlines inside a card. A page heading is never inside a card.

### Status labels and warnings

- **Status:** an 8px dot plus one or two words of ink text in sentence case (`Badge`). Dots: eucalyptus confirmed, `status-pending-dot` pending, gold ceremony or VIP, `status-info-fg` info, red danger, grey neutral. The dot is decorative; the words carry the meaning. Longer explanations go in a visible line beside it, never a tooltip.
- **Sentence warnings** (`Badge sentence`, ADR-052): a line of text with an icon, never a pill. Urgent ones are bold `danger` with a triangle and come first; others are ink with a muted icon.
- A status a member can change is its label with a chevron, opening the controls in a tray.

### Form inputs and selectors

- **Fields:** labels above controls; a `surface-sunken` fill with a `border-control` edge, 8px corners and 48px height; a 2px eucalyptus focus outline. Placeholder text is `ink-muted`, regular, and never the only label. Editable text is 16px on touch screens (a `pointer: coarse` rule in `globals.css`), so iOS never zooms into a field.
- **Checkboxes and radios** are native controls tinted with `accent-action-secondary`. A selection tick box is 24px on phones (20px from 640px) inside its 44px label, so the box itself meets WCAG 2.5.8 wherever the list scrolls. A radio card (a labelled choice with a description) has a `border-control` edge that turns deep rose with a `selected-subtle` fill when checked; the rose border is what meets 3:1, so keep it.
- **Chips** (`ChoiceChip`) are round, outlined, and solid blush when checked.
- **Disclosures:** a `summary` that draws no marker of its own (no `list-none`) gets the interface chevron, pointing down when open (set globally). A component with its own chevron adds `list-none`.

### Navigation

- **Sidebar** (from 1024px): white, with Home, then Plan, Guests, Vendors and Money, then Share and Settings, grouped by hairlines (ADR-080). One highlight at a time: the current page has the `selected-subtle` fill and rose text; when an open group shows the current page as a sub-item, the group keeps only the rose text.
- **Phone bar:** five destinations on frosted `glass`, each a 20px icon above a 12px label; the current one sits in a `selected-subtle` pill. It respects the safe area.
- **Masthead:** the wedding's name in the serif, then round icon buttons (search, quick add) and, on phones, the account avatar, on `glass` with a hairline below.

### Progress and gauges

Progress bars are 4 to 6px, fully round, with a `progress-track` (pale blush) and `progress-fill` (eucalyptus, 5.85:1 against the track). The value is always also text. Meters beside figures (`targetMeter`) turn `danger` past a target and say by how much.

### Specialized planning elements

- **Seating:** tables are plain geometric outlines; guest chips are small rounded tokens that lift with `shadow-ambient-sm` while dragged. Every drag has a keyboard and list alternative. Never imply certified venue clearance.
- **Timeline:** a day strip of moments on a thin track (`DayStrip`), with each moment's time and duration as text beside it.

### Empty, loading, error and celebration states

- **Empty:** one line of help and one action (ADR-062, ADR-068).
- **Loading:** route skeletons (`PageSkeleton`) use the template widths so a page does not change shape; a slow link shows a small pending dot inside it.
- **Errors (RF-01A):** each error boundary (the workspace, the RSVP, the public website, the root and `global-error`) shows a warm message, "Try again", a way home and a reference code. A server error's message is never shown, and a guest route's error says the same thing for every failure.
- **Celebrations (RF-05D):** a brief gold flourish beside the line that earned it, under a second, then still; off with reduced motion or in Display settings.

## Workspace design standard

Use this standard for new UI and for redesign work in [the implementation plan](20-UX-IMPLEMENTATION-PLAN.md). These are design targets; check the ledger and the running app for current behavior.

**Give each visit one clear next step.** Use richer typography and imagery on Home, boards, venue overviews, guest pages and confirmations. Give the space back to names, dates, costs and exceptions on working screens.

### Anatomy of a screen

| Pattern | Reading and focus order | Remove from the default view |
|---|---|---|
| Home | Wedding and date, compact planning progress, Next up, two follow-ups, linked summaries and events | Repeated recommendations, six full-size progress cards, empty dashboard panels and ornament |
| Collection | Title and count, primary action, search and scope, filters and View, active criteria, records | Instructions for obvious controls, repeated headings and an idle bulk toolbar |
| Record | Back to the parent, name, status and relevant warning, next action, section navigation, details | Repeated full photos, a form for every editable fact and duplicate navigation |
| Short edit | Task title and record context, labeled controls, field feedback, Cancel and Save | Unrelated tools, the global add control over a dialog and stacked dialogs |
| Consequential flow | Scope and purpose, short revisitable sections, impact preview, explicit confirmation and result | Competing actions, hidden side effects and automatic submission on selection |

Use a single page heading on the canvas. Keep introductory copy only when it clarifies scope, privacy, an unfamiliar term or a consequence. A card groups one decision, form or independent object. Prefer aligned rows and fine separators inside a section. Avoid cards within cards and separate boxes for a heading and its own content. Decorative hairlines never replace the visible edge of a field or checkbox.

### Page templates (RF-02B)

Every workspace page picks one template from `src/components/shell/page-template.tsx` and draws its heading with `PageHeader`. Loading skeletons use the same widths, so a page does not change shape when it arrives.

| Template | Use | Width |
|---|---|---|
| Reading | A form or a detail page, such as a booking | One column of about 720px |
| List | A collection or a record with a supporting column, such as Home, Guests or a venue | About 1120px, with an optional rail from 1024px that drops below the content on a phone |
| Canvas | Seating, floor plans and comparison | The full width the shell allows |

- **One header pattern:** the serif title, an optional line under it (a count or one line of context), optional status badges, one main action and a three-dot menu. A heading is never inside a card.
- **Fewer boxes:** space and thin lines separate sections. Cards are for things you can open, move or select, or for one self-contained group.

### Action hierarchy

Default to one visible primary action and up to two secondary actions per active task area. Read-only views can have none. A dialog or selection mode takes priority while active. Navigation, search, scope, filters, checkboxes, save feedback and required safety information remain easy to reach.

| Intent | Treatment | Examples |
|---|---|---|
| Frequent next action | The one filled deep-rose button (ADR-054) | Add guest, Record booking, Save draft |
| Frequent alternative | A neutral outline button or a quiet link, with a clear verb | Preview, Compare selected venues, Review changes |
| Infrequent command | Contextual three-dot button (⋮) for one page or record, labeled Actions for a selection | Rename, edit contact, export CSV, amend |
| Destructive or hard to reverse | Separated last group with danger text and a specific verb. Open the existing confirmation or consequence review | Remove guest, Cancel booking, Unpublish |

Keep a single useful secondary action directly accessible when space permits. Use **View** for presentation, **Filters** for narrowing results and **More actions** for commands. Never hide a primary workflow, an outstanding conflict or the only way to navigate behind an unlabeled icon. Only offer implemented actions the actor may perform. Omit empty menus. For a temporarily blocked action an authorized person needs, explain the prerequisite and link to the remedy.

### Three-dot menus and trays

- Align the trigger to the end of its own heading or row. Give it a 44×44 CSS pixel minimum target and a contextual name such as “More actions for Garden House”. Keep it available on touch and keyboard without hover. A row action must never also open the record or toggle selection.
- On desktop, use an anchored menu (`rounded-card`, `shadow-ambient-md`, arriving with `data-pop`). Flip or reposition near an edge, including inside scrollable tables. Enter or Space opens it, arrows move between commands, Escape cancels and restores focus, and Tab leaves cleanly. Use correct expanded state and menu semantics. Keep ordinary navigation links in a disclosure if full menu behavior is unnecessary.
- On phones, open a bottom sheet (`rounded-t-sheet`, `shadow-ambient-lg`) titled with the record or page. Use ordinary labeled actions inside an accessible modal dialog, a close control, contained focus and inert background. On tablets choose the presentation that fits the available space and input. Keep command names and order consistent.
- Close the menu before opening an edit or confirmation tray. Dismissing the menu must never activate the control underneath. Restore focus to the trigger on close or to the nearest surviving row or heading if a record disappears. Explain destructive impact before a separate confirmation. Enforce authorization on the server for every operation.
- Keep short edits in the phone sheet or desktop side tray. Use a dedicated page for long, dependent work such as a booking or import. Keep Cancel and Save reachable with the keyboard open. Expose invalid fields even inside collapsed sections, preserve drafts after errors, warn before discarding unsaved changes and announce each result once.

### Forms and sheets (RF-02E)

- **Pinned footer.** In a tray the main action and Cancel sit in a footer pinned to the bottom of the sheet, above the safe area and the on-screen keyboard. `TrayFooter` sets it; for a form that does not use it, `TrayButton` pins the row that holds the submit button and adds a Cancel when the footer has none. A form that also appears on a page keeps its plain layout there.
- **Required first.** Ask for what is required, then fold the rest under `MoreDetails` ("Add more details"). A closed group lists what has been filled in ("Filled in: Email, Phone"), and a field with an error opens it. One guest has no card to fold.
- **Segmented field.** `SegmentedField` is a radio group for two to four short choices (pricing basis, adult or child, yes or no, shuttle direction, table shape). A longer list stays a select. It is the form version of `SegmentedControl`, which switches views with links. Give an optional question an empty "Not set" option so the choice can be put back.
- **Units inside inputs.** `TextField` takes `prefix` and `suffix` ("$", "guests", "minutes"). The currency symbol comes from the wedding (`currencySymbol`). The unit is display only and is read as part of the field's description.
- **Plain notes (D10).** `NoteField` is a plain textarea for short notes: dietary and accessibility needs, guest and household notes, cost notes, and seating, shuttle and lodging notes. A formatted note opens as its text and is saved without formatting. Long notes (vendors, tasks, quotes, comments) stay `RichNoteField`.
- **Saving by itself.** A sheet says once, in its description, that changes save as they are made. Each field that saves itself shows `SavedMark` ("Saving…", then "Saved") beside its label and carries its own error.
- **Helper text** sits below its control in regular `body-sm` `ink-muted`, so it never offsets adjacent controls. Align adjacent field boxes.

### Collections, selection and detail

- Use one shared toolbar. Keep search and essential event scope visible. Use short placeholders with accessible labels. Let controls wrap at narrow widths. Show the applied filter count, removable criteria and Clear filters. Preserve the existing non-scripted navigation and filter fallback.
- Consolidate Table, List and Grid into **View**, in that order, showing the current choice. Offer sorting where supported and Comfortable or Compact row spacing for lists. With the Table, View also holds **Columns** (ADR-077): a tick box per column, saved at once for this browser and page, with Reset columns once changed; the name column always shows and is said so, not offered. List and Grid keep their own fields. Keep sortable table headings (sentence case, `body-sm` semibold, `ink-muted`), keyboard access, aligned numeric columns and the same available actions across views. Compact spacing reduces padding, never target size.
- Preserve the per-visit layout URL and the explicit browser default in Display. A one-time view change must not silently change another page's default. Keep sort, scope, filters, selected records, scroll and return location through navigation. Use a real link on the identifying name (ink, underlined on hover). A larger hit area must leave checkboxes, favorites, menus, text selection and modified clicks independent.
- Keep selection discoverable. At zero picks, remove the sticky action bar. With picks, show count, any hidden-by-filter count, Clear, the eligible primary action and permitted bulk actions. Reserve space for the bar and bottom navigation together. Show a consequence preview before a bulk write.
- Use a named disclosure with a short current value for secondary information. Keep critical warnings and missing required information visible when collapsed. A section switch changes the content and URL. A disclosure reveals local detail. A three-dot menu performs commands.

### Responsive composition

| Width | Layout target |
|---|---|
| 320–767 CSS px | One column, 20px side gutters, 28px serif page title. Use the shortest meaningful back link, one section control and a safe-area-aware bottom bar. |
| 768–1023 CSS px | Keep the mobile navigation until the sidebar fits. Add columns only where both remain useful. Allow a side tray if it leaves context visible. |
| 1024 CSS px and up | Sidebar, compact heading and aligned actions. Use the 36px page title and reserve the display size for editorial moments. Add a second column for related context or a live summary. |

Use readable 15–16px working text, 16px editable text on touch screens, and smaller type only for supporting labels or dense table data. Aim for 48px controls, with at least 44px interactive targets. Maintain visible keyboard focus, logical reading order, text equivalents for status and reduced motion.

Allow reflow at 320px and 200% zoom. Only two-dimensional content such as tables, comparison matrices and floor plans may need contained scrolling. Provide a usable list or equivalent alternative. Check the visible and tappable area with long names, browser zoom, software keyboard, safe areas, sticky bars and open menus. A page can have zero horizontal overflow and still have covered controls.

Keyboard focus is never hidden under the shell (WCAG 2.4.11). The workspace sets scroll padding for its sticky masthead and the phone bar, so the browser scrolls a focused control clear of them (`globals.css`). A bar pinned to the bottom of a page, such as `SaveBar`, the website's draft bar or a selection bar, carries `data-sticky-bar` so that padding grows to clear it too. A new sticky bar needs the same attribute, and its height must stay within the values in `globals.css`.

### Guest pages

The guest website, RSVP links and invitation pages are where the brand speaks most: display serif, the couple's photos, the ornament and gold are welcome there, within the same contrast and target rules. The website's three templates (`features/website/site-look.ts`, ADR-059) may each set their own heading style. Guest pages expose only explicitly published information.
