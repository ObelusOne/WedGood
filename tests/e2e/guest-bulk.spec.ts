import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";
import { addNew, chooseHousehold, householdField } from "./guest-add";
import { pinLayout } from "./pick";

// ADR-071: the guest list's Add new menu (Add a household), the always-visible household search,
// and bulk edits from tick boxes. Drives the real app against the local stack.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) throw new Error("CI must provide the local Supabase stack");
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");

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

async function rpc<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const r = await p;
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(results.violations.map((v) => `${label}: ${v.id}`)).toEqual([]);
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

type GuestRow = {
  full_name: string;
  household: string | null;
  age_group: string | null;
  tags: string[];
  archived: boolean;
  status: string | null;
  meal: string | null;
};
async function guests(w: string, event?: string): Promise<GuestRow[]> {
  return withSuperuser(
    async (db) =>
      (
        await db.query<GuestRow>(
          `select g.full_name, h.name as household, g.age_group, g.tags,
                  g.archived_at is not null as archived, m.rsvp_status as status, mo.name as meal
             from public.guests g
             left join public.households h on h.id = g.household_id
             left join public.invitation_members m
               on m.guest_id = g.id and m.event_id = $2 and m.active
             left join public.meal_options mo on mo.id = m.meal_option_id
            where g.wedding_id = $1 order by g.full_name`,
          [w, event ?? null],
        )
      ).rows,
  );
}

/** Four guests, one event with two meals, everyone but Dee invited. */
async function fixture(label: string) {
  const owner = await appUser(label);
  const w = await createWedding(owner, { name: "Bulk Wedding" });
  const event = await rpc<string>(
    owner.client.rpc("create_event", {
      p_wedding: w,
      p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
    }),
  );
  for (const meal of ["Fish", "Beef"]) {
    await rpc(
      owner.client.rpc("add_meal_option", { p_wedding: w, p_event_id: event, p_name: meal }),
    );
  }
  const ids: Record<string, string> = {};
  for (const [name, extra] of [
    ["Ana Example", { household: "The Examples" }],
    ["Ben Example", { household: "The Examples" }],
    ["Cat Sample", {}],
    ["Dee Sample", {}],
  ] as const) {
    ids[name] = await rpc<string>(
      owner.client.rpc("create_guest", { p_wedding: w, p_guest: { name, ...extra } }),
    );
  }
  await rpc(
    owner.client.rpc("create_invitations", {
      p_wedding: w,
      p_event_id: event,
      p_groups: [
        {
          guestIds: [ids["Ana Example"], ids["Ben Example"], ids["Cat Sample"]],
          householdId: null,
        },
      ],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(randomBytes(32).toString("base64url"))],
      p_idempotency_key: `key-${randomUUID()}`,
    }),
  );
  return { owner, w, event, ids };
}

const onList = async (w: string, event: string, name: string) =>
  (
    await withSuperuser((db) =>
      db.query(
        `select 1 from public.event_guests e join public.guests g on g.id = e.guest_id
          where g.wedding_id = $1 and e.event_id = $2 and g.full_name = $3`,
        [w, event, name],
      ),
    )
  ).rowCount === 1;

const tick = (page: Page, name: string) =>
  page.getByRole("checkbox", { name: `Select ${name}`, exact: true });

test("Add a household saves the household and its people together; the tray keeps input on an error", async ({
  page,
}) => {
  const { owner, w } = await fixture("bulk-household");
  await signInViaUi(page, owner);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`/app/${w}/guests`);
    await addNew(page, "Add a household");
    await axe(page, `add-household@${width}`);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
  }
  await addNew(page, "Add a household");
  const tray = page.getByRole("dialog", { name: "Add a household" });
  // A name already in use is refused and nothing typed is lost.
  await tray.getByLabel(/^Household name/).fill("the examples");
  await tray.getByLabel(/^Person 1 name/).fill("Eve Newhouse");
  await tray.getByRole("button", { name: "Add another person" }).click();
  await tray.getByLabel(/^Person 2 name/).fill("Fin Newhouse");
  await tray
    .getByRole("radiogroup", { name: "Person 2: adult or child" })
    .getByText("Child", { exact: true })
    .click();
  await tray.getByRole("button", { name: "Add household of 2" }).click();
  await expect(tray.getByText(/already have a household with that name/)).toBeVisible();
  await expect(tray.getByLabel(/^Person 2 name/)).toHaveValue("Fin Newhouse");
  await tray.getByLabel(/^Household name/).fill("The Newhouses");
  await tray.getByLabel(/^Mailing address/).fill("1 Example Lane");
  await tray.getByRole("button", { name: "Add household of 2" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Added The Newhouses with 2 guests.")).toBeVisible();
  // At 1280 the list is a table, where households are row bands rather than headings.
  await expect(page.getByTestId("guest-collection")).toContainText("The Newhouses");
  const rows = (await guests(w)).filter((r) => r.household === "The Newhouses");
  expect(rows.map((r) => [r.full_name, r.age_group])).toEqual([
    ["Eve Newhouse", null],
    ["Fin Newhouse", "child"],
  ]);
});

test("the household field is always in view: search an existing one or add a new one", async ({
  page,
}) => {
  const { owner, w } = await fixture("bulk-picker");
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests`);
  await addNew(page, "Add a guest");
  const tray = page.getByRole("dialog", { name: "Add a guest" });
  await expect(householdField(tray)).toBeVisible();
  await expect(tray.getByText("Add to a household", { exact: true })).toHaveCount(0);
  // Searching finds the existing household; typing a new name offers to add it.
  await householdField(tray).click();
  const search = tray.getByRole("combobox", { name: /^Search Household/ });
  await search.fill("examp");
  await expect(tray.getByRole("option", { name: "The Examples", exact: true })).toBeVisible();
  await search.fill("The Gardners");
  await expect(
    tray.getByRole("option", { name: "Add new household “The Gardners”" }),
  ).toBeVisible();
  await axe(page, "household-search@390");
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(householdField(tray)).toBeFocused();
  await chooseHousehold(tray, "The Gardners");
  await expect(householdField(tray)).toContainText("The Gardners");
  await expect(tray.getByText("The Gardners is new. It is created when you save.")).toBeVisible();
  await tray.getByLabel(/^Name/).fill("Gil Gardner");
  await tray.getByRole("button", { name: "Add guest", exact: true }).click();
  await expect(tray.getByText("1 guest added.")).toBeVisible();
  expect((await guests(w)).find((r) => r.full_name === "Gil Gardner")?.household).toBe(
    "The Gardners",
  );
});

test("bulk edit guest fields: preview first, nothing saved on cancel, one change for all", async ({
  page,
}) => {
  const { owner, w } = await fixture("bulk-fields");
  await signInViaUi(page, owner);
  await pinLayout(page, w, "list");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);
  // No bar until something is ticked.
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  await tick(page, "Ana Example").check();
  await tick(page, "Cat Sample").check();
  const bar = page.getByTestId("selection-bar");
  await expect(bar).toContainText("2 guests selected.");
  await expect(bar).toContainText("For replies or meals, choose an event above.");

  // Cancel saves nothing.
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Tags…" }).click();
  let tray = page.getByRole("dialog", { name: /^Tags: 2 guests/ });
  // Nobody has a tag yet, so there is nothing to remove and no Add | Remove switch.
  await expect(tray.getByRole("radiogroup", { name: "Tags" })).toHaveCount(0);
  await tray.getByLabel(/^Tag/).fill("Bridal party");
  await expect(tray.getByTestId("bulk-preview")).toContainText("2 will change.");
  await axe(page, "bulk-tag@1280");
  await tray.getByRole("button", { name: "Cancel" }).click();
  expect((await guests(w)).every((r) => r.tags.length === 0)).toBe(true);
  await expect(tick(page, "Ana Example")).toBeChecked();

  // Move both into a household; Ana's household changes, Cat joins.
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Move to a household…" }).click();
  tray = page.getByRole("dialog", { name: /^Move to a household: 2 guests/ });
  await tray.getByRole("button", { name: /^Household/ }).click();
  await tray.getByRole("combobox", { name: /^Search Household/ }).fill("The Bulks");
  await tray.getByRole("option", { name: "Add new household “The Bulks”" }).click();
  await expect(tray.getByTestId("bulk-preview")).toContainText(
    "Creates a new household, The Bulks.",
  );
  await tray.getByRole("button", { name: "Move to The Bulks (2)" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Moved 2 guests to The Bulks.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "The Bulks" })).toBeVisible();

  // Adult or child, and a tag, for the same two (the selection survives the refresh).
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Adult or child…" }).click();
  tray = page.getByRole("dialog", { name: /^Adult or child/ });
  await tray.getByLabel("Set to").selectOption("child");
  await tray.getByRole("button", { name: "Mark as children (2)" }).click();
  await expect(tray).toBeHidden();
  const rows = await guests(w);
  expect(rows.filter((r) => r.household === "The Bulks").map((r) => r.full_name)).toEqual([
    "Ana Example",
    "Cat Sample",
  ]);
  expect(rows.filter((r) => r.age_group === "child").map((r) => r.full_name)).toEqual([
    "Ana Example",
    "Cat Sample",
  ]);
  expect(rows.find((r) => r.full_name === "Ben Example")?.household).toBe("The Examples");

  // Tags is one tray: Add a tag to both, then the same tray's Remove takes it off again.
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Tags…" }).click();
  tray = page.getByRole("dialog", { name: /^Tags: 2 guests/ });
  await tray.getByLabel(/^Tag/).fill("Bridal party");
  await tray.getByRole("button", { name: /\(2\)$/ }).click();
  await expect(tray).toBeHidden();
  await expect.poll(async () => (await guests(w)).filter((r) => r.tags.length > 0).length).toBe(2);
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Tags…" }).click();
  await expect(tray.getByRole("radio", { name: "Add" })).toBeChecked();
  await tray.getByText("Remove", { exact: true }).click(); // the radio's label
  await expect(tray.getByLabel("Tag", { exact: true })).toHaveValue("Bridal party");
  await expect(tray.getByTestId("bulk-preview")).toContainText("2 will change.");
  await axe(page, "bulk-tag-remove@1280");
  await page.screenshot({ path: "test-results/screenshots/1280/bulk-tags-remove.png" });
  await tray.getByRole("button", { name: /\(2\)$/ }).click();
  await expect(tray).toBeHidden();
  await expect.poll(async () => (await guests(w)).filter((r) => r.tags.length > 0).length).toBe(0);

  // Clear removes the bar and puts focus on the first guest's tick box.
  await bar.getByRole("button", { name: "Clear selection" }).click();
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  await expect(tick(page, "Ana Example")).toBeFocused();
});

test("bulk reply and meal need the event and a reason; a decline keeps the list honest", async ({
  page,
}) => {
  const { owner, w, event } = await fixture("bulk-reply");
  await signInViaUi(page, owner);
  await pinLayout(page, w, "list");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests?event=${event}`);
  // On a phone the tick boxes wait for a first pick, made from the row's menu (ADR-071); then
  // every row shows one, and Select all appears in the bar.
  await expect(tick(page, "Ana Example")).toBeHidden();
  await expect(page.getByTestId("select-all")).toHaveCount(0);
  await page.getByRole("button", { name: "More actions for Ana Example" }).click();
  await page
    .getByRole("dialog", { name: "Ana Example" })
    .getByRole("button", { name: "Select", exact: true })
    .click();
  await expect(tick(page, "Ana Example")).toBeChecked();
  await expect(tick(page, "Dee Sample")).toBeVisible();
  const bar = page.getByTestId("selection-bar");
  await bar.getByTestId("select-all").check();
  await expect(bar).toContainText("4 guests selected.");
  await bar.getByRole("button", { name: "Change 4 guests" }).click();
  await page.getByRole("menuitem", { name: "Reply to Reception…" }).click();
  let tray = page.getByRole("dialog", { name: /^Change the reply: 4 guests/ });
  await expect(tray.getByTestId("bulk-preview")).toContainText("3 will change.");
  await expect(tray.getByTestId("bulk-preview")).toContainText(
    "Dee Sample skipped. Not invited to this event.",
  );
  // The reason is required, and the server says so.
  await tray.getByRole("button", { name: "Mark as attending (3)" }).click();
  await expect(tray.getByText("Say why you are changing these answers.")).toBeVisible();
  await tray.getByLabel(/^Reason/).fill("Told us by phone");
  await axe(page, "bulk-reply@390");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await tray.getByRole("button", { name: "Mark as attending (3)" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Marked 3 guests as attending. 1 skipped.")).toBeVisible();

  await bar.getByRole("button", { name: "Change 4 guests" }).click();
  await page.getByRole("menuitem", { name: "Meal at Reception…" }).click();
  tray = page.getByRole("dialog", { name: /^Change the meal: 4 guests/ });
  await tray.getByLabel("Meal at Reception").selectOption({ label: "Beef" });
  await tray.getByLabel(/^Reason/).fill("Asked at the shower");
  await tray.getByRole("button", { name: "Set meal to Beef (3)" }).click();
  await expect(tray).toBeHidden();

  // Untick Dee, decline Ana and Ben: their meals are cleared.
  await tick(page, "Dee Sample").uncheck();
  await tick(page, "Cat Sample").uncheck();
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Reply to Reception…" }).click();
  tray = page.getByRole("dialog", { name: /^Change the reply: 2 guests/ });
  await tray.getByLabel("Reply to Reception").selectOption("declined");
  await expect(tray.getByTestId("bulk-preview")).toContainText("Their meal choices are cleared.");
  await tray.getByLabel(/^Reason/).fill("Can't travel");
  await tray.getByRole("button", { name: "Mark as not attending (2)" }).click();
  await expect(tray).toBeHidden();
  const rows = await guests(w, event);
  expect(rows.map((r) => [r.full_name, r.status, r.meal])).toEqual([
    ["Ana Example", "declined", null],
    ["Ben Example", "declined", null],
    ["Cat Sample", "accepted", "Beef"],
    ["Dee Sample", null, null],
  ]);
});

test("bulk remove previews per event, then archives; a stale page saves nothing", async ({
  page,
}) => {
  const { owner, w, ids } = await fixture("bulk-remove");
  await signInViaUi(page, owner);
  await pinLayout(page, w, "list");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);
  await tick(page, "Ana Example").check();
  await tick(page, "Dee Sample").check();
  const bar = page.getByTestId("selection-bar");

  // Someone else edits Ana after the page loaded: the change stops and nothing is saved.
  await rpc(
    owner.client.rpc("update_guest", {
      p_wedding: w,
      p_guest_id: ids["Ana Example"]!,
      p_expected_version: 1,
      p_guest: { name: "Ana Example", household: "The Examples", age_group: "adult" },
    }),
  );
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Adult or child…" }).click();
  let tray = page.getByRole("dialog", { name: /^Adult or child/ });
  await tray.getByLabel("Set to").selectOption("child");
  await tray.getByRole("button", { name: "Mark as children (2)" }).click();
  await expect(tray.getByRole("alert")).toContainText("Nothing was saved");
  expect((await guests(w)).filter((r) => r.age_group === "child")).toEqual([]);
  await page.keyboard.press("Escape");

  await page.reload();
  await bar.getByRole("button", { name: "Change 2 guests" }).click();
  await page.getByRole("menuitem", { name: "Remove from wedding…" }).click();
  tray = page.getByRole("dialog", { name: /^Remove from the wedding: 2 guests/ });
  await expect(tray.getByText("What changes at Reception")).toBeVisible();
  await expect(tray.getByText("Invited: 1 fewer.")).toBeVisible();
  await axe(page, "bulk-remove@1280");
  await tray.getByRole("button", { name: "Remove 2 guests" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Removed 2 guests from the wedding.")).toBeVisible();
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  expect((await guests(w)).filter((r) => r.archived).map((r) => r.full_name)).toEqual([
    "Ana Example",
    "Dee Sample",
  ]);
  await expect(page.getByRole("link", { name: "View 2 archived guests" })).toBeVisible();
});

test("a guest row's menu offers the Change choices for that guest alone (GC-10)", async ({
  page,
}) => {
  const { owner, w, event } = await fixture("row-change");
  await signInViaUi(page, owner);
  await pinLayout(page, w, "list");

  // Desktop, by keyboard: Priority for Cat only, through the same preview tray.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/${w}/guests`);
  const catMenu = page.getByRole("button", { name: "More actions for Cat Sample" });
  await catMenu.focus();
  await page.keyboard.press("Enter");
  const priority = page.getByRole("menuitem", { name: "Priority…" });
  await expect(priority).toBeVisible();
  // Without an event chosen, reply and meal are not offered.
  await expect(page.getByRole("menuitem", { name: /^Reply to/ })).toHaveCount(0);
  await priority.focus();
  await page.keyboard.press("Enter");
  let tray = page.getByRole("dialog", { name: "Priority: Cat Sample" });
  await expect(tray.getByTestId("bulk-preview")).toContainText("1 will change.");
  await expect(tray.getByTestId("bulk-preview")).toContainText("Cat Sample");
  await axe(page, "row-priority@1280");
  await tray.getByLabel(/^Set to/).selectOption({ label: "Would like" });
  await tray.getByRole("button", { name: "Set to Would like (1)" }).click();
  await expect(tray).toBeHidden();
  await expect(page.getByText("Set 1 guest to Would like.")).toBeVisible();
  // Nothing was ticked by doing it.
  await expect(page.getByTestId("selection-bar")).toHaveCount(0);
  const priorities = await withSuperuser(
    async (db) =>
      (
        await db.query<{ full_name: string; priority: string | null }>(
          "select full_name, priority from public.guests where wedding_id = $1 order by full_name",
          [w],
        )
      ).rows,
  );
  expect(priorities.map((r) => [r.full_name, r.priority])).toEqual([
    ["Ana Example", null],
    ["Ben Example", null],
    ["Cat Sample", "want"],
    ["Dee Sample", null],
  ]);

  // Phone, with an event chosen: the sheet offers Reply to Reception for that guest.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${w}/guests?event=${event}`);
  await page.getByRole("button", { name: "More actions for Ben Example" }).click();
  const sheet = page.getByRole("dialog", { name: "Ben Example" });
  await sheet.getByRole("button", { name: "Reply to Reception…" }).click();
  tray = page.getByRole("dialog", { name: "Change the reply: Ben Example" });
  await tray.getByLabel("Reply to Reception").selectOption("declined");
  await tray.getByLabel(/^Reason/).fill("Told us by phone");
  await axe(page, "row-reply@390");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await tray.getByRole("button", { name: "Mark as not attending (1)" }).click();
  await expect(tray).toBeHidden();
  const rows = await guests(w, event);
  expect(rows.find((r) => r.full_name === "Ben Example")?.status).toBe("declined");
  expect(rows.find((r) => r.full_name === "Ana Example")?.status).toBe("pending");

  // Event guest lists: Dee's own menu opens Edit guest at its Events boxes. Ticking changes nothing
  // until Save changes, which saves the boxes with the rest of the form (ADR-077 amendment).
  await page.getByRole("button", { name: "More actions for Dee Sample" }).click();
  await page
    .getByRole("dialog", { name: "Dee Sample" })
    .getByRole("button", { name: "Events…" })
    .click();
  const edit = page.getByRole("dialog", { name: "Edit guest" });
  const reception = edit.getByRole("checkbox", { name: /^Reception/ });
  await expect(reception).toBeFocused();
  await expect(reception).not.toBeChecked();
  await reception.check();
  await expect(edit.getByTestId("event-changes")).toContainText(
    "Added to Reception. No invitation is created.",
  );
  await expect(edit.locator("summary", { hasText: "Events" })).toContainText(
    "On 1 event: Reception",
  );
  // A tag in the same save, from the picker: a new one typed in.
  await edit.getByText("Tags", { exact: true }).click();
  await edit.getByRole("button", { name: /^Add a tag/ }).click();
  await page.getByRole("combobox", { name: "Search Add a tag" }).fill("Neighbours");
  await page.getByRole("option", { name: "Add new tag “Neighbours”" }).click();
  await expect(edit.getByRole("button", { name: "Remove tag Neighbours" })).toBeVisible();
  await axe(page, "row-events@390");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/screenshots/390/row-events.png" });
  expect(await onList(w, event, "Dee Sample")).toBe(false); // nothing saved yet
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  expect(await onList(w, event, "Dee Sample")).toBe(true);
  expect((await guests(w)).find((r) => r.full_name === "Dee Sample")?.tags).toEqual(["Neighbours"]);

  // Ben has a Reception link: unticking shows the event's own removal preview, and Save removes him.
  await page.getByRole("button", { name: "More actions for Ben Example" }).click();
  await page
    .getByRole("dialog", { name: "Ben Example" })
    .getByRole("button", { name: "Events…" })
    .click();
  const benReception = edit.getByRole("checkbox", { name: /^Reception/ });
  await expect(benReception).toBeChecked();
  await benReception.uncheck();
  const removal = edit.getByTestId("event-removal");
  await expect(removal).toContainText("When you save, Ben Example is removed from Reception.");
  await expect(removal.getByText("What changes at Reception")).toBeVisible();
  await axe(page, "row-event-removal@390");
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/screenshots/390/row-event-removal.png" });
  // Ticking it again takes the removal back.
  await benReception.check();
  await expect(removal).toHaveCount(0);
  await benReception.uncheck();
  await expect(removal.getByText("What changes at Reception")).toBeVisible();
  await edit.getByRole("button", { name: "Save changes" }).click();
  await expect(edit).toBeHidden();
  expect((await guests(w, event)).find((r) => r.full_name === "Ben Example")?.status).toBeNull();
  expect(await onList(w, event, "Ben Example")).toBe(false);
});
