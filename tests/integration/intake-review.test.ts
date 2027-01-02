// INTAKE-3 (ADR-082): the review screen's one save, against the real local stack. One transaction,
// the record's and item's versions, the fill-only rule, another wedding, replays and the audit.
import { createHash, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

const BUCKET = "wedding-documents";
const TEXT = new TextEncoder().encode("Garden Room seats 60. Packages from $95 per guest.");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let owner: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  owner = await createUser("review-owner");
  stranger = await createUser("review-stranger");
});

async function addMember(wedding: string, label: string, permissions: Record<string, boolean>) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query(
      "insert into public.memberships (wedding_id, user_id, role, permissions) values ($1,$2,'editor',$3)",
      [wedding, user.id, JSON.stringify(permissions)],
    ),
  );
  return user;
}

/** A stored pasted message and its To check item, as INTAKE-1 leaves them. */
async function item(user: TestUser, w: string, candidate?: string) {
  const intent = await user.client.rpc("create_intake_text_intent", {
    p_wedding: w,
    p_title: "Brochure notes",
    p_bytes: TEXT.byteLength,
    p_idempotency_key: randomUUID(),
  });
  if (intent.error) throw new Error(intent.error.message);
  const doc = intent.data as string;
  const up = await adminClient()
    .storage.from(BUCKET)
    .upload(`${w}/${doc}`, TEXT, { contentType: "text/plain", upsert: false });
  if (up.error) throw new Error(up.error.message);
  const done = await adminClient().rpc("complete_document", {
    p_document: doc,
    p_checksum: sha(TEXT),
    p_bytes: TEXT.byteLength,
  });
  if (done.error) throw new Error(done.error.message);
  const created = await user.client.rpc("create_intake_item", {
    p_wedding: w,
    p_document: doc,
    p_source: "paste",
    p_idempotency_key: randomUUID(),
    ...(candidate && { p_candidate: candidate }),
  });
  if (created.error) throw new Error(created.error.message);
  return { id: created.data as string, doc };
}

async function venue(user: TestUser, w: string) {
  const { data, error } = await user.client.rpc("create_candidate", {
    p_wedding: w,
    p_kind: "venue",
    p_category: "venue",
    p_name: "Harbour Hall",
    p_seated_capacity: 120,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

type Review = Record<string, unknown>;
function apply(
  user: TestUser,
  w: string,
  itemId: string,
  review: Review,
  o: { itemVersion?: number; recordVersion?: number; key?: string } = {},
) {
  return user.client.rpc("apply_intake_review", {
    p_wedding: w,
    p_item: itemId,
    p_expected_item_version: o.itemVersion ?? 1,
    p_idempotency_key: o.key ?? randomUUID(),
    p_review: review as never,
    ...(o.recordVersion !== undefined && { p_expected_record_version: o.recordVersion }),
  });
}

const brochure = (candidate: string, over: Review = {}): Review => ({
  type: "brochure",
  record: { mode: "saved", id: candidate },
  facts: {},
  spaces: [],
  inclusions: [],
  quotes: [],
  ...over,
});

async function snapshot(w: string, candidate: string) {
  return withSuperuser(async (db) => {
    const c = await db.query(
      `select c.version, c.general_email, c.pricing_display, v.seated_capacity, v.ceremony_capacity, v.max_guests
         from public.candidates c join public.venues v on v.candidate_id = c.id where c.id = $1`,
      [candidate],
    );
    const spaces = await db.query(
      "select name, seated_capacity, standing_capacity from public.venue_spaces where candidate_id=$1 order by name",
      [candidate],
    );
    const inclusions = await db.query(
      "select need, status, note from public.candidate_inclusions where candidate_id=$1 order by need",
      [candidate],
    );
    const quotes = await db.query(
      "select count(*)::int as n from public.proposals where wedding_id=$1",
      [w],
    );
    const items = await db.query(
      "select status, version, document_type, applied from public.intake_items where wedding_id=$1",
      [w],
    );
    return {
      candidate: c.rows[0],
      spaces: spaces.rows,
      inclusions: inclusions.rows,
      quotes: quotes.rows[0].n as number,
      items: items.rows,
    };
  });
}

describe("brochure", () => {
  it("fills empty fields, replaces only chosen ones, adds spaces and What's included, in one save", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id, doc } = await item(owner, w, c);
    const { data, error } = await apply(
      owner,
      w,
      id,
      brochure(c, {
        facts: {
          seated_capacity: { value: 150, mode: "replace" },
          ceremony_capacity: { value: 180, mode: "fill" },
          general_email: { value: "events@harbour.example", mode: "fill" },
        },
        spaces: [{ name: "Garden Room", seated: 60, standing: null }],
        inclusions: [
          { need: "food", status: "included", note: "Three courses", mode: "fill", version: 0 },
        ],
      }),
      { recordVersion: 1 },
    );
    expect(error).toBeNull();
    expect(data).toMatchObject({
      type: "brochure",
      candidateId: c,
      recordCreated: false,
      proposalIds: [],
      itemVersion: 2,
    });

    const s = await snapshot(w, c);
    expect(s.candidate).toMatchObject({
      seated_capacity: 150,
      ceremony_capacity: 180,
      general_email: "events@harbour.example",
      max_guests: null,
      pricing_display: null,
    });
    expect(s.spaces).toEqual([
      { name: "Garden Room", seated_capacity: 60, standing_capacity: null },
    ]);
    expect(s.inclusions).toEqual([{ need: "food", status: "included", note: "Three courses" }]);
    expect(s.items).toEqual([
      { status: "done", version: 2, document_type: "brochure", applied: data },
    ]);

    // The file stays linked to the record once (INTAKE-1 linked it already).
    const links = await owner.client
      .from("document_links")
      .select("candidate_id")
      .eq("document_id", doc);
    expect(links.data).toEqual([{ candidate_id: c }]);

    // The audit names the fields, never their values.
    const audit = await withSuperuser((db) =>
      db.query(
        "select safe_changes from public.audit_events where wedding_id=$1 and action='intake_item.applied'",
        [w],
      ),
    );
    expect(audit.rows[0].safe_changes).toMatchObject({
      type: "brochure",
      record: "saved",
      spaces_added: 1,
      inclusions: ["food"],
      quotes: 0,
    });
    expect([...audit.rows[0].safe_changes.fields].sort()).toEqual([
      "ceremony_capacity",
      "general_email",
      "seated_capacity",
    ]);
    expect(JSON.stringify(audit.rows[0].safe_changes)).not.toContain("harbour.example");
  });

  it("refuses a fill aimed at a saved value, writing nothing", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const before = await snapshot(w, c);
    const { error } = await apply(
      owner,
      w,
      id,
      brochure(c, {
        facts: {
          ceremony_capacity: { value: 90, mode: "fill" },
          seated_capacity: { value: 200, mode: "fill" },
        },
      }),
      { recordVersion: 1 },
    );
    expect(error?.code).toBe("55000");
    expect(await snapshot(w, c)).toEqual(before);
  });

  it("refuses a fill of a saved inclusion with another status", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const saved = await owner.client.rpc("save_candidate_inclusion", {
      p_wedding: w,
      p_candidate: c,
      p_need: "bar",
      p_expected_version: 0,
      p_status: "extra",
    });
    expect(saved.error).toBeNull();
    const { id } = await item(owner, w, c);
    const { data: cand } = await owner.client
      .from("candidates")
      .select("version")
      .eq("id", c)
      .single();
    const { error } = await apply(
      owner,
      w,
      id,
      brochure(c, {
        inclusions: [{ need: "bar", status: "included", note: null, mode: "fill", version: 1 }],
      }),
      { recordVersion: cand!.version },
    );
    expect(error?.code).toBe("55000");
  });
});

describe("atomicity and versions", () => {
  it("writes nothing when a later part fails", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const before = await snapshot(w, c);
    const { error } = await apply(
      owner,
      w,
      id,
      {
        type: "quote",
        record: { mode: "saved", id: c },
        quotes: [
          {
            title: "Saturday quote",
            lines: [
              { description: "Venue hire", costMode: "fixed", amountMinor: 950000 },
              { description: "Broken", costMode: "made_up", amountMinor: 100 },
            ],
          },
        ],
      },
      { recordVersion: 1 },
    );
    expect(error).not.toBeNull();
    expect(await snapshot(w, c)).toEqual(before);
    const links = await withSuperuser((db) =>
      db.query(
        "select count(*)::int as n from public.document_links where wedding_id=$1 and proposal_id is not null",
        [w],
      ),
    );
    expect(links.rows[0].n).toBe(0);
  });

  it("refuses a stale record version and a stale item version", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const review = brochure(c, { facts: { max_guests: { value: 200, mode: "fill" } } });
    expect((await apply(owner, w, id, review, { recordVersion: 7 })).error?.code).toBe("55000");
    expect(
      (await apply(owner, w, id, review, { recordVersion: 1, itemVersion: 3 })).error?.code,
    ).toBe("55000");
    // A dismissed item can't be saved from until it is moved back.
    await owner.client.rpc("set_intake_status", {
      p_wedding: w,
      p_item: id,
      p_expected_version: 1,
      p_status: "dismissed",
    });
    expect(
      (await apply(owner, w, id, review, { recordVersion: 1, itemVersion: 2 })).error?.code,
    ).toBe("55000");
  });

  it("returns the first result for a replay and refuses the key with other details", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const key = randomUUID();
    const review: Review = {
      type: "package_menu",
      record: { mode: "saved", id: c },
      quotes: [
        {
          title: "Silver",
          lines: [{ description: "Dinner", costMode: "per_guest", amountMinor: 9500, minQty: 80 }],
        },
        {
          title: "Gold",
          lines: [{ description: "Dinner", costMode: "per_guest", amountMinor: 12000 }],
        },
      ],
    };
    const first = await apply(owner, w, id, review, { recordVersion: 1, key });
    expect(first.error).toBeNull();
    const again = await apply(owner, w, id, review, { recordVersion: 1, key });
    expect(again.error).toBeNull();
    expect(again.data).toEqual(first.data);
    expect((await snapshot(w, c)).quotes).toBe(2);
    const other = await apply(
      owner,
      w,
      id,
      { ...review, quotes: [(review.quotes as Review[])[0]] },
      { recordVersion: 1, key },
    );
    expect(other.error?.code).toBe("23505");
  });
});

describe("quotes and records", () => {
  it("keeps package options as separate quotes, each linked to the file, with included lines by position", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id, doc } = await item(owner, w, c);
    const { data, error } = await apply(
      owner,
      w,
      id,
      {
        type: "package_menu",
        record: { mode: "saved", id: c },
        quotes: [
          {
            title: "Silver",
            validUntil: "2027-03-01",
            lines: [
              {
                description: "Dinner",
                costMode: "per_guest",
                amountMinor: 9500,
                minQty: 80,
                percentBase: true,
              },
              { description: "Cake cutting", costMode: "included", includedIn: 0 },
              { description: "Service charge", costMode: "percent", rateBp: 2200 },
              {
                description: "Late license",
                costMode: "fixed",
                amountMinor: null,
                required: false,
              },
            ],
          },
          { title: "Gold", lines: [] },
        ],
      },
      { recordVersion: 1 },
    );
    expect(error).toBeNull();
    const ids = (data as { proposalIds: string[] }).proposalIds;
    expect(ids).toHaveLength(2);
    const { data: proposals } = await owner.client
      .from("proposals")
      .select(
        "id, title, valid_until, proposal_lines(description, cost_mode, amount_minor, min_qty, rate_bp, included_in_line_id, required, position)",
      )
      .in("id", ids)
      .order("title", { ascending: false });
    expect(proposals!.map((p) => p.title)).toEqual(["Silver", "Gold"]);
    const lines = [...proposals![0]!.proposal_lines].sort((a, b) => a.position - b.position);
    expect(lines.map((l) => [l.description, l.cost_mode, l.amount_minor])).toEqual([
      ["Dinner", "per_guest", 9500],
      ["Cake cutting", "included", null],
      ["Service charge", "percent", null],
      ["Late license", "fixed", null],
    ]);
    expect(lines[1]!.included_in_line_id).not.toBeNull();
    expect(lines[3]!.required).toBe(false);
    const links = await owner.client
      .from("document_links")
      .select("proposal_id, candidate_id")
      .eq("document_id", doc);
    expect(
      links
        .data!.filter((l) => l.proposal_id)
        .map((l) => l.proposal_id)
        .sort(),
    ).toEqual([...ids].sort());
  });

  it("creates someone new and links the file to them", async () => {
    const w = await createWedding(owner);
    const { id, doc } = await item(owner, w);
    const { data, error } = await apply(owner, w, id, {
      type: "quote",
      record: { mode: "new", kind: "vendor", category: "photographer", name: "Lens & Light" },
      quotes: [
        {
          title: "Full day",
          lines: [{ description: "Coverage", costMode: "fixed", amountMinor: 420000 }],
        },
      ],
    });
    expect(error).toBeNull();
    const result = data as { candidateId: string; recordCreated: boolean };
    expect(result.recordCreated).toBe(true);
    const { data: cand } = await owner.client
      .from("candidates")
      .select("name, category")
      .eq("id", result.candidateId)
      .single();
    expect(cand).toEqual({ name: "Lens & Light", category: "photographer" });
    const links = await owner.client
      .from("document_links")
      .select("candidate_id")
      .eq("document_id", doc)
      .not("candidate_id", "is", null);
    expect(links.data).toEqual([{ candidate_id: result.candidateId }]);
    const [row] = (await snapshot(w, result.candidateId)).items;
    expect(row).toMatchObject({ status: "done", document_type: "quote" });
  });

  it("keeps a contract with its record and saves nothing else; other needs no record", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const contract = await item(owner, w);
    const { data, error } = await apply(
      owner,
      w,
      contract.id,
      { type: "contract", record: { mode: "saved", id: c } },
      { recordVersion: 1 },
    );
    expect(error).toBeNull();
    expect(data).toMatchObject({ type: "contract", candidateId: c, commitmentId: null });
    const other = await item(owner, w);
    const res = await apply(owner, w, other.id, { type: "other", record: { mode: "none" } });
    expect(res.error).toBeNull();
    expect(res.data).toMatchObject({ type: "other", candidateId: null });
  });

  it("refuses details without a record, and the wrong shape for each type", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const bad: Review[] = [
      { type: "brochure", record: { mode: "none" } },
      { type: "quote", record: { mode: "saved", id: c }, quotes: [] },
      {
        type: "contract",
        record: { mode: "saved", id: c },
        facts: { max_guests: { value: 1, mode: "fill" } },
      },
      {
        type: "brochure",
        record: { mode: "saved", id: c },
        facts: { notes: { value: "x", mode: "fill" } },
      },
    ];
    for (const review of bad) {
      const { error } = await apply(
        owner,
        w,
        id,
        review,
        review.record && (review.record as { mode: string }).mode === "saved"
          ? { recordVersion: 1 }
          : {},
      );
      expect(error?.code, JSON.stringify(review)).toBe("22023");
    }
  });
});

describe("access", () => {
  it("refuses another wedding's item and another wedding's record", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const theirs = await createWedding(stranger);
    const review = brochure(c, { facts: { max_guests: { value: 10, mode: "fill" } } });
    expect((await apply(stranger, w, id, review, { recordVersion: 1 })).error?.code).toBe("42501");
    expect((await apply(stranger, theirs, id, review, { recordVersion: 1 })).error?.code).toBe(
      "42501",
    );
    const mine = await item(stranger, theirs);
    expect((await apply(stranger, theirs, mine.id, review, { recordVersion: 1 })).error?.code).toBe(
      "42501",
    );
    expect((await snapshot(w, c)).candidate.max_guests).toBeNull();
  });

  it("refuses details from a member who manages documents but not vendors", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const budgetEditor = await addMember(w, "review-budget-editor", { budget: true });
    const { error } = await apply(
      budgetEditor,
      w,
      id,
      brochure(c, { facts: { max_guests: { value: 10, mode: "fill" } } }),
      {
        recordVersion: 1,
      },
    );
    expect(error?.code).toBe("42501");
    const vendorEditor = await addMember(w, "review-vendor-editor", { vendors: true });
    expect((await apply(vendorEditor, w, id, brochure(c), { recordVersion: 1 })).error?.code).toBe(
      "42501",
    );
  });
});

// ADR-082 amendment: the review screen's save goes through save_intake_review, which also keeps the
// file each need came from and adds the file's Good to know, in the same transaction.
function save(
  user: TestUser,
  w: string,
  itemId: string,
  review: Review,
  o: { itemVersion?: number; recordVersion?: number; key?: string } = {},
) {
  return user.client.rpc("save_intake_review", {
    p_wedding: w,
    p_item: itemId,
    p_expected_item_version: o.itemVersion ?? 1,
    p_idempotency_key: o.key ?? randomUUID(),
    p_review: review as never,
    ...(o.recordVersion !== undefined && { p_expected_record_version: o.recordVersion }),
  });
}

describe("sources and Good to know", () => {
  const sources = (candidate: string) =>
    withSuperuser(async (db) => ({
      inclusions: (
        await db.query(
          "select need, source, document_id, evidence, confirmed from public.candidate_inclusions where candidate_id=$1 order by need",
          [candidate],
        )
      ).rows,
      good: (
        await db.query(
          "select body, source, document_id, evidence from public.candidate_good_to_know where candidate_id=$1 order by position",
          [candidate],
        )
      ).rows,
    }));

  it("keeps the file with each need it writes, and adds its Good to know, once", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    await owner.client.rpc("add_good_to_know", {
      p_wedding: w,
      p_candidate: c,
      p_body: "No confetti",
    });
    const { id, doc } = await item(owner, w, c);
    const review = brochure(c, {
      inclusions: [
        {
          need: "rentals",
          status: "included",
          note: null,
          mode: "fill",
          version: 0,
          evidence: "Tables and chairs are included.",
        },
        { need: "music", status: "not_offered", note: null, mode: "fill", version: 0 },
      ],
      goodToKnow: [
        { body: "Music must end by 11:00 pm.", evidence: "Music must end by 11:00 pm." },
        { body: "no confetti", evidence: null },
      ],
    });
    const key = randomUUID();
    const first = await save(owner, w, id, review, { recordVersion: 1, key });
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({ candidateId: c, goodToKnowAdded: 1 });
    expect(await sources(c)).toEqual({
      inclusions: [
        { need: "music", source: "file", document_id: doc, evidence: null, confirmed: true },
        {
          need: "rentals",
          source: "file",
          document_id: doc,
          evidence: "Tables and chairs are included.",
          confirmed: true,
        },
      ],
      // The manual line with the same words stays manual.
      good: [
        { body: "No confetti", source: "manual", document_id: null, evidence: null },
        {
          body: "Music must end by 11:00 pm.",
          source: "file",
          document_id: doc,
          evidence: "Music must end by 11:00 pm.",
        },
      ],
    });
    // A replay changes nothing and adds nothing.
    const again = await save(owner, w, id, review, { recordVersion: 1, key });
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({ goodToKnowAdded: 0 });
    expect((await sources(c)).good).toHaveLength(2);
  });

  it("writes nothing when the Good to know part is refused, and refuses it for a contract", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const bad = await save(
      owner,
      w,
      id,
      brochure(c, {
        facts: { max_guests: { value: 200, mode: "fill" } },
        goodToKnow: [{ body: "x".repeat(201) }],
      }),
      { recordVersion: 1 },
    );
    expect(bad.error?.code).toBe("22023");
    const after = await snapshot(w, c);
    expect(after.candidate.max_guests).toBeNull();
    expect(after.items[0].status).toBe("to_check");
    expect(
      (
        await save(
          owner,
          w,
          id,
          { ...brochure(c), type: "contract", goodToKnow: [{ body: "No confetti" }] },
          { recordVersion: 1 },
        )
      ).error?.code,
    ).toBe("22023");
    expect(
      (
        await save(
          owner,
          w,
          id,
          brochure(c, {
            inclusions: [
              {
                need: "food",
                status: "included",
                note: null,
                mode: "fill",
                version: 0,
                evidence: "x".repeat(301),
              },
            ],
          }),
          { recordVersion: 1 },
        )
      ).error?.code,
    ).toBe("22023");
  });

  it("refuses a member who manages documents but not vendors, like apply_intake_review", async () => {
    const w = await createWedding(owner);
    const c = await venue(owner, w);
    const { id } = await item(owner, w, c);
    const budgetEditor = await addMember(w, "review-gtk-budget", { budget: true });
    const { error } = await save(
      budgetEditor,
      w,
      id,
      brochure(c, { goodToKnow: [{ body: "No confetti" }] }),
      { recordVersion: 1 },
    );
    expect(error?.code).toBe("42501");
    expect((await sources(c)).good).toEqual([]);
    expect((await save(stranger, w, id, brochure(c), { recordVersion: 1 })).error?.code).toBe(
      "42501",
    );
  });
});
