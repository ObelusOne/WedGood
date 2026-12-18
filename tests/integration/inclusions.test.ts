import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// VEN-2 (ADR-049): what each venue and vendor includes. The quote stays the only stored price: an
// extra-cost price from the tab is a line on the record's current quote (created when there is none),
// unknown stays null, stale pages are refused, and only vendor managers can write.

let owner: TestUser;
let stranger: TestUser;

async function q<T extends Record<string, unknown>>(sql: string, args: unknown[]): Promise<T[]> {
  return withSuperuser(async (db) => (await db.query(sql, args)).rows as T[]);
}

async function mk(user: TestUser, wedding: string, name: string, kind = "venue", category = kind) {
  const { data, error } = await user.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: kind,
    p_category: category,
    p_name: name,
  });
  if (error) throw error;
  return data as string;
}

async function quote(user: TestUser, wedding: string, candidate: string, title = "Quote") {
  const { data, error } = await user.client.rpc("create_proposal", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_title: title,
  });
  if (error) throw error;
  return data as string;
}

async function quoteVersion(id: string): Promise<number> {
  return (
    await q<{ version: number }>("select version from public.proposals where id = $1", [id])
  )[0]!.version;
}

type Inclusion = { status: string; quantity: number | null; note: string | null; version: number };
async function inclusion(candidate: string, need: string): Promise<Inclusion | undefined> {
  return (
    await q<Inclusion>(
      "select status, quantity, note, version from public.candidate_inclusions where candidate_id = $1 and need = $2",
      [candidate, need],
    )
  )[0];
}

type Line = {
  proposal_id: string;
  description: string;
  cost_mode: string;
  amount_minor: string | null;
  quantity: number | null;
  need: string | null;
};
async function linesOf(candidate: string): Promise<Line[]> {
  return q<Line>(
    `select l.proposal_id, l.description, l.cost_mode, l.amount_minor::text, l.quantity, l.need
       from public.proposal_lines l join public.proposals p on p.id = l.proposal_id
      where p.candidate_id = $1 order by l.position`,
    [candidate],
  );
}

function save(
  user: TestUser,
  wedding: string,
  candidate: string,
  need: string,
  version: number,
  status: string,
  extra: Record<string, unknown> = {},
) {
  return user.client.rpc("save_candidate_inclusion", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_need: need,
    p_expected_version: version,
    p_status: status,
    ...extra,
  });
}

const price = (amount: number | null, more: Record<string, unknown> = {}) => ({
  p_set_price: true,
  p_price_mode: "fixed",
  p_line_description: "Bar and drinks (extra)",
  ...(amount !== null && { p_price_minor: amount }),
  ...more,
});

async function addMember(
  wedding: string,
  role: "editor" | "viewer",
  label: string,
  permissions = {},
) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,$3,$4)",
      [wedding, user.id, role, JSON.stringify(permissions)],
    ),
  );
  return user;
}

beforeAll(async () => {
  owner = await createUser("inclusions-owner");
  stranger = await createUser("inclusions-stranger");
});

describe("save_candidate_inclusion", () => {
  it("adds, updates and audits a need without touching quotes or money", async () => {
    const w = await createWedding(owner, { name: "Inclusions" });
    const hall = await mk(owner, w, "Hall");

    const added = await save(owner, w, hall, "food", 0, "included", { p_note: " Plated dinner " });
    expect(added.error).toBeNull();
    expect(added.data).toMatchObject({ version: 1, quote_id: null, quote_created: false });
    expect(await inclusion(hall, "food")).toEqual({
      status: "included",
      quantity: null,
      note: "Plated dinner",
      version: 1,
    });

    const updated = await save(owner, w, hall, "food", 1, "must_use", { p_quantity: 150 });
    expect(updated.error).toBeNull();
    expect(await inclusion(hall, "food")).toMatchObject({
      status: "must_use",
      quantity: 150,
      version: 2,
    });

    // Saving the same values again changes nothing.
    await save(owner, w, hall, "food", 2, "must_use", { p_quantity: 150 });
    expect((await inclusion(hall, "food"))!.version).toBe(2);

    const audits = await q<{ n: string }>(
      "select count(*)::text n from public.audit_events where entity_id = $1 and action = 'candidate.inclusion_saved'",
      [hall],
    );
    expect(Number(audits[0]!.n)).toBe(3);
    expect(await q("select id from public.proposals where candidate_id = $1", [hall])).toEqual([]);
    expect(await q("select id from public.commitments where wedding_id = $1", [w])).toEqual([]);
  });

  it("refuses a stale page, an unknown need or status, and a second add", async () => {
    const w = await createWedding(owner, { name: "Stale" });
    const hall = await mk(owner, w, "Hall");
    expect((await save(owner, w, hall, "bar", 1, "included")).error?.code).toBe("55000");
    expect((await save(owner, w, hall, "venue", 0, "included")).error?.code).toBe("22023");
    expect((await save(owner, w, hall, "bar", 0, "maybe")).error?.code).toBe("22023");
    expect((await save(owner, w, hall, "bar", 0, "included", { p_quantity: 0 })).error?.code).toBe(
      "22023",
    );
    expect((await save(owner, w, hall, "bar", 0, "included")).error).toBeNull();
    expect((await save(owner, w, hall, "bar", 0, "included")).error?.code).toBe("55000");
  });

  it("creates a quote for an extra-cost price when there is none, and keeps a blank price unknown", async () => {
    const w = await createWedding(owner, { name: "New quote" });
    const hall = await mk(owner, w, "Rosewood Hall");

    const { data, error } = await save(owner, w, hall, "bar", 0, "extra", price(null));
    expect(error).toBeNull();
    expect(data).toMatchObject({ quote_created: true });
    const quotes = await q<{ id: string; title: string; currency: string }>(
      "select id, title, currency from public.proposals where candidate_id = $1",
      [hall],
    );
    expect(quotes).toHaveLength(1);
    expect(quotes[0]!.title).toBe("Quote from Rosewood Hall");
    expect(await linesOf(hall)).toEqual([
      {
        proposal_id: quotes[0]!.id,
        description: "Bar and drinks (extra)",
        cost_mode: "fixed",
        amount_minor: null,
        quantity: null,
        need: "bar",
      },
    ]);
  });

  it("updates the one tagged line on the newest open quote instead of adding another", async () => {
    const w = await createWedding(owner, { name: "Sync" });
    const hall = await mk(owner, w, "Hall");
    const older = await quote(owner, w, hall, "First quote");
    const newer = await quote(owner, w, hall, "Revised quote");

    const first = await save(owner, w, hall, "bar", 0, "extra", {
      ...price(150_000),
      p_quote_version: await quoteVersion(newer),
    });
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({ quote_id: newer, quote_created: false });

    const second = await save(owner, w, hall, "bar", 1, "extra", {
      ...price(9_50, { p_price_mode: "quantity", p_price_quantity: 200 }),
      p_quote_version: await quoteVersion(newer),
    });
    expect(second.error).toBeNull();
    const lines = await linesOf(hall);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      proposal_id: newer,
      cost_mode: "quantity",
      amount_minor: "950",
      quantity: 200,
      need: "bar",
    });
    expect(await q("select id from public.proposal_lines where proposal_id = $1", [older])).toEqual(
      [],
    );
  });

  it("refuses a price saved against an out-of-date quote", async () => {
    const w = await createWedding(owner, { name: "Stale quote" });
    const hall = await mk(owner, w, "Hall");
    // The page showed no quote, but one was added meanwhile.
    await quote(owner, w, hall);
    expect((await save(owner, w, hall, "bar", 0, "extra", price(100))).error?.code).toBe("55000");
    // And the page's quote version must match.
    const id = (
      await q<{ id: string }>("select id from public.proposals where candidate_id = $1", [hall])
    )[0]!.id;
    const stale = await save(owner, w, hall, "bar", 0, "extra", {
      ...price(100),
      p_quote_version: (await quoteVersion(id)) + 5,
    });
    expect(stale.error?.code).toBe("55000");
    // Nothing was half-saved.
    expect(await inclusion(hall, "bar")).toBeUndefined();
    expect(await linesOf(hall)).toEqual([]);
  });

  it("prices the booked quote rather than a newer one", async () => {
    const w = await createWedding(owner, { name: "Booked quote" });
    const hall = await mk(owner, w, "Hall");
    const booked = await quote(owner, w, hall, "Signed");
    const later = await quote(owner, w, hall, "Later");
    await withSuperuser((db) =>
      db.query(
        `insert into public.commitments (wedding_id, candidate_id, proposal_id, title, amount_minor, currency)
         values ($1, $2, $3, 'Contract', 500000, 'USD')`,
        [w, hall, booked],
      ),
    );
    const r = await save(owner, w, hall, "lighting", 0, "extra", {
      ...price(40_000),
      p_quote_version: await quoteVersion(booked),
    });
    expect(r.error).toBeNull();
    expect(r.data).toMatchObject({ quote_id: booked });
    expect(await q("select id from public.proposal_lines where proposal_id = $1", [later])).toEqual(
      [],
    );
  });

  it("leaves several priced lines for the quote to edit, and refuses a price on a non-priced status", async () => {
    const w = await createWedding(owner, { name: "Several" });
    const hall = await mk(owner, w, "Hall");
    const id = await quote(owner, w, hall);
    for (const amount of [100, 200]) {
      const { error } = await owner.client.rpc("add_proposal_line", {
        p_wedding: w,
        p_proposal: id,
        p_expected_version: await quoteVersion(id),
        p_description: "Bar",
        p_cost_mode: "fixed",
        p_amount_minor: amount,
        p_need: "bar",
      });
      expect(error).toBeNull();
    }
    const several = await save(owner, w, hall, "bar", 0, "extra", {
      ...price(300),
      p_quote_version: await quoteVersion(id),
    });
    expect(several.error).toMatchObject({ code: "22023", message: "priced on several lines" });
    const included = await save(owner, w, hall, "food", 0, "included", {
      ...price(300),
      p_quote_version: await quoteVersion(id),
    });
    expect(included.error?.code).toBe("22023");
  });
});

describe("quote lines carry their need", () => {
  it("tags, retags and clears a line's need, and refuses an unknown one", async () => {
    const w = await createWedding(owner, { name: "Line need" });
    const hall = await mk(owner, w, "Hall");
    const id = await quote(owner, w, hall);
    const { data: line, error } = await owner.client.rpc("add_proposal_line", {
      p_wedding: w,
      p_proposal: id,
      p_expected_version: await quoteVersion(id),
      p_description: "Package",
      p_cost_mode: "fixed",
      p_amount_minor: 100,
      p_need: "food",
    });
    expect(error).toBeNull();
    const update = (need?: string) =>
      owner.client.rpc("update_proposal_line", {
        p_wedding: w,
        p_line: line as string,
        p_expected_version: 0,
        p_description: "Package",
        p_cost_mode: "fixed",
        p_amount_minor: 100,
        ...(need !== undefined && { p_need: need }),
      });
    const at = async (need?: string) => {
      const res = await owner.client.rpc("update_proposal_line", {
        p_wedding: w,
        p_line: line as string,
        p_expected_version: await quoteVersion(id),
        p_description: "Package",
        p_cost_mode: "fixed",
        p_amount_minor: 100,
        ...(need !== undefined && { p_need: need }),
      });
      return res;
    };
    expect((await update("bar")).error?.code).toBe("55000");
    expect((await at("bar")).error).toBeNull();
    expect((await linesOf(hall))[0]!.need).toBe("bar");
    expect((await at()).error).toBeNull();
    expect((await linesOf(hall))[0]!.need).toBeNull();
    expect((await at("venue")).error?.code).toBe("22023");
  });
});

describe("remove_candidate_inclusion and items", () => {
  it("adds, edits and removes items inside a need, sharing its version", async () => {
    const w = await createWedding(owner, { name: "Items" });
    const hall = await mk(owner, w, "Hall");
    expect((await save(owner, w, hall, "rentals", 0, "included")).error).toBeNull();

    const add = (version: number, label: string, key: string, quantity?: number) =>
      owner.client.rpc("add_inclusion_item", {
        p_wedding: w,
        p_candidate: hall,
        p_need: "rentals",
        p_expected_version: version,
        p_item_key: key,
        p_label: label,
        ...(quantity !== undefined && { p_quantity: quantity }),
      });
    expect((await add(1, "Tables", "tables", 15)).data).toBe(2);
    expect((await add(2, "Lounge furniture", "")).data).toBe(3);
    expect((await add(2, "Chairs", "chairs")).error?.code).toBe("55000");
    expect((await add(3, "tables", "")).error?.code).toBe("23505");
    expect((await add(3, "Rugs", "carpets")).error?.code).toBe("23514");

    const items = await q<{
      id: string;
      label: string;
      item_key: string | null;
      quantity: number | null;
    }>(
      "select id, label, item_key, quantity from public.candidate_inclusion_items where candidate_id = $1 order by position",
      [hall],
    );
    expect(items.map((i) => [i.label, i.item_key, i.quantity])).toEqual([
      ["Tables", "tables", 15],
      ["Lounge furniture", null, null],
    ]);
    const edit = await owner.client.rpc("update_inclusion_item", {
      p_wedding: w,
      p_item: items[0]!.id,
      p_expected_version: 3,
      p_label: "Tables",
      p_quantity: 18,
    });
    expect(edit.data).toBe(4);
    const removed = await owner.client.rpc("remove_inclusion_item", {
      p_wedding: w,
      p_item: items[1]!.id,
      p_expected_version: 4,
    });
    expect(removed.data).toBe(5);

    // An item needs the need to be set first.
    expect(
      (
        await owner.client.rpc("add_inclusion_item", {
          p_wedding: w,
          p_candidate: hall,
          p_need: "linens",
          p_expected_version: 0,
          p_item_key: "napkins",
          p_label: "Napkins",
        })
      ).error?.code,
    ).toBe("55000");

    // Clearing the need takes its items with it; a stale clear is refused.
    const clear = (version: number) =>
      owner.client.rpc("remove_candidate_inclusion", {
        p_wedding: w,
        p_candidate: hall,
        p_need: "rentals",
        p_expected_version: version,
      });
    expect((await clear(4)).error?.code).toBe("55000");
    expect((await clear(5)).error).toBeNull();
    expect(await inclusion(hall, "rentals")).toBeUndefined();
    expect(
      await q("select id from public.candidate_inclusion_items where candidate_id = $1", [hall]),
    ).toEqual([]);
    // Clearing again is a no-op.
    expect((await clear(5)).error).toBeNull();
  });

  it("keeps the quote when a need is cleared", async () => {
    const w = await createWedding(owner, { name: "Clear keeps quote" });
    const hall = await mk(owner, w, "Hall");
    await save(owner, w, hall, "bar", 0, "extra", price(5_000));
    await owner.client.rpc("remove_candidate_inclusion", {
      p_wedding: w,
      p_candidate: hall,
      p_need: "bar",
      p_expected_version: 1,
    });
    expect((await linesOf(hall)).map((l) => [l.need, l.amount_minor])).toEqual([["bar", "5000"]]);
  });

  it("goes away with the record", async () => {
    const w = await createWedding(owner, { name: "Cascade" });
    const hall = await mk(owner, w, "Hall");
    await save(owner, w, hall, "food", 0, "included");
    await withSuperuser((db) => db.query("delete from public.candidates where id = $1", [hall]));
    expect(await inclusion(hall, "food")).toBeUndefined();
  });
});

describe("who can see and change inclusions", () => {
  it("lets members read, refuses viewers, plan-only editors and outsiders, and blocks direct writes", async () => {
    const w = await createWedding(owner, { name: "Access" });
    const hall = await mk(owner, w, "Hall");
    await save(owner, w, hall, "food", 0, "included");
    const viewer = await addMember(w, "viewer", "inclusions-viewer");
    const planner = await addMember(w, "editor", "inclusions-planner", { plan: true });
    const vendorsEditor = await addMember(w, "editor", "inclusions-vendors", { vendors: true });

    const read = await viewer.client
      .from("candidate_inclusions")
      .select("need")
      .eq("wedding_id", w);
    expect(read.data).toEqual([{ need: "food" }]);
    const outside = await stranger.client
      .from("candidate_inclusions")
      .select("need")
      .eq("wedding_id", w);
    expect(outside.data).toEqual([]);

    for (const user of [viewer, planner, stranger]) {
      expect((await save(user, w, hall, "bar", 0, "included")).error?.code).toBe("42501");
    }
    expect((await save(vendorsEditor, w, hall, "bar", 0, "included")).error).toBeNull();

    const direct = await owner.client
      .from("candidate_inclusions")
      .insert({ wedding_id: w, candidate_id: hall, need: "cake", status: "included" });
    expect(direct.error).not.toBeNull();
    const directUpdate = await owner.client
      .from("candidate_inclusions")
      .update({ status: "not_offered" })
      .eq("candidate_id", hall);
    expect(directUpdate.error).not.toBeNull();
    expect((await inclusion(hall, "food"))!.status).toBe("included");
  });

  it("refuses a record from another wedding and an archived record", async () => {
    const w = await createWedding(owner, { name: "Mine" });
    const other = await createWedding(stranger, { name: "Theirs" });
    const theirs = await mk(stranger, other, "Their hall");
    expect((await save(owner, w, theirs, "food", 0, "included")).error?.code).toBe("42501");

    const hall = await mk(owner, w, "Hall");
    await withSuperuser((db) =>
      db.query("update public.candidates set archived_at = now() where id = $1", [hall]),
    );
    expect((await save(owner, w, hall, "food", 0, "included")).error?.code).toBe("55000");
  });
});

describe("set_wedding_need", () => {
  async function setting(wedding: string, need: string) {
    return (
      await q<{ status: string; note: string | null; version: number }>(
        "select status, note, version from public.wedding_needs where wedding_id = $1 and need = $2",
        [wedding, need],
      )
    )[0];
  }
  const set = (
    user: TestUser,
    wedding: string,
    need: string,
    version: number,
    status?: string,
    note?: string,
  ) =>
    user.client.rpc("set_wedding_need", {
      p_wedding: wedding,
      p_need: need,
      p_expected_version: version,
      ...(status !== undefined && { p_status: status }),
      ...(note !== undefined && { p_note: note }),
    });

  it("marks a need handled or not needed, changes it, clears it and audits each change", async () => {
    const w = await createWedding(owner, { name: "Wedding needs" });
    expect((await set(owner, w, "cake", 0, "diy", " Aunt May bakes ")).data).toBe(1);
    expect(await setting(w, "cake")).toEqual({ status: "diy", note: "Aunt May bakes", version: 1 });
    // The same answer again is a no-op.
    expect((await set(owner, w, "cake", 1, "diy", "Aunt May bakes")).data).toBe(1);
    expect((await set(owner, w, "cake", 1, "not_needed")).data).toBe(2);
    expect(await setting(w, "cake")).toEqual({ status: "not_needed", note: null, version: 2 });
    expect((await set(owner, w, "cake", 2)).data).toBe(0);
    expect(await setting(w, "cake")).toBeUndefined();
    // Clearing what isn't set is a no-op.
    expect((await set(owner, w, "cake", 0)).data).toBe(0);
    const audits = await q<{ n: string }>(
      "select count(*)::text n from public.audit_events where wedding_id = $1 and action = 'wedding.need_set'",
      [w],
    );
    expect(Number(audits[0]!.n)).toBe(3);
  });

  it("refuses stale versions and unknown needs or answers", async () => {
    const w = await createWedding(owner, { name: "Wedding needs stale" });
    expect((await set(owner, w, "bar", 1, "diy")).error?.code).toBe("55000");
    await set(owner, w, "bar", 0, "diy");
    expect((await set(owner, w, "bar", 0, "not_needed")).error?.code).toBe("55000");
    expect((await set(owner, w, "venue", 0, "diy")).error?.code).toBe("22023");
    expect((await set(owner, w, "bar", 1, "maybe")).error?.code).toBe("22023");
    expect((await set(owner, w, "bar", 1, "diy", "x".repeat(301))).error?.code).toBe("22023");
  });

  it("is readable by members only and written only by vendor managers", async () => {
    const w = await createWedding(owner, { name: "Wedding needs access" });
    await set(owner, w, "lighting", 0, "not_needed");
    const viewer = await addMember(w, "viewer", "needs-viewer");
    const planner = await addMember(w, "editor", "needs-planner", { plan: true });
    const vendorsEditor = await addMember(w, "editor", "needs-vendors", { vendors: true });
    expect(
      (await viewer.client.from("wedding_needs").select("need").eq("wedding_id", w)).data,
    ).toEqual([{ need: "lighting" }]);
    expect(
      (await stranger.client.from("wedding_needs").select("need").eq("wedding_id", w)).data,
    ).toEqual([]);
    for (const user of [viewer, planner, stranger]) {
      expect((await set(user, w, "cake", 0, "diy")).error?.code).toBe("42501");
    }
    expect((await set(vendorsEditor, w, "cake", 0, "diy")).error).toBeNull();
    const direct = await owner.client
      .from("wedding_needs")
      .insert({ wedding_id: w, need: "bar", status: "diy" });
    expect(direct.error).not.toBeNull();
  });
});

describe("budget items carry the need they estimate", () => {
  it("saves, changes and clears a need on create and update, and refuses an unknown one", async () => {
    const w = await createWedding(owner, { name: "Budget need" });
    const { data: cat, error: catError } = await owner.client.rpc("create_budget_category", {
      p_wedding: w,
      p_name: "Food",
    });
    expect(catError).toBeNull();
    const { data: id, error } = await owner.client.rpc("create_budget_item", {
      p_wedding: w,
      p_category: cat as string,
      p_name: "Catering",
      p_amount_minor: 900_000,
      p_need: "food",
    });
    expect(error).toBeNull();
    const needOf = async () =>
      (
        await q<{ need: string | null; version: number }>(
          "select need, version from public.budget_items where id = $1",
          [id],
        )
      )[0]!;
    expect((await needOf()).need).toBe("food");
    const update = (version: number, need?: string) =>
      owner.client.rpc("update_budget_item", {
        p_wedding: w,
        p_item: id as string,
        p_expected_version: version,
        p_category: cat as string,
        p_name: "Catering",
        p_cost_mode: "fixed",
        p_amount_minor: 900_000,
        ...(need !== undefined && { p_need: need }),
      });
    expect((await update(1, "bar")).data).toBe(2);
    expect((await needOf()).need).toBe("bar");
    expect((await update(2)).data).toBe(3);
    expect((await needOf()).need).toBeNull();
    expect((await update(3, "venue")).error?.code).toBe("22023");
    const bad = await owner.client.rpc("create_budget_item", {
      p_wedding: w,
      p_category: cat as string,
      p_name: "Mystery",
      p_need: "venue",
    });
    expect(bad.error?.code).toBe("22023");
  });
});

describe("add_website_inclusions", () => {
  const found = (need: string, status: string, evidence = "Tables are included") => ({
    need,
    status,
    evidence,
  });

  it("saves findings unconfirmed, never over what the couple set, and confirms on save", async () => {
    const w = await createWedding(owner, { name: "Website read" });
    const hall = await mk(owner, w, "Hall");
    await save(owner, w, hall, "food", 0, "not_offered");
    const { data, error } = await owner.client.rpc("add_website_inclusions", {
      p_wedding: w,
      p_candidate: hall,
      p_found: [found("rentals", "included"), found("food", "must_use")],
    });
    expect(error).toBeNull();
    expect(data).toBe(1);
    const rows = await q<{
      need: string;
      status: string;
      source: string;
      confirmed: boolean;
      note: string | null;
      evidence: string | null;
    }>(
      "select need, status, source, confirmed, note, evidence from public.candidate_inclusions where candidate_id = $1 order by need",
      [hall],
    );
    // The site's words are kept as evidence, never written into the couple's note.
    expect(rows).toEqual([
      {
        need: "food",
        status: "not_offered",
        source: "manual",
        confirmed: true,
        note: null,
        evidence: null,
      },
      {
        need: "rentals",
        status: "included",
        source: "website",
        confirmed: false,
        note: null,
        evidence: "Tables are included",
      },
    ]);
    // Reading again adds nothing.
    const again = await owner.client.rpc("add_website_inclusions", {
      p_wedding: w,
      p_candidate: hall,
      p_found: [found("rentals", "extra")],
    });
    expect(again.data).toBe(0);
    // Saving the need on the tab confirms it and keeps where it came from, evidence included.
    expect((await save(owner, w, hall, "rentals", 1, "included")).error).toBeNull();
    const confirmed = await q<{
      source: string;
      confirmed: boolean;
      version: number;
      evidence: string | null;
    }>(
      "select source, confirmed, version, evidence from public.candidate_inclusions where candidate_id = $1 and need = 'rentals'",
      [hall],
    );
    expect(confirmed).toEqual([
      { source: "website", confirmed: true, version: 2, evidence: "Tables are included" },
    ]);
  });

  it("refuses bad findings, too many, and people who can't manage vendors", async () => {
    const w = await createWedding(owner, { name: "Website read refused" });
    const hall = await mk(owner, w, "Hall");
    const call = (user: TestUser, items: unknown) =>
      user.client.rpc("add_website_inclusions", {
        p_wedding: w,
        p_candidate: hall,
        p_found: items,
      });
    expect((await call(owner, [found("venue", "included")])).error?.code).toBe("22023");
    expect((await call(owner, [found("bar", "maybe")])).error?.code).toBe("22023");
    expect((await call(owner, [found("bar", "included", "x".repeat(301))])).error?.code).toBe(
      "22023",
    );
    expect((await call(owner, { need: "bar" })).error?.code).toBe("22023");
    expect(
      (
        await call(
          owner,
          Array.from({ length: 16 }, () => found("bar", "included")),
        )
      ).error?.code,
    ).toBe("22023");
    const viewer = await addMember(w, "viewer", "website-viewer");
    expect((await call(viewer, [found("bar", "included")])).error?.code).toBe("42501");
    expect((await call(stranger, [found("bar", "included")])).error?.code).toBe("42501");
    expect(
      await q("select need from public.candidate_inclusions where candidate_id = $1", [hall]),
    ).toEqual([]);
  });
});
