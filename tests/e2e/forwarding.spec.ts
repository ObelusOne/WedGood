import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { relayHeaders } from "../../src/server/mail/relay";
import { buildEml, gmailForward, tinyPdf } from "../fixtures/mail/build-eml";
import {
  adminClient,
  anonClient,
  createWedding,
  localStack,
  withSuperuser,
  type TestUser,
} from "../integration/helpers";
import { E2E_INBOUND_DOMAIN, E2E_INBOUND_SECRET } from "./inbound-mail";

// INTAKE-8 (ADR-082): Settings › Forwarding email, then a signed relay request to the running app
// turns a forwarded email into To check items. Real local stack, the e2e server's test-only
// signing value.
let stackUp = true;
try {
  localStack();
} catch {
  stackUp = false;
}
if (process.env.CI && !stackUp)
  throw new Error("CI must provide the local Supabase stack for forwarding specs");
test.skip(!stackUp, "Local Supabase stack is not running (pnpm db:start)");

const password = "correct-horse-battery";
const SHOTS = process.env.E2E_SHOTS_DIR;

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

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

/** Posts an email to the running app exactly as the relay would. */
async function forward(page: Page, to: string, from: string, messageId = randomUUID()) {
  const eml = buildEml({
    from,
    to,
    subject: "Fwd: Harbour Hall brochure",
    messageId: `${messageId}@mail.example.test`,
    text: gmailForward({
      from: "Harbour Hall Example <events@harbourhall.example>",
      subject: "Harbour Hall brochure",
      body: "Dinner is $95 per guest, minimum 80 guests.",
    }),
    attachments: [
      { filename: "brochure.pdf", type: "application/pdf", bytes: tinyPdf("Harbour Hall") },
      {
        filename: "setup.exe",
        type: "application/octet-stream",
        bytes: new Uint8Array([0x4d, 0x5a, 1]),
      },
    ],
  });
  const response = await page.request.post("/api/inbound-mail", {
    headers: relayHeaders(
      E2E_INBOUND_SECRET,
      { recipient: to, sender: from, auth: "dmarc=pass header.from=example.test" },
      eml,
      Date.now() / 1000,
    ),
    data: Buffer.from(eml),
  });
  return { status: response.status(), body: (await response.json()) as { outcome: string } };
}

async function venue(owner: TestUser, wedding: string) {
  const { data, error } = await owner.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall Example",
  });
  if (error) throw new Error(error.message);
  await withSuperuser((db) =>
    db.query("update public.candidates set contact_email = $2 where id = $1", [
      data,
      "events@harbourhall.example",
    ]),
  );
}

test("the owner creates an address by keyboard and a forwarded email lands in To check", async ({
  page,
}) => {
  const owner = await appUser("fwd-owner");
  const wedding = await createWedding(owner, { name: "Forwarding Wedding" });
  await venue(owner, wedding);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto(`/app/${wedding}/settings/forwarding`);
  await expect(page.getByRole("heading", { level: 1, name: "Forwarding email" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No address yet" })).toBeVisible();
  await axe(page);
  const create = page.getByRole("button", { name: "Create a forwarding address" });
  await create.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: "Your forwarding address is ready." }),
  ).toBeVisible();
  const field = page.getByTestId("forwarding-address");
  await expect(field).toHaveText(
    new RegExp(`^w[0-9a-f]{32}@${E2E_INBOUND_DOMAIN.replace(/\./g, "\\.")}$`),
  );
  const address = (await field.textContent()) ?? "";
  await expect(page.locator("#main").getByText(owner.email)).toBeVisible();
  await page.getByRole("button", { name: "Copy address" }).press("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: /Copied|copy it yourself/ }),
  ).toBeVisible();
  await axe(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/forwarding-settings-1280.png`, fullPage: true });

  expect(await forward(page, address, owner.email)).toEqual({
    status: 200,
    body: { outcome: "accepted", items: 2 },
  });

  await page.goto(`/app/${wedding}/discover/to-check`);
  const rows = page.getByTestId("to-check-item");
  await expect(rows).toHaveCount(2);
  const message = rows.filter({ hasText: /Forwarded email ·/ });
  await expect(message).toContainText("From Harbour Hall Example <events@harbourhall.example>");
  await expect(message).toContainText("For Harbour Hall Example");
  await expect(message.getByTestId("to-check-skipped")).toHaveText(
    "setup.exe wasn't kept: this kind of file can't be added.",
  );
  await expect(rows.filter({ hasText: "In a forwarded email" })).toContainText("brochure");
  await expect(page.getByTestId("to-check-forwarding")).toContainText(address);
  await axe(page);
  if (SHOTS)
    await page.screenshot({ path: `${SHOTS}/forwarding-to-check-1280.png`, fullPage: true });

  // The message opens on its text, with From and Subject kept apart.
  await message.getByRole("link", { name: "Harbour Hall brochure", exact: true }).press("Enter");
  await expect(page.getByText(/Forwarded email · /)).toBeVisible();
  await expect(page.getByText("Dinner is $95 per guest, minimum 80 guests.").first()).toBeVisible();
  await axe(page);
});

test("replacing the address at 320 stops the old one and says what was refused", async ({
  page,
}) => {
  const owner = await appUser("fwd-replace");
  const wedding = await createWedding(owner, { name: "Replace Wedding" });
  const first = await owner.client.rpc("replace_inbound_address", { p_wedding: wedding });
  if (first.error) throw new Error(first.error.message);
  await signInViaUi(page, owner);
  await page.setViewportSize({ width: 320, height: 720 });

  await page.goto(`/app/${wedding}/settings/forwarding`);
  const field = page.getByTestId("forwarding-address");
  const oldAddress = (await field.textContent()) ?? "";
  await page.getByRole("button", { name: "Replace the address…" }).click();
  await expect(page.getByText(/The current one stops working straight away/)).toBeFocused();
  await noSidewaysScroll(page);
  await axe(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/forwarding-replace-320.png`, fullPage: true });
  // Keeping it changes nothing and returns focus to the button.
  await page.getByRole("button", { name: "Keep this address" }).click();
  await expect(page.getByRole("button", { name: "Replace the address…" })).toBeFocused();
  await expect(field).toHaveText(oldAddress);

  await page.getByRole("button", { name: "Replace the address…" }).click();
  await page.getByRole("button", { name: "Replace the address", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "The old address no longer works" }),
  ).toBeVisible();
  await expect(field).not.toHaveText(oldAddress);
  const newAddress = (await field.textContent()) ?? "";

  expect(await forward(page, oldAddress, owner.email)).toEqual({
    status: 404,
    body: { outcome: "refused", reason: "replaced_address" },
  });
  expect((await forward(page, newAddress, owner.email)).status).toBe(200);

  await page.reload();
  await expect(page.getByTestId("forwarding-refused")).toHaveText(
    "1 message sent to an address you replaced",
  );
  await noSidewaysScroll(page);
  await axe(page);

  await page.goto(`/app/${wedding}/discover/to-check`);
  await expect(page.getByTestId("to-check-item")).toHaveCount(2);
  await expect(
    page.getByTestId("to-check-item").filter({ hasText: /Forwarded email ·/ }),
  ).toContainText("Whose it is: not decided");
  await noSidewaysScroll(page);
});

test("a viewer learns the address is private and sees none", async ({ page }) => {
  const owner = await appUser("fwd-owner-v");
  const wedding = await createWedding(owner, { name: "Private Wedding" });
  await owner.client.rpc("replace_inbound_address", { p_wedding: wedding });
  const viewer = await appUser("fwd-viewer");
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role) values ($1, $2, 'viewer')",
      [wedding, viewer.id],
    ),
  );
  await signInViaUi(page, viewer);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/${wedding}/settings/forwarding`);
  await expect(page.getByText(/The forwarding address is private, like Documents/)).toBeVisible();
  await expect(page.getByTestId("forwarding-address")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /forwarding address|Replace/ })).toHaveCount(0);
  await axe(page);
});
