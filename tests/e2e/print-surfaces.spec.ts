import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  type TestUser,
} from "../integration/helpers";

// RD-07E follow-up: what prints. The workspace chrome (sidebar, masthead, bottom bar, save bar) is
// print:hidden, so a printed agenda, budget or guest list carries the page and not the shell. The
// page's own controls (tabs, search, filters, Add, row menus) still print: see the fixme below. Printing
// from a phone still lays out at paper width, so each page is also checked in a 390px window.
// Set PRINT_PDF_DIR to also write each page as a PDF for a look by eye. Synthetic data only.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp) {
  throw new Error("CI must provide the local Supabase stack for print specs");
}
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";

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

async function fixture() {
  const owner = await appUser("print");
  const wedding = await createWedding(owner, {
    name: "Print Check (Example)",
    date: "2027-06-12",
    tz: "America/New_York",
    guests: 80,
    location: "Hudson Valley",
    budgetMinor: 2_500_000,
  });
  const event = await rpc<string>(owner, "create_event", {
    p_wedding: wedding,
    p_event: { name: "Reception", kind: "reception", localDate: "2027-06-12" },
  });
  for (const [i, title] of ["Guests arrive", "Dinner service", "First dance"].entries()) {
    await rpc(owner, "create_timeline_item", {
      p_wedding: wedding,
      p_event: event,
      p_title: title,
      p_starts_at: new Date(Date.UTC(2027, 5, 12, 20, 0) + i * 3_600_000).toISOString(),
      p_responsible_label: "Coordinator",
      p_contact: null,
    });
  }
  const category = await rpc<string>(owner, "create_budget_category", {
    p_wedding: wedding,
    p_name: "Venue",
  });
  await rpc(owner, "create_budget_item", {
    p_wedding: wedding,
    p_category: category,
    p_name: "Venue fee",
    p_amount_minor: 900_000,
  });
  for (let i = 0; i < 8; i++) {
    await rpc(owner, "create_guest", {
      p_wedding: wedding,
      p_guest: { name: `Guest ${i} Example` },
    });
  }
  return { owner, wedding, event };
}

async function pdfOf(page: Page, name: string) {
  const dir = process.env.PRINT_PDF_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.pdf({ path: join(dir, `${name}.pdf`), format: "Letter", printBackground: true });
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("agenda, budget, guest list and handoff print without the workspace shell", async ({
  page,
}) => {
  const { owner, wedding, event } = await fixture();
  await signInViaUi(page, owner);

  const pages = [
    { name: "agenda", path: `/app/${wedding}/plan/events/${event}/agenda`, text: "Dinner service" },
    { name: "budget", path: `/app/${wedding}/plan/budget`, text: "Venue fee" },
    { name: "guests", path: `/app/${wedding}/guests`, text: "Guest 0 Example" },
    {
      name: "handoff",
      path: `/app/${wedding}/plan/day-of/${event}/handoff`,
      text: "Dinner service",
    },
  ];

  for (const size of [
    { label: "desktop", width: 1280, height: 900 },
    { label: "phone", width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const p of pages) {
      await page.goto(p.path);
      await expect(page.getByText(p.text).first()).toBeVisible();
      await page.emulateMedia({ media: "print" });
      // The page's own content is still there; the shell around it is not.
      await expect(page.getByText(p.text).first()).toBeVisible();
      await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCount(0);
      await expect(page.locator("aside:visible")).toHaveCount(0);
      expect(
        await overflow(page),
        `${p.name} overflows horizontally in print at ${size.label}`,
      ).toBeLessThanOrEqual(0);
      await pdfOf(page, `${p.name}-${size.label}`);
      await page.emulateMedia({ media: "screen" });
    }
  }
});

// Known gap, found by looking at the PDFs (not a regression): a working screen prints its own
// controls. The coordinator handoff is the designed print surface and prints clean. Turn this on
// when the product decides whether agenda, budget and guest list should print without controls.
test.fixme("in-page controls on agenda and guest list do not print", async ({ page }) => {
  const { owner, wedding, event } = await fixture();
  await signInViaUi(page, owner);
  await page.goto(`/app/${wedding}/plan/events/${event}/agenda`);
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("navigation", { name: "Reception sections" })).toBeHidden();
  await page.goto(`/app/${wedding}/guests`);
  await expect(page.getByRole("button", { name: "Add a guest" })).toBeHidden();
});
