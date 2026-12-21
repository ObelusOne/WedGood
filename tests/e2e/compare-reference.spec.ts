import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";

// RD-04C: quote comparison and quick comparison against the real local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for compare-reference specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const SHOTS = process.env.RD_SHOTS;

async function appUser(label: string): Promise<TestUser> {
  const email = `${label}-${randomUUID()}@example.test`;
  const { data, error } = await adminClient().auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  const client = anonClient();
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;
  return { id: data.user.id, email, client };
}

async function signInViaUi(page: Page, user: { email: string }) {
  await page.goto("/sign-in");
  await page.getByLabel(/^Email/).fill(user.email);
  await page.getByLabel(/^Password/).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/sign-in"));
}

async function rpc<T>(user: TestUser, fn: string, args: Record<string, unknown>): Promise<T> {
  const r = await user.client.rpc(fn, args);
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data as T;
}

type Line = {
  description: string;
  amount: number | null;
  required?: boolean;
  evidence?: string;
};

async function venueQuote(
  owner: TestUser,
  wedding: string,
  name: string,
  seated: number | null,
  lines: Line[],
  quote: { receivedOn?: string; validUntil?: string; sourceUrl?: string } = {},
): Promise<{ candidate: string; proposal: string }> {
  const candidate = await rpc<string>(owner, "create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: name,
    ...(seated !== null && { p_seated_capacity: seated }),
  });
  const proposal = await rpc<string>(owner, "create_proposal", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_title: "Saturday package",
    ...(quote.receivedOn && { p_received_on: quote.receivedOn }),
    ...(quote.validUntil && { p_valid_until: quote.validUntil }),
    ...(quote.sourceUrl && { p_source_url: quote.sourceUrl }),
  });
  let v = 1;
  for (const l of lines) {
    await rpc(owner, "add_proposal_line", {
      p_wedding: wedding,
      p_proposal: proposal,
      p_expected_version: v,
      p_description: l.description,
      p_cost_mode: "fixed",
      p_required: l.required ?? true,
      ...(l.amount !== null && { p_amount_minor: l.amount }),
      ...(l.evidence && { p_evidence: l.evidence }),
    });
    v += 1;
  }
  return { candidate, proposal };
}

/**
 * The reference fixture: 100 guests priced for the Reception, four venue quotes.
 * Garden House: $5,000 known plus an unknown service charge, an optional $300 late licence, evidence.
 * Orchard and Hill House: $4,500 each, complete, rated the same (a tie).
 * Tiny Barn: $4,000, seats 80 (capacity failure).
 */
async function fixture(label: string) {
  const owner = await appUser(label);
  const wedding = await createWedding(owner, { name: "Compare reference", guests: 100 });
  const reception = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception" },
  });
  const garden = await venueQuote(
    owner,
    wedding,
    "Garden House",
    120,
    [
      { description: "Venue hire", amount: 500000, evidence: "Page 2 of their PDF" },
      { description: "Service charge", amount: null },
      { description: "Late licence", amount: 30000, required: false },
    ],
    { receivedOn: "2026-11-02", validUntil: "2027-01-31", sourceUrl: "https://example.com/gh.pdf" },
  );
  const orchard = await venueQuote(owner, wedding, "Orchard", null, [
    { description: "Hire", amount: 450000 },
  ]);
  const hill = await venueQuote(owner, wedding, "Hill House", 150, [
    { description: "Hire", amount: 450000 },
  ]);
  const barn = await venueQuote(owner, wedding, "Tiny Barn", 80, [
    { description: "Hire", amount: 400000 },
  ]);
  const comparison = await rpc<string>(owner, "create_comparison", {
    p_wedding: wedding,
    p_title: "Reception venues",
    p_guest_count: 100,
    p_proposals: [garden.proposal, orchard.proposal, hill.proposal, barn.proposal],
    p_criteria: [
      { id: "style", label: "Style", weight: 6 },
      { id: "service", label: "Service", weight: 4 },
    ],
    p_count_event: reception,
  });
  const options = await withSuperuser(
    async (db) =>
      (
        await db.query<{ id: string; proposal_id: string }>(
          "select id, proposal_id from public.comparison_options where comparison_id = $1",
          [comparison],
        )
      ).rows,
  );
  const opt = (proposal: string) => options.find((o) => o.proposal_id === proposal)!.id;
  await rpc(owner, "set_comparison_ratings", {
    p_wedding: wedding,
    p_comparison: comparison,
    p_expected_version: 1,
    p_ratings: {
      [opt(garden.proposal)]: { style: 90, service: 90 },
      [opt(orchard.proposal)]: { style: 80, service: 70 },
      [opt(hill.proposal)]: { style: 80, service: 70 },
      [opt(barn.proposal)]: { style: 95, service: 95 },
    },
  });
  return { owner, wedding, reception, comparison, garden, orchard, hill, barn };
}

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

async function noOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label} overflow`).toBeLessThanOrEqual(0);
}

/** The element at a control's centre is the control or inside it (nothing covers it). */
async function reachable(page: Page, locator: ReturnType<Page["locator"]>) {
  await locator.scrollIntoViewIfNeeded();
  const hit = await locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { ok: top !== null && (el === top || el.contains(top)), h: r.height, w: r.width };
  });
  expect(hit.ok).toBe(true);
  expect(Math.min(hit.h, hit.w)).toBeGreaterThanOrEqual(44);
}

const scalar = (sql: string, params: unknown[]) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows[0]?.v as unknown);

test("desktop matrix keeps scope, unknowns, exclusions, evidence, hard limits and honest ties", async ({
  page,
}) => {
  const f = await fixture("cmp-ref-matrix");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${f.wedding}/discover/compare/${f.comparison}`);

  await expect(page.getByRole("heading", { level: 1, name: "Reception venues" })).toBeVisible();
  await expect(page.getByTestId("comparison-scope")).toHaveText(
    "100 guests · USD · Count from Reception",
  );
  const table = page.getByTestId("quote-matrix").getByRole("table");
  await expect(table).toBeVisible();
  await expect(page.getByTestId("quote-option").first()).toBeHidden();
  await expect(table.getByRole("columnheader")).toHaveText([
    /Garden House/,
    /Orchard/,
    /Hill House/,
    /Tiny Barn/,
  ]);
  await expect(table.getByRole("rowheader")).toHaveText([
    /^Required costs we know/,
    /^Not known yet/,
    /^Not included/,
    /^Seats/,
    /^Your preference/,
    /^Rank/,
    /^Evidence/,
  ]);
  const row = (name: string) =>
    table
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${name}`) }) });
  const cell = (name: string, i: number) => row(name).getByRole("cell").nth(i);

  // Known and unknown apart; an unknown charge means no "lowest" claim.
  await expect(cell("Required costs we know", 0)).toContainText("$5,000.00");
  await expect(cell("Required costs we know", 0)).toContainText(
    "1 required cost is still unknown, so this is not the full price.",
  );
  await expect(cell("Not known yet", 0)).toContainText("Service charge: not known yet");
  await expect(cell("Not known yet", 1)).toHaveText("Nothing missing");
  await expect(page.getByText("Lowest known", { exact: true })).toHaveCount(0);
  // Exclusions stay out of the total.
  await expect(cell("Not included", 0)).toHaveText("Late licence: $300.00");
  // Capacity is a hard limit beside the score, which stays the couple's own.
  await expect(cell("Seats", 3)).toContainText(
    "Seats only 80, which is 20 short of your 100 guests",
  );
  await expect(cell("Seats", 1)).toHaveText("Not entered, so fit is unknown");
  await expect(cell("Your preference", 3)).toContainText("95 out of 100");
  await expect(cell("Rank", 3)).toContainText("Not ranked: it doesn't seat your guest count.");
  await expect(table.getByRole("columnheader").nth(3)).toContainText("Doesn't fit");
  // Equal scores are a tie, never first and second.
  await expect(cell("Rank", 1)).toContainText("Tied for #1");
  await expect(cell("Rank", 2)).toContainText("Tied for #1");
  await expect(page.getByText("Ranked #2")).toHaveCount(0);
  await expect(cell("Rank", 0)).toContainText("Not ranked: required costs are still unknown");
  // Evidence as recorded.
  await expect(cell("Evidence", 0)).toContainText(
    "Received Nov 2, 2026 · Valid until Jan 31, 2027",
  );
  await expect(cell("Evidence", 0)).toContainText("Venue hire: Page 2 of their PDF");
  await expect(
    cell("Evidence", 0).getByRole("link", { name: /Open the quote \(example\.com\)/ }),
  ).toHaveAttribute("href", "https://example.com/gh.pdf");
  await expect(cell("Evidence", 1)).toHaveText("No source noted");
  // The column name opens the quote on its record.
  await expect(table.getByRole("link", { name: "Garden House: Saturday package" })).toHaveAttribute(
    "href",
    `/app/${f.wedding}/discover/${f.garden.candidate}?tab=quotes&quote=${f.garden.proposal}`,
  );
  // One primary action, two quiet ones, all reachable.
  for (const name of ["Pick a preferred quote", "Rate options", "Weights and settings"])
    await reachable(page, page.getByRole("button", { name }));
  await axe(page, "matrix@1280");
  await noOverflow(page, "matrix@1280");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/detail-1280.png`, fullPage: true });

  // Ranking with unknowns accepted: Garden House leads; the tie follows at #2.
  await page.getByRole("button", { name: "Weights and settings" }).click();
  const settings = page.getByRole("dialog", { name: "Weights and settings" });
  await settings.getByLabel(/^Rank options even when some required costs/).check();
  await settings.getByRole("button", { name: "Save settings" }).click();
  await expect(settings).toBeHidden();
  await expect(cell("Rank", 0)).toContainText("Ranked #1");
  await expect(cell("Rank", 1)).toContainText("Tied for #2");
  await expect(cell("Rank", 2)).toContainText("Tied for #2");
});

test("phones stack one card per option with every row named", async ({ page }) => {
  const f = await fixture("cmp-ref-phone");
  await signInViaUi(page, f.owner);
  for (const [w, h] of [
    [320, 640],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`/app/${f.wedding}/discover/compare/${f.comparison}`);
    await expect(page.getByTestId("quote-matrix").getByRole("table")).toBeHidden();
    const cards = page.getByTestId("quote-option");
    await expect(cards).toHaveCount(4);
    const boxes = await cards.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top };
      }),
    );
    for (const b of boxes) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(w);
    }
    expect(boxes.map((b) => b.top)).toEqual([...boxes.map((b) => b.top)].sort((a, b) => a - b));
    const barn = cards.filter({ hasText: /^Tiny Barn/ });
    await expect(barn.getByRole("heading", { level: 3, name: /Tiny Barn/ })).toBeVisible();
    await expect(barn).toContainText("SeatsSeats only 80");
    await expect(barn).toContainText("Doesn't fit");
    await expect(cards.filter({ hasText: /^Orchard/ })).toContainText("RankTied for #1");
    await reachable(page, page.getByRole("button", { name: "Pick a preferred quote" }));
    await axe(page, `stack@${w}`);
    await noOverflow(page, `stack@${w}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/detail-${w}.png`, fullPage: true });
  }
});

test("a quote in another currency is shown but not compared, ranked or preferable", async ({
  page,
}) => {
  const f = await fixture("cmp-ref-currency");
  await withSuperuser((db) =>
    db.query("update public.proposals set currency = 'EUR' where id = $1", [f.hill.proposal]),
  );
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${f.wedding}/discover/compare/${f.comparison}`);
  const table = page.getByTestId("quote-matrix").getByRole("table");
  const row = (name: string) =>
    table
      .getByRole("row")
      .filter({ has: page.getByRole("rowheader", { name: new RegExp(`^${name}`) }) });
  await expect(row("Required costs we know").getByRole("cell").nth(2)).toHaveText(
    "Priced in a different currency, so it isn't compared.",
  );
  await expect(row("Not known yet").getByRole("cell").nth(2)).toHaveText("Not compared");
  // Without the EUR quote there is no tie: Orchard ranks alone.
  await expect(row("Rank").getByRole("cell").nth(1)).toContainText("Ranked #1");
  await expect(page.getByText(/Tied for/)).toHaveCount(0);
  await page.getByRole("button", { name: "Pick a preferred quote" }).click();
  const tray = page.getByRole("dialog", { name: "Pick a preferred quote" });
  await expect(tray.getByRole("radio", { name: /^Hill House/ })).toBeDisabled();
  await expect(tray).toContainText(
    "Priced in a different currency, so it can't be preferred here.",
  );
  await axe(page, "currency tray");
});

test("preferred quote, Mark as chosen and Record booking stay three separate steps", async ({
  page,
}) => {
  const f = await fixture("cmp-ref-prefer");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  const path = `/app/${f.wedding}/discover/compare/${f.comparison}`;
  await page.goto(path);

  const open = page.getByRole("button", { name: "Pick a preferred quote" });
  await open.click();
  const tray = page.getByRole("dialog", { name: "Pick a preferred quote" });
  await expect(tray.getByRole("radio")).toHaveCount(4);
  await expect(tray.getByRole("button", { name: "Save preferred quote" })).toBeDisabled();
  await tray.getByRole("radio", { name: /^Tiny Barn/ }).check();
  const ack = tray.getByLabel(/I've read these warnings: this venue seats fewer/);
  await expect(ack).toBeVisible();
  await tray.getByRole("button", { name: "Save preferred quote" }).click();
  await expect(tray.getByRole("alert")).toContainText("confirm you've read the warnings");
  await expect(tray.getByRole("radio", { name: /^Tiny Barn/ })).toBeChecked();
  // Switching to a quote without warnings drops the acknowledgement.
  await tray.getByRole("radio", { name: /^Hill House/ }).check();
  await expect(tray.getByLabel(/I've read these warnings/)).toHaveCount(0);
  await axe(page, "prefer tray@390");
  await tray.getByRole("radio", { name: /^Hill House/ }).check();
  await tray.getByRole("button", { name: "Save preferred quote" }).click();
  await expect(tray).toBeHidden();
  await expect(
    page.getByText("Preferred quote saved. Nothing has been chosen or booked.").first(),
  ).toBeVisible();

  // Preferred only: the record is untouched and nothing is committed.
  const decision = page.getByRole("region", { name: "Preferred quote" });
  await expect(decision).toContainText("Hill House: Saturday package");
  await expect(decision.getByTestId("decision-steps")).toHaveText(
    /Preferred quote \(done\).*Marked as chosen \(not yet\).*Booking recorded \(not yet\)/,
  );
  await expect(page.getByTestId("quote-option").filter({ hasText: /^Hill House/ })).toContainText(
    "Preferred quote",
  );
  expect(
    await scalar("select stage v from public.candidates where id=$1", [f.hill.candidate]),
  ).not.toBe("chosen");
  expect(
    await scalar("select count(*)::int v from public.commitments where wedding_id=$1", [f.wedding]),
  ).toBe(0);
  await expect(page.getByRole("button", { name: "Change preferred quote" })).toBeVisible();

  // The record's Quotes tab says the same, and links back.
  await page.goto(
    `/app/${f.wedding}/discover/${f.hill.candidate}?tab=quotes&quote=${f.hill.proposal}`,
  );
  const preferredIn = page.getByTestId("preferred-in");
  await expect(preferredIn).toContainText("Preferred quote in Reception venues");
  await expect(preferredIn).toContainText("not chosen or booked");
  await expect(preferredIn.getByRole("link", { name: "Reception venues" })).toHaveAttribute(
    "href",
    path,
  );

  // Step two: Mark as chosen, from the comparison.
  await page.goto(path);
  await decision.getByRole("link", { name: "Mark Hill House as chosen" }).click();
  const choose = page.getByRole("dialog", { name: "Choose Hill House" });
  await choose.getByRole("button", { name: "Mark as chosen" }).click();
  await expect(page.getByText(/Marked as chosen\. Nothing is booked yet\./)).toBeVisible();
  await page.goto(path);
  await expect(decision.getByTestId("decision-steps")).toHaveText(
    /Preferred quote \(done\).*Marked as chosen \(done\).*Booking recorded \(not yet\)/,
  );
  // Choosing bumps the record's version, which the stored state can't tell from other edits: the
  // warning stays, and says so.
  await expect(decision.getByRole("status")).toContainText(
    "Marking Hill House as chosen counts as a change too",
  );
  // Step three is offered, and only offered: it opens the booking flow for this quote.
  await expect(decision.getByRole("link", { name: "Record the booking" })).toHaveAttribute(
    "href",
    `/app/${f.wedding}/discover/${f.hill.candidate}/book?proposal=${f.hill.proposal}`,
  );
  expect(
    await scalar("select count(*)::int v from public.commitments where wedding_id=$1", [f.wedding]),
  ).toBe(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/preferred-390.png`, fullPage: true });
});

test("quick comparison stacks on a phone and goes back to the same selection", async ({ page }) => {
  const f = await fixture("cmp-ref-quick");
  await signInViaUi(page, f.owner);
  await page.setViewportSize({ width: 390, height: 844 });
  const list = `/app/${f.wedding}/discover/venues?sort=name&dir=desc&spacing=compact`;
  await page.goto(list);
  const box = (name: string) => page.getByRole("checkbox", { name: `Select ${name}` });
  await box("Garden House").check();
  await box("Tiny Barn").check();
  await box("Orchard").check();
  const compare = page.getByTestId("compare-button");
  const back = new URL((await compare.getAttribute("href")) ?? "", "http://x").searchParams.get(
    "back",
  );
  expect(Object.fromEntries(new URLSearchParams(back ?? ""))).toEqual({
    sort: "name",
    dir: "desc",
    spacing: "compact",
  });
  await compare.click();
  await page.waitForURL(/\/discover\/venues\/compare\?/);
  await expect(page.getByRole("heading", { level: 1, name: "Compare venues" })).toBeVisible();

  // Stacked: no sideways region, values in one column, each named.
  const stack = page.getByTestId("side-by-side-stack");
  await expect(stack).toBeVisible();
  await expect(page.getByRole("region", { name: /scrolls sideways/ })).toHaveCount(0);
  const seated = stack.locator("div.border-t", { hasText: "Seated dinner" }).getByRole("listitem");
  const barnSeats = seated.filter({ hasText: "Tiny Barn" });
  await expect(seated).toHaveCount(3);
  await expect(barnSeats).toContainText("80 guests");
  await expect(barnSeats).toContainText("20 short of your target");
  // Read-only: no form controls in the comparison itself.
  await expect(stack.locator("input, select, textarea, button")).toHaveCount(0);
  await reachable(page, page.getByRole("link", { name: "Back to the selection" }));
  await axe(page, "quick@390");
  await noOverflow(page, "quick@390");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/quick-390.png`, fullPage: true });

  // Removing one keeps the way back.
  await stack.getByRole("link", { name: "Remove Orchard from comparison" }).click();
  await expect(stack.getByRole("link", { name: "Remove Orchard from comparison" })).toHaveCount(0);
  await expect(page).toHaveURL(/back=/);
  await page.getByRole("link", { name: "Back to the selection" }).click();
  await page.waitForURL(/\/discover\/venues\?/);
  const url = new URL(page.url());
  expect(url.searchParams.get("sort")).toBe("name");
  expect(url.searchParams.get("dir")).toBe("desc");
  expect(url.searchParams.get("spacing")).toBe("compact");
  await expect(box("Garden House")).toBeChecked();
  await expect(box("Tiny Barn")).toBeChecked();
  await expect(box("Orchard")).not.toBeChecked();
  await expect(page.getByRole("region", { name: "Selected venues" })).toContainText(
    "2 venues selected.",
  );

  // A tampered back link can only ever point at this list's own parameters.
  await page.goto(
    `/app/${f.wedding}/discover/venues/compare?ids=${f.garden.candidate}&ids=${f.barn.candidate}&back=${encodeURIComponent("q=x&next=https://evil.example")}`,
  );
  const tampered = await page
    .getByRole("link", { name: "Back to the selection" })
    .getAttribute("href");
  expect(tampered).toMatch(new RegExp(`^/app/${f.wedding}/discover/venues\\?q=x&picked=`));
  expect(tampered).not.toContain("evil");
});

test("a viewer reads the comparison without any way to change it", async ({ page }) => {
  const f = await fixture("cmp-ref-viewer");
  const viewer = await appUser("cmp-ref-viewer-v");
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')", [
      f.wedding,
      viewer.id,
    ]),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/app/${f.wedding}/discover/compare/${f.comparison}`);
  await expect(page.getByTestId("quote-option")).toHaveCount(4);
  await expect(
    page.getByRole("button", { name: /preferred quote|Rate options|Weights|Remove this/ }),
  ).toHaveCount(0);
  await expect(page.getByText(/You can view this/)).toBeVisible();
  await axe(page, "viewer@320");
  await noOverflow(page, "viewer@320");
});
