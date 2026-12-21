import { randomUUID, createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import {
  buildCandidatePreview,
  candidateImportTemplate,
  candidateRowsToCommit,
  guessCandidateMapping,
  toCandidateImportPayload,
} from "@/domain/candidates/import";
import { parseCsv, toCsv } from "@/domain/guests/csv";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// ADR-053: import_candidates stores a whole batch in one transaction through the same create
// path as the Add form, replays a repeated request, and refuses people who can't manage vendors.

let owner: TestUser;
let viewer: TestUser;
let stranger: TestUser;

const hash = (s: string = randomUUID()) => createHash("sha256").update(s).digest("hex");

function run(
  user: TestUser,
  wedding: string,
  rows: unknown[],
  key = randomUUID(),
  requestHash = hash(),
) {
  return user.client.rpc("import_candidates", {
    p_wedding: wedding,
    p_rows: rows,
    p_idempotency_key: key,
    p_request_hash: requestHash,
  });
}

type Row = {
  name: string;
  kind: string;
  category: string;
  location: string | null;
  price_minor: string | null;
  price_basis: string | null;
  price_currency: string | null;
  contact_website: string | null;
  venue_category: string | null;
  availability: string | null;
  subdivision_code: string | null;
  address_source: string | null;
  address_review_reason: string | null;
  seated_capacity: number | null;
  max_guests: number | null;
};

async function saved(wedding: string): Promise<Row[]> {
  return withSuperuser(async (db) => {
    const r = await db.query<Row>(
      `select c.name, c.kind, c.category, c.location, c.price_minor, c.price_basis, c.price_currency,
              c.contact_website, c.venue_category, c.availability, c.subdivision_code,
              c.address_source, c.address_review_reason, v.seated_capacity, v.max_guests
         from public.candidates c left join public.venues v on v.candidate_id = c.id
        where c.wedding_id = $1 order by c.name`,
      [wedding],
    );
    return r.rows;
  });
}

async function audits(wedding: string) {
  return withSuperuser(async (db) => {
    const r = await db.query<{ action: string; n: string }>(
      `select action, count(*) as n from public.audit_events
        where wedding_id = $1 and action like 'candidate.%' group by action order by action`,
      [wedding],
    );
    return Object.fromEntries(r.rows.map((x) => [x.action, Number(x.n)]));
  });
}

beforeAll(async () => {
  owner = await createUser("import-owner");
  viewer = await createUser("import-viewer");
  stranger = await createUser("import-stranger");
});

describe("import_candidates", () => {
  it("stores the template's rows exactly as the preview read them, in one batch", async () => {
    const wedding = await createWedding(owner, { name: "Template import" });
    const csv = parseCsv(toCsv(candidateImportTemplate()), "rows");
    if (!csv.ok) throw new Error(csv.error);
    const guess = guessCandidateMapping(csv.headers, csv.rows);
    const preview = buildCandidatePreview(
      csv.rows,
      csv.headers,
      guess.mapping,
      { defaultType: null, keepInNotes: guess.keepInNotes },
      [],
      "USD",
    );
    const rows = candidateRowsToCommit(preview, false).map(toCandidateImportPayload);
    expect(rows).toHaveLength(6);

    const { data, error } = await run(owner, wedding, rows);
    expect(error).toBeNull();
    expect(data).toMatchObject({ venues: 2, vendors: 4, repeated: false });
    // The new records' ids come back in row order, for the photo search that follows.
    const ids = (data as { candidates: string[] }).candidates;
    const names = await withSuperuser(async (db) => {
      const r = await db.query<{ id: string; name: string }>(
        "select id, name from public.candidates where wedding_id = $1",
        [wedding],
      );
      return new Map(r.rows.map((x) => [x.id, x.name]));
    });
    expect(ids.map((id) => names.get(id))).toEqual(rows.map((r) => r.name));

    const stored = await saved(wedding);
    expect(stored).toHaveLength(6);
    const barn = stored.find((r) => r.name === "Example: Willow Creek Barn");
    expect(barn).toMatchObject({
      kind: "venue",
      category: "venue",
      location: "1200 Orchard Road, Healdsburg, CA 95448, United States",
      price_minor: "1850000",
      price_basis: "total",
      price_currency: "USD",
      contact_website: "https://willowcreekbarn.example/",
      availability: "available",
      subdivision_code: "US-CA",
      address_source: "manual",
      address_review_reason: null,
      seated_capacity: 180,
      max_guests: 200,
    });
    const band = stored.find((r) => r.name === "Example: Midnight Avenue Band");
    expect(band).toMatchObject({ kind: "vendor", category: "music", availability: "unavailable" });
    expect(band?.location).toBeNull();
    expect(await audits(wedding)).toEqual({
      "candidate.created": 6,
      "candidate.imported": 1,
      "candidate.profile_updated": 6,
    });
  });

  it("replays a repeated request without saving twice, even when its rows now differ", async () => {
    const wedding = await createWedding(owner, { name: "Replay" });
    const key = randomUUID();
    const request = hash("same request");
    const first = await run(
      owner,
      wedding,
      [{ kind: "venue", category: "venue", name: "Hall" }],
      key,
      request,
    );
    expect(first.error).toBeNull();
    // The retry's preview sees "Hall" as a duplicate now, so it sends no rows.
    const again = await run(owner, wedding, [], key, request);
    expect(again.error).toBeNull();
    expect(again.data).toMatchObject({
      import: (first.data as { import: string }).import,
      venues: 1,
      vendors: 0,
      candidates: (first.data as { candidates: string[] }).candidates,
      repeated: true,
    });
    expect((first.data as { candidates: string[] }).candidates).toHaveLength(1);
    expect(await saved(wedding)).toHaveLength(1);

    const reused = await run(
      owner,
      wedding,
      [{ kind: "venue", category: "venue", name: "Other" }],
      key,
      hash("different"),
    );
    expect(reused.error?.code).toBe("23505");
    expect(await saved(wedding)).toHaveLength(1);
  });

  it("refuses an empty batch without keeping its key", async () => {
    const wedding = await createWedding(owner, { name: "Empty" });
    const key = randomUUID();
    const request = hash();
    const empty = await run(owner, wedding, [], key, request);
    expect(empty.error?.code).toBe("22023");
    const real = await run(
      owner,
      wedding,
      [{ kind: "vendor", category: "florist", name: "Petal" }],
      key,
      request,
    );
    expect(real.error).toBeNull();
    expect(real.data).toMatchObject({ vendors: 1, repeated: false });
  });

  it("rolls the whole batch back when any row is refused", async () => {
    const wedding = await createWedding(owner, { name: "Atomic" });
    const good = { kind: "venue", category: "venue", name: "Good Hall" };
    for (const bad of [
      { kind: "vendor", category: "florist", name: "Big Florist", seated_capacity: 100 },
      { kind: "venue", category: "venue", name: "No basis", price_minor: 500000 },
      { kind: "venue", category: "venue", name: "" },
      { kind: "vendor", category: "venue", name: "Wrong kind" },
      { kind: "venue", category: "venue", name: "Extra", is_favorite: true },
      { kind: "venue", category: "venue", name: "Nested", notes: { a: 1 } },
      { kind: "venue", category: "venue", name: "Geocoded", address_source: "geocoder" },
    ]) {
      const { error } = await run(owner, wedding, [good, bad]);
      expect(error, JSON.stringify(bad)).not.toBeNull();
    }
    expect(await saved(wedding)).toEqual([]);
    expect(await audits(wedding)).toEqual({});
  });

  it("refuses viewers and people outside the wedding", async () => {
    const wedding = await createWedding(owner, { name: "Private list" });
    await withSuperuser((db) =>
      db.query(
        "insert into public.memberships (wedding_id, user_id, role) values ($1,$2,'viewer')",
        [wedding, viewer.id],
      ),
    );
    const row = { kind: "venue", category: "venue", name: "Sneaky Hall" };
    expect((await run(viewer, wedding, [row])).error?.code).toBe("42501");
    expect((await run(stranger, wedding, [row])).error?.code).toBe("42501");
    expect(await saved(wedding)).toEqual([]);
  });

  it("caps a batch at 500 rows", async () => {
    const wedding = await createWedding(owner, { name: "Cap" });
    const rows = Array.from({ length: 501 }, (_, i) => ({
      kind: "venue",
      category: "venue",
      name: `Hall ${i}`,
    }));
    expect((await run(owner, wedding, rows)).error?.code).toBe("22023");
    expect(await saved(wedding)).toEqual([]);
  });
});
