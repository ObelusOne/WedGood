# UX copy, sample content and synthetic demo

## Voice and tone

Warm, calm, clear, inclusive. Speak to the task rather than guilt or urgency. Use plain words like "Still owed", "Not yet confirmed", "Your next steps". Avoid congratulating users for spending more, gender assumptions, forced wedding date, manipulative notifications, or overpromising AI. Keep errors instructive and preserve inputs.

| Context | Suggested copy |
|---|---|
| Landing | Your wedding. Beautifully organized. / Discover, compare and bring every detail together. |
| CTA | Start planning / Explore your workspace |
| Onboarding names | Your names. / Just yours is enough to start. |
| Onboarding date | The date. / Have a date in mind? It's okay if you're still deciding. |
| Onboarding place | The place. / Where will it be? A city or region is plenty. |
| Onboarding guests and budget | Guests and budget. / Rough numbers are fine. Set them now, or come back when you're ready. |
| Onboarding events | What are you hosting? / Choose each event you're planning, or add your own. Dates can wait. Chips: Ceremony, Reception, Rehearsal dinner, Welcome party, Brunch; “Something else?” (Such as a golf outing or an after-party.) with “Add this event”; “Dates, if you know them” (Leave any blank; add it later.). The Events page's “Add several events” tray uses the same words (EVT-3). |
| Onboarding planning | Where are you in planning? / We'll start you in the right place. Everything else stays open. Choices: Just starting (We'll begin with your guest list.), We have a venue (Add it first, then the rest follows.), Most things are booked (See your team and what's left to choose.), Not sure (Same as just starting.) (PATH-2). |
| Onboarding close | Ready to start. / You can add or change anything later in Settings. Then “Your events: …” when there are any, one line: “Pacific Time · US dollars · Change”, and where Create leads: “Next, you'll start your guest list.” / “Next, you'll add your venue.” / “Next, you'll see your team and record what's booked.” |
| Dashboard unknown | Add a venue or guest to start bringing your plan together. |
| Discovery empty | Save a venue or vendor you love. Add a link or enter details yourself. |
| Unknown price | Pricing not confirmed. Ask the vendor for a full proposal. |
| Comparison | Compare based on the same guest count and inclusions. |
| Budget | This is an estimate, not a confirmed commitment. |
| RSVP | We'd love to know whether you can join us. |
| Seating | 4 confirmed guests still need a table. |
| Finalized layout stale | Guest responses changed after your last seating review. Review the layout before exporting. |
| Payment | Record a payment / This records a payment; it does not send money. |
| Package | Choose who will receive this plan. Preview what they'll see. |
| AI | Review these suggested updates before applying them. |
| Unsaved | We couldn't save this change. Your draft is still here. Try again. |
| Conflict | Someone updated this plan. Review the latest version before saving. |
| Permission | You don't have access to this section. Ask the workspace owner. |
| Provider absent | Email delivery isn't configured. Copy the invitation link instead. |
| Partial export | Includes known costs. Some required charges are still unconfirmed. |

## Workspace action labels

Use the same wording on desktop and mobile. Follow [action placement](04-UX-FLOWS.md#action-placement) and the [menu interaction rules](03-DESIGN.md#three-dot-menus-and-trays). Use sentence case and a specific verb. A command should describe what the next click actually does.

| Context | Wording and distinction |
|---|---|
| Page and row commands | Name the trigger “Guest list actions” or “More actions for Garden House”. Title the phone sheet with the record name. Use “Actions” with “3 selected” for bulk commands. |
| View and filters | Use “View” with the current layout and “Filters” with the applied count. Offer “Clear filters” separately from “Clear selection”. Show “2 selected, 1 hidden by filters” when applicable. |
| Short edits | Use “Save changes”, “Keep editing” and “Discard changes”. Name any separate save, such as “Save household”. On failure, explain what needs attention and keep the draft. |
| Selection and booking | “Preferred quote” identifies a preference. “Mark as chosen” records a decision. “Record booking” records an existing agreement. Show any hold and expiry separately. |
| Cancellation | “Cancellation amount not confirmed” followed by “We’re keeping $10,000 in your forecast until you know the final amount.” Substitute the actual formatted amount. Use “Review cancellation” for the detail link. Reserve “Still to pay” and “Expected back” for known amounts. |
| Destructive actions | Distinguish “Cancel booking” from “Entered by mistake”, and “Remove from reception” from “Remove from wedding”. Name the affected record, scope and consequences before confirmation. Offer a clear way back. |
| Search everything | The masthead button is “Search everything” (not “Search”, which the page's own field uses). The box says “Search by name or title”; before typing it lists only what this member may search (“Search venues, vendors, bookings and tasks by name or title.”). One letter: “Type at least 2 letters to search.” No match: “No matches for “x”. Search reads names and titles only.” Counts are said as “4 results”. Over the limit: “Searching too quickly. Try again in a moment.” Groups are plural kind names (Venues, Vendors, Bookings, Tasks, Events, Guests, Households); a recent item names its kind on the right. |
| Guests | Distinguish “Add guest”, “Add to event”, “Copy invitation link” and “Send email”. Only say “Sent” when the delivery workflow confirms that state. |
| Publication and sharing | Use “Save draft”, “Preview”, “Publish” and “Unpublish” for distinct steps. Show “Public” or “Invited guests only” near the content it qualifies. Label a dated package “Out of date” with the reason and a way to create a fresh copy. |

## Say each caveat once (RF-08A)

- **One home per caveat.** A screen states a qualification in one place. If a fact needs a long qualification ("“Shared” means you told us you shared the link, not that it was delivered or read"), the line says the short version and the rest sits behind an Info button (`InfoNote`) beside it. The same sentence is never repeated in a tray description, a form hint and a row.
- **Consequences stay in plain text.** What an action will do (it records a payment but moves no money; it replaces a link) is written next to the action, not behind an Info button. An Info button is for "this is not X", never for "this will do Y".
- **Say what is missing, then what to do.** An empty collection has a title that says what is missing, one line of help and at most one way forward. A viewer's version says what will appear there and offers no button (`CollectionEmpty`).
- **Short rows on a phone.** A list row names the thing, where it is, the figure that matters and at most one warning. Everything else is on the record.
- **Amounts.** Summaries and lists show a whole amount without cents ("$2,500") and real cents as they are ("$2,500.50"); inputs, ledgers, payment lines, exports and tables with aligned columns keep both digits. An unknown amount is "Not known yet" or "At least …", never $0.
- **Settings say who sees a choice once.** A page's heading line says what the page is for; one note under it says who a change reaches ("Shared with this wedding." or "Just you, in this browser."), and what that covers ("on every device", "does not follow you to another device") sits behind its Info button. A card on the landing page does not repeat what its group heading already says, and a page whose every card follows the browser says so once under the heading, not on each card. The one exception is a choice that differs from the rest of its page (the default view belongs to one wedding), which gets its own note.
- **Examples.** Money: "Payments are records you enter. The app never moves money." sits behind an Info button on Bookings and payments; the payment form says "This only records money that already moved. Nothing is sent." beside its button. Seating: "A sketch to plan with, not to scale." and, behind Info, "It is not a safety, aisle-width or venue clearance check." Invitations: the mail note says how links reach guests; "Shared" is explained once, on the Links line. Settings: People and access says in plain text who sees guest totals; "Totals only: never names, addresses, dietary or access notes…" is behind Info ("What guest totals leave out"). Guests: "No guests yet" with one line and Import a spreadsheet (Add a guest is in the heading); "No events yet" on invitations and emails with Add your first event; the bulk links page says "nothing is sent" once, beside the Create button; Guest emails keeps who-approves in its mode note and puts "why no reply link" behind Info. Share and Settings empty states: "No events yet" with one line and Add an event (an owner or partner) or a line saying where handoffs will appear (everyone else); "No invitations waiting. Invite someone above. Their invitation shows here until they join." with no second button, because the form is on the same page.

## One question per screen (RF-05A)

A guided flow that creates something (starting a wedding) asks one question on each screen and creates nothing until the last one.

- **Name the screen, don't number it.** The heading is the topic ("Your names", "The date", "The place", "Guests and budget", "Ready to start"); under it, one line in the second person. Never "Step 2 of 5": a screen can be added or skipped without a count going backwards.
- **Ask only what is needed to begin.** Names first, and only one name is required. Everything else can wait, and the flow says so ("Just yours is enough to start", "Rough numbers are fine").
- **"Not sure yet" is an answer.** A question that can wait has a button of exactly that label next to Continue. It stores an unknown (blank), never a zero, and moves on. Use it only where an unknown is allowed; the first screen has none.
- **Buttons.** "Continue" moves on and "Back" returns, keeping what was typed; Enter does what Continue does. The last screen's button is the verb, "Create workspace", and says "Creating…" while it works. A screen that fails its own check says what it needs in one sentence and stays, for example “Add your name, or your partner's, to continue.” When the server refuses an answer the flow returns to the screen that holds it, with the same sentence the Settings form would give.
- **Confirm what we guessed in one line.** The time zone comes from the device and the currency from a default; the closing screen shows "Pacific Time · US dollars" with a Change button, and a search box and currency list only when asked, or when the device cannot name its zone ("We couldn't tell your time zone from this device. Search for the one where the wedding will be.").
- **Same words in Settings.** The full form on Settings uses "Your name" and "Your partner's name", and keeps the wedding name field the guided flow leaves out ("Leave blank to use your names, like “Alex & Morgan”.").
- **Retry wording.** After a lost response: "We couldn't reach the server, so we can't tell whether your workspace was created. Your details are still here. Try again: it won't create a second one."

## Consistent demo data (fictional only)

Workspace: Alex & Morgan, wedding date 2027-05-22, America/Los_Angeles, USD target $40,000, target guest count 120. Fixed demo reference date 2026-11-19 gives 184 days to wedding (date-only difference). Demo mode must be labeled and segregated from real account data. Never seed fictional reviews or availability into live catalog.

Candidates (examples only): Vineyard Estate $8,500 rental, capacity 180; Coastal Terrace $12,000, 150; Garden House $6,500, 120. Compare scenarios under 120 guests; sample known totals $28,000/$33,200/$25,200 only if component rows support exact totals (include fees). Separate sample budget scenario from selected proposal; do not mix incompatible figures. Demo payment data can use $10,000 active venue commitment and $2,500 recorded payment with $7,500 owed. Budget simulator uses rules example $95 catering + $30 bar per guest, $20k fixed, 10% reserve. Demo guest roster may use 6 synthetic people (e.g. Avery Example, Jordan Example, Riley Example, Sam Example, Casey Example, Quinn Example): 4 accepted, 1 pending, 1 declined; households with distinct membership; meal counts 1 chicken, 2 vegetarian, 1 fish. Populate table assignments consistent with four accepted guests or build full separate fixture explicitly. Two events: ceremony/reception plus optional rehearsal; invitations individually scoped.

Use stable fixture IDs and deterministic dates for tests; compute all dashboard figures from seeded records. Do not hardcode disconnected counts or show dummy toast success. If demo backend not configured, label it local-only synthetic prototype and disable live send/share/payment actions. Use original geometric placeholder images with alt text in local repository; replace with authorized editorial photos when available.

## Interaction delight

Optional celebrations for booking, checklist milestones and RSVP completion; reduced-motion respected. Small progress summaries and next actions rather than endless feeds. Personalize workspace palette only within contrast-safe tokens. Allow notification settings and dismissal of recommendations. Do not use a fabricated quote, testimonial or star rating to enhance design.
