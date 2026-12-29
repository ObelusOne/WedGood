---
name: Vow & Bloom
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
typography:
  display-lg:
    fontFamily: EB Garamond
    fontSize: 3.5rem
    fontWeight: '400'
    lineHeight: 4rem
    letterSpacing: -0.01em
  display-lg-mobile:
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
  headline-lg-mobile:
    fontFamily: EB Garamond
    fontSize: 1.75rem
    fontWeight: '400'
    lineHeight: 2.25rem
  headline-md:
    fontFamily: EB Garamond
    fontSize: 1.5rem
    fontWeight: '500'
    lineHeight: 2rem
  headline-sm:
    fontFamily: EB Garamond
    fontSize: 1.25rem
    fontWeight: '600'
    lineHeight: 1.75rem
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
    letterSpacing: 0.04em
  label-md:
    fontFamily: Manrope
    fontSize: 0.75rem
    fontWeight: '600'
    lineHeight: 1rem
    letterSpacing: 0.06em
  label-sm:
    fontFamily: Manrope
    fontSize: 0.6875rem
    fontWeight: '600'
    lineHeight: 0.875rem
    letterSpacing: 0.08em
rounded:
  sm: 0.125rem
  DEFAULT: 0.25rem
  md: 0.375rem
  lg: 0.5rem
  xl: 0.75rem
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

## Workspace design standard

Use this standard for new UI and for the redesign in [the implementation plan](20-UX-IMPLEMENTATION-PLAN.md). [Flows](04-UX-FLOWS.md) specify screen content and actions. [Testing](12-TESTING.md) defines evidence. These are design targets. Check the [ledger](16-IMPLEMENTATION-STATUS.md) and the running app for current behavior. See ADR-051 for changes to earlier presentation decisions.

**Give each visit one clear next step.** A couple should be able to tell which wedding, event or record they are working on, what needs a decision and what will happen if they act. Use richer typography and imagery on Home, boards, venue overviews, guest pages and confirmations. Give the space back to names, dates, costs and exceptions on working screens.

### Anatomy of a screen

| Pattern | Reading and focus order | Remove from the default view |
|---|---|---|
| Home | Wedding and date, compact planning progress, Next up, two follow-ups, linked summaries and events | Repeated recommendations, six full-size progress cards and empty dashboard panels |
| Collection | Title and count, primary action, search and scope, filters and View, active criteria, records | Instructions for obvious controls, repeated headings and an idle bulk toolbar |
| Record | Back to the parent, name, status and relevant warning, next action, section navigation, details | Repeated full photos, a form for every editable fact and duplicate navigation |
| Short edit | Task title and record context, labeled controls, field feedback, Cancel and Save | Unrelated tools, the global add control over a dialog and stacked dialogs |
| Consequential flow | Scope and purpose, short revisitable sections, impact preview, explicit confirmation and result | Competing actions, hidden side effects and automatic submission on selection |

Use a single page heading on the canvas. Keep introductory copy only when it clarifies scope, privacy, an unfamiliar term or a consequence. A card groups one decision, form or independent object. Prefer aligned rows and fine separators inside a section. Avoid cards within cards and separate boxes for a heading and its own content. Decorative hairlines never replace visible control boundaries.

### Page templates and type (RF-02B)

Every workspace page picks one template from `src/components/shell/page-template.tsx` and draws its heading with `PageHeader`. Loading skeletons use the same widths, so a page does not change shape when it arrives.

| Template | Use | Width |
|---|---|---|
| Reading | A form or a detail page, such as a booking | One column of about 720px |
| List | A collection or a record with a supporting column, such as Home, Guests or a venue | About 1120px, with an optional rail from 1024px that drops below the content on a phone |
| Canvas | Seating, floor plans and comparison | The full width the shell allows |

- **One header pattern:** the title, an optional line under it (a count or one line of context), optional status badges, one main action and a three-dot menu. A heading is never inside a card.
- **Fewer boxes:** space and thin lines separate sections. Cards are for things you can open, move or select.
- **Type:** at most five sizes on a page and none under 12px (`label-sm` is 12px). On the pilot screens the five are the title, 20px section headings, 15px body, 14px controls and 13px small text. Helper text is regular, not italic.
- **Loading and errors (RF-01A):** each error boundary (the workspace, the RSVP, the public website and the root, plus `global-error`) shows a warm message with "Try again", a way home and a reference code. A server error's message is never shown, and a guest route's error says the same thing for every failure. A link to a slow page shows a small pending dot inside the link. Route-level skeletons (`PageSkeleton`) exist but are not wired to routes: see the ledger.

### Action hierarchy

Default to one visible primary action and up to two secondary actions per active task area. Read-only views can have none. A dialog or selection mode takes priority while active. Navigation, search, scope, filters, checkboxes, save feedback and required safety information remain easy to reach.

| Intent | Treatment | Examples |
|---|---|---|
| Frequent next action | The one filled button: deep rose with white text (ADR-054). Every other action is an outline or a quiet link | Add guest, Record booking, Save draft |
| Frequent alternative | Text link or quiet outline, with a clear verb | Preview, Compare selected venues, Review changes |
| Infrequent command | Contextual three-dot button (⋮) for one page or record, labeled Actions for a selection | Rename, edit contact, export CSV, amend |
| Destructive or hard to reverse | Separated last group with danger text and a specific verb. Open the existing confirmation or consequence review | Remove guest, Cancel booking, Unpublish |

Keep a single useful secondary action directly accessible when space permits. Use **View** for presentation, **Filters** for narrowing results and **More actions** for commands. Never hide a primary workflow, an outstanding conflict or the only way to navigate behind an unlabeled icon. Only offer implemented actions the actor may perform. Omit empty menus. For a temporarily blocked action an authorized person needs, explain the prerequisite and link to the remedy.

### Three-dot menus and trays

- Align the trigger to the end of its own heading or row. Give it a 44×44 CSS pixel minimum target and a contextual name such as “More actions for Garden House”. Keep it available on touch and keyboard without hover. A row action must never also open the record or toggle selection.
- On desktop, use an anchored menu. Flip or reposition near an edge, including inside scrollable tables. Enter or Space opens it, arrows move between commands, Escape cancels and restores focus, and Tab leaves cleanly. Use correct expanded state and menu semantics. Keep ordinary navigation links in a disclosure if full menu behavior is unnecessary.
- On phones, open a bottom sheet titled with the record or page. Use ordinary labeled actions inside an accessible modal dialog, a close control, contained focus and inert background. On tablets choose the presentation that fits the available space and input. Keep command names and order consistent.
- Close the menu before opening an edit or confirmation tray. Dismissing the menu must never activate the control underneath. Restore focus to the trigger on close or to the nearest surviving row or heading if a record disappears. Explain destructive impact before a separate confirmation. Enforce authorization on the server for every operation.
- Keep short edits in the existing phone sheet or desktop side panel. Use a dedicated page for long, dependent work such as a booking or import. Keep Cancel and Save reachable with the keyboard open. Expose invalid fields even inside collapsed sections, preserve drafts after errors, warn before discarding unsaved changes and announce each result once.

### Forms and sheets (RF-02E)

- **Pinned footer.** In a tray the main action and Cancel sit in a footer pinned to the bottom of the sheet, above the safe area and the on-screen keyboard. `TrayFooter` sets it; for a form that does not use it, `TrayButton` pins the row that holds the submit button and adds a Cancel when the footer has none. A form that also appears on a page keeps its plain layout there.
- **Required first.** Ask for what is required, then fold the rest under `MoreDetails` ("Add more details"). A closed group lists what has been filled in ("Filled in: Email, Phone"), and a field with an error opens it. One guest has no card to fold.
- **Segmented field.** `SegmentedField` is a radio group for two to four short choices (pricing basis, adult or child, yes or no, shuttle direction, table shape). A longer list stays a select. It is the form version of `SegmentedControl`, which switches views with links. Give an optional question an empty "Not set" option so the choice can be put back.
- **Units inside inputs.** `TextField` takes `prefix` and `suffix` ("$", "guests", "minutes"). The currency symbol comes from the wedding (`currencySymbol`). The unit is display only and is read as part of the field's description.
- **Plain notes (D10).** `NoteField` is a plain textarea for short notes: dietary and accessibility needs, guest and household notes, cost notes, and seating, shuttle and lodging notes. A formatted note opens as its text and is saved without formatting. Long notes (vendors, tasks, quotes, comments) stay `RichNoteField`.
- **Saving by itself.** A sheet says once, in its description, that changes save as they are made. Each field that saves itself shows `SavedMark` ("Saving…", then "Saved") beside its label and carries its own error.

### Collections, selection and detail

- Use one shared toolbar. Keep search and essential event scope visible. Use short placeholders with accessible labels. Let controls wrap at narrow widths. Show the applied filter count, removable criteria and Clear filters. Preserve the existing non-scripted navigation and filter fallback.
- Consolidate Table, List and Grid into **View**, in that order, showing the current choice. Offer sorting where supported and Comfortable or Compact row spacing for lists. With the Table, View also holds **Columns** (ADR-077): a tick box per column, saved at once for this browser and page, with Reset columns once changed; the name column always shows and is said so, not offered. List and Grid keep their own fields. Keep sortable table headings, keyboard access, aligned numeric columns and the same available actions across views. Compact spacing reduces padding, never target size.
- Preserve the per-visit layout URL and the explicit browser default in Display. A one-time view change must not silently change another page's default. Keep sort, scope, filters, selected records, scroll and return location through navigation. Use a real link on the identifying name. A larger hit area must leave checkboxes, favorites, menus, text selection and modified clicks independent.
- Keep selection discoverable. At zero picks, remove the sticky action bar. With picks, show count, any hidden-by-filter count, Clear, the eligible primary action and permitted bulk actions. Reserve space for the bar and bottom navigation together. Show a consequence preview before a bulk write.
- Use a named disclosure with a short current value for secondary information. Keep critical warnings and missing required information visible when collapsed. A section switch changes the content and URL. A disclosure reveals local detail. A three-dot menu performs commands.

### Responsive composition

| Width | Layout target |
|---|---|
| 320–767 CSS px | One column, 16–20px side gutters, 28–32px working title. Use the shortest meaningful back link, one section control and a safe-area-aware bottom bar. |
| 768–1023 CSS px | Keep the mobile navigation until the sidebar fits. Add columns only where both remain useful. Allow a side panel if it leaves context visible. |
| 1024 CSS px and up | Sidebar, compact heading and aligned actions. Use 36–44px working titles and reserve the display size for editorial moments. Add a second column for related context or a live summary. |

These values guide selection of semantic tokens. Preserve the original Stitch palette and extend semantic aliases in `src/styles/tokens.css` only where needed. Use readable 15–16px working text, 16px editable text on phones, and smaller type only for supporting labels or dense table data. Use clear labels and tabular digits for money. Aim for 48px controls, with at least 44px interactive targets. Maintain visible keyboard focus, logical reading order, text equivalents for status and reduced motion.

Allow reflow at 320px and 200% zoom. Only two-dimensional content such as tables, comparison matrices and floor plans may need contained scrolling. Provide a usable list or equivalent alternative. Check the visible and tappable area with long names, browser zoom, software keyboard, safe areas, sticky bars and open menus. A page can have zero horizontal overflow and still have covered controls.

Keyboard focus is never hidden under the shell (WCAG 2.4.11). The workspace sets scroll padding for its sticky masthead and the phone bar, so the browser scrolls a focused control clear of them (`globals.css`). A bar pinned to the bottom of a page, such as `SaveBar`, the website's draft bar or a selection bar, carries `data-sticky-bar` so that padding grows to clear it too. A new sticky bar needs the same attribute, and its height must stay within the values in `globals.css`.

## Brand & Style

This design system embodies the intimacy, composure, and timeless beauty of bespoke editorial stationery. Designed for high-end wedding curation, the aesthetic balances warm classical refinement with contemporary operational clarity. 

The visual style merges **Couture Editorial Minimalism** with tactile, heirloom-grade digital craft. Whitespace is treated as breathing room to dissipate planning anxiety, replaced with warm champagne tones rather than sterile stark whites. Typography honors literary tradition through delicate Roman proportions while maintaining crisp modern legibility for intricate logistics. Every surface conveys quiet confidence, grace, and deliberate intentionality.

## Colors

The palette draws inspiration from fine pressed floral paper, vintage silk ribbons, and formal garden architecture:

- **Primary (`#D88C9A`)**: Soft dusty blush rose. Since ADR-054 it marks *selection*, not buttons: selected chips and toggles, highlighted rows and the navigation selection (in its pale tint). Text on solid blush is always warm charcoal `#1B1C1A` (6.63:1), never white (2.58:1).
- **Deep rose (`#8B4B58`)**: Deep dusty rose (the Stitch `primary` token) with white text (6.47:1). The one filled main action on each screen (ADR-054), also the colour of text links and outlined buttons. In dark, the light rose `#EFBDC7` with a dark label.
- **Secondary (`#3D5A50`)**: Deep eucalyptus. Progress indicators, confirmed statuses, focus indicators and checkboxes. Never a button fill or an outline (ADR-054).
- **Tertiary (`#D4AF37`)**: Antique leaf gold. Decorative accent only: ornaments, ceremonial milestones and VIP markers. It is too light for text or for a component boundary (2.0:1 on ivory), so any gold-marked status also needs a text label in an accessible colour.
- **Neutrals (`#FAF8F5` to `#2D2B2A`)**: The canvas is grounded in layered champagne and warm linen tints (`#FAF8F5`, `#F5F0EA`), complemented by warm alabaster hairlines (`#EAE3D9`) for decorative separation only. Text avoids pure black, using warm charcoal (`#1B1C1A` body, `#524345` secondary text).

### Semantic application aliases (ADR-014)

The YAML tokens above are the original Google Stitch Vow & Bloom tokens. They are preserved verbatim as `--stitch-*` custom properties in `src/styles/tokens.css`. Application code uses only the semantic aliases defined in that file, never raw hex values or the raw tokens. Key aliases:

| Alias | Value | Use |
|---|---|---|
| `canvas` / `surface` / `surface-sunken` | `#fbf9f6` / `#ffffff` / `#f5f3f0` | page, cards, inputs and quiet panels |
| `ink` / `ink-muted` | `#1b1c1a` / `#524345` | body and secondary text |
| `action-primary` / `on-action-primary` | `#d88c9a` / `#1b1c1a` | primary buttons (hover `#cc8090`, pressed `#c07080`) |
| `action-emphasis` / `on-action-emphasis` | `#8b4b58` / `#ffffff` | rose ink for text links and underlines; always the same values as `action-primary` |
| `action-secondary` / `on-action-secondary` | `#3d5a50` / `#ffffff` | eucalyptus for progress, confirmed state and checkboxes. Not buttons (hover `#304c43`) |
| `focus` | `#3d5a50` | 2px focus outline, 2px offset (7.2:1 on canvas) |
| `border-control` | `#847375` | functional boundaries such as inputs and checkboxes (≥4:1 on canvas, white and linen) |
| `border-hairline` | `#eae3d9` | decorative card and section separation only |
| `accent-gold` | `#d4af37` | decoration only |

Every text, focus and functional-boundary pair is checked by `src/styles/tokens.test.ts` against WCAG 2.2 AA (4.5:1 text, 3:1 non-text). Disabled controls are exempt from contrast requirements, but they must still be identifiable and announced as disabled.

### Dark mode: Vow & Bloom by candlelight (ADR-041)

The same room after the candles are lit: warm umber instead of black, ivory instead of white, and the same blush, rose, eucalyptus and gold. Every alias above is a `light-dark()` pair, so components need no dark-specific classes. Use the semantic aliases and dark mode follows. Never add hardcoded colours or `dark:` variants.

| Alias | Dark value | Note |
|---|---|---|
| `canvas` / `surface` / `surface-sunken` / `surface-muted` | `#1c1917` / `#26211f` / `#161312` / `#2f2927` | cards lift lighter; inputs sink darker |
| `ink` / `ink-muted` | `#f3ede6` / `#c4b6b1` | warm ivory, never pure white |
| `action-primary` / `on-action-primary` | `#efbdc7` / `#3d1520` | the one main action: deep rose in light, light rose with a dark label in dark (ADR-054) |
| `action-emphasis` / `on-action-emphasis` | `#efbdc7` / `#3d1520` | rose lifted to a light tone, so it reads as link text; same as `action-primary` |
| `action-secondary` / `on-action-secondary` / `-subtle` | `#93c2b0` / `#0e231c` / `#203830` | eucalyptus lifted for progress and confirmed state |
| `nav-selected` / `nav-selected-bg` | `#f2b6c2` / `#45262e` | |
| `border-control` / `border-hairline` | `#958688` / `#3a3330` | |
| `danger` / `danger-bg` | `#ffb4ab` / `#4a1f1c` | |
| `accent-gold` | `#d4af37` | decoration only, as in light |

A person chooses Light, Dark or Match this device for themselves (moon/sun button in the header, or Display settings). Guest pages (website, RSVP links) use the couple's choice from the Website page, light by default. PDFs and exports stay light.

## Typography

The typography couples the graceful historic cadence of **EB Garamond** with the architectural balance and legibility of **Manrope**.

- **Editorial Serifs (EB Garamond)**: Expressive, poetic, and dignified. Used exclusively for overarching titles, section introductions, date counters, and editorial narrative. Never condensed or heavily tracked out.
- **Modern Grotesque (Manrope)**: Employed across dashboards, schedule timelines, guest lists, budgets, and interactive buttons. Medium to semi-bold weights maintain crisp readability in compact data contexts.
- **Labels & Micro-copy**: Set in uppercase or small caps with gentle letter spacing (`0.04em`–`0.08em`) to mirror luxury house cataloguing and bespoke invitation engravings.

## Layout & Spacing

The layout operates on a generous 12-column grid designed for airy visual cadence and structured data alignment. 

- **Outer Margins**: Expansive outer margins (`margin`: `3rem` on desktop, tapering to `1.25rem` on mobile) create a matted frame reminiscent of fine archival prints.
- **Rhythm**: Internal spacing defaults to multiples of `0.5rem` (`8px`), with expanded structural gaps (`space-xl` and `space-2xl`) between high-level milestones and editorial vignettes to prevent visual crowding during complex management workflows.
- **Breakpoints**: 
  - **Mobile (< 768px)**: Single-column flows with unified horizontal padding (normally `1.25rem`, down to `1rem` on narrow screens) and edge-pinned bottom sheets.
  - **Tablet (768px–1023px)**: 6-column arrangements with mobile navigation and optional secondary panels.
  - **Desktop (≥1024px)**: 12-column layouts allowing side-by-side seating floorplans, vendor portfolios, and master checklists.

## Elevation & Depth

Visual hierarchy is crafted through soft physical layering rather than heavy synthetic drop shadows:

- **Tonal Stacking**: Cards and modal surfaces layer white and ultra-pale linen tones (`#FFFFFF` over `#FAF8F5`) complemented by hair-thin, low-contrast ghost borders (`1px solid #EAE3D9`).
- **Warm Ambient Shadows**: Where physical separation is required (such as floating guest cards, active seating tokens, and elevated drawer panels), shadows are ultra-diffused, using warm charcoal with faint rose undertones (`rgba(45, 43, 42, 0.04)` to `rgba(45, 43, 42, 0.08)`) with wide blurs (16px to 32px) and minimal y-axis offsets.
- **Frosted Translucency**: Sticky navigation headers and calendar filters feature a high-blur parchment glass effect (`backdrop-filter: blur(12px); background-color: rgba(250, 248, 245, 0.88)`), sustaining continuity with content underneath.

## Shapes

The shape system honors refined stationery cuts. A base radius (`roundedness: 1`, giving `0.25rem` / `4px` default corners) produces crisp, tailored contours that evoke heavy deckle-edged paper and precision-cut cardstock. 

- **Panels & Containers**: Micro-radii (`0.25rem` base, up to `0.5rem` on large master cards) maintain architectural structure and discipline.
- **Status Markers & Filters**: A status is a coloured dot and one or two words in sentence case, not an uppercase pill (RF-02D, ADR-054). The dot is decorative, so the label alone carries the meaning. Selected filter chips are blush.

## Components

### Buttons & Interactive Controls
- **Primary Buttons**: The one filled button on a screen: deep dusty rose (`#8B4B58`) with white text (a light rose with a dark label in dark theme), featuring `0.25rem` corner radius, `space-sm` vertical by `space-lg` horizontal padding, a minimum 44px target height (48px default), and a hover transition to a deeper rose.
- **Selected chips and toggles**: Solid blush (`#D88C9A`) with warm charcoal text, set with `aria-pressed` on an outline button, or the segmented control for modes inside a canvas.
- **Outline Buttons**: Every other action. A transparent surface with a `1px` deep-rose border and deep-rose text. Eucalyptus is no longer used for buttons.
- **Focus**: Every interactive element shows a visible 2px eucalyptus outline with a 2px offset on keyboard focus; focus is never removed without a replacement.
- **Tertiary / Text Actions**: Understated links set in Manrope semi-bold with a subtle baseline underline that expands on hover.

### Cards & Planning Modules
- **Master Cards**: Backed with crisp white `#FFFFFF`, bordered with `1px solid #EAE3D9`, using micro-radius `0.375rem`. Interior padding is generous (`space-lg` to `space-xl`).
- **Timeline & Schedule Cards**: Chronological milestone tracks utilize delicate vertical lines in deep eucalyptus sage (`#3D5A50`) with blush circular nodal checkpoints.

### Chips & Badges
- **Status Tags**: A 8px dot (rose for pending, eucalyptus for confirmed, gold for ceremony or VIP, grey for neutral, red for danger) followed by one or two words of ordinary ink text. Longer explanations go in a visible line beside it, never a tooltip.
- **Sentence warnings** (`Badge sentence`, ADR-052): a warning worded as a sentence is a line of text with an icon, never a pill. An urgent warning is bold in the danger colour with a triangle. Anything else is ordinary ink with a muted circle or info icon. Urgent ones come first. This keeps a row of warnings ordered and stops it reading like a row of buttons, in both themes. A status that a member can change is its pill with a chevron, opening the controls in a tray.

### Form Inputs & Selectors
- **Input Fields**: Restful linen-tinted inputs with a warm taupe boundary (`#847375`, which meets the 3:1 non-text contrast that the softer `#EAE3D9` does not), transitioning to a crisp eucalyptus outline (`#3D5A50`) on focus. Placeholder text uses `ink-muted` and is never the only label.
- **Checkboxes & Radios**: Square micro-rounded checkboxes (`0.25rem`) and circular radios bordered in `#3D5A50`. When checked, they fill with deep sage green and display an ivory botanical check.

### Specialized Planning Elements
- **Seating & Table Arranger**: Crisp geometric and circular table representations with subtle outline borders, populated by miniature guest chips that snap into place with warm ambient drop shadows.
- **Progress & Budget Gauges**: Slender, elegant 4px-thick progress bars with soft blush tracks filled with deep eucalyptus (5.85:1 against the track). Gold may decorate but never carries the measured value, and the value is always available as text.
- **Navigation Chrome**: Slim top masthead bearing the serif hallmark, accented by a warm champagne border and blur effect.
Form helper text belongs below its control, in smaller italic muted text. Shared text, select, textarea and rich-note fields follow this rule so helper text does not offset adjacent controls. Keep labels above controls and align adjacent field boxes.
