import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// Good to know (ADR-082 amendment): a record's rules and limits. Member-readable; written only by
// members who manage vendors, through the functions; the same words are one line; stale pages are
// refused; a record's list goes with it.

let owner: TestUser;
let stranger: TestUser;

async function q<T extends Record<string, unknown>>(sql: string, args: unknown[]): Promise<T[]> {
  return withSuperuser(async (db) => (await db.query(sql, args)).rows as T[]);
}

async function mk(user: TestUser, wedding: string, name: string) {
  const { data, error } = await user.client.rpc("create_candidate", {
    p_wedding: wedding,
    p_kind: "venue",
    p_category: "venue",
    p_name: name,
  });
  if (error) throw error;
  return data as string;
}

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

const add = (user: TestUser, wedding: string, candidate: string, body: string) =>
  user.client.rpc("add_good_to_know", { p_wedding: wedding, p_candidate: candidate, p_body: body });

type Row = { id: string; body: string; source: string; position: number; version: number };
const listOf = (candidate: string) =>
  q<Row>(
    "select id, body, source, position, version from public.candidate_good_to_know where candidate_id = $1 order by position",
    [candidate],
  );

beforeAll(async () => {
  owner = await createUser("gtk-owner");
  stranger = await createUser("gtk-stranger");
});

describe("Good to know", () => {
  it("adds lines in order, tidied, with the same words kept once", async () => {
    const w = await createWedding(owner);
    const hall = await mk(owner, w, "Harbour Hall");
    const first = await add(owner, w, hall, "  Music   ends by 11:00 pm ");
    expect(first.error).toBeNull();
    expect((await add(owner, w, hall, "No confetti")).error).toBeNull();
    // A retry, or the same words in another case, is the same line.
    const again = await add(owner, w, hall, "music ends BY 11:00 pm");
    expect(again.error).toBeNull();
    expect(again.data).toBe(first.data);
    const rows = await listOf(hall);
    expect(rows.map((r) => [r.body, r.source, r.position])).toEqual([
      ["Music ends by 11:00 pm", "manual", 0],
      ["No confetti", "manual", 1],
    ]);
    const audit = await q<{ n: number }>(
      "select count(*)::int as n from public.audit_events where entity_id = $1 and action = 'candidate.good_to_know_added'",
      [hall],
    );
    expect(audit[0]!.n).toBe(2);
  });

  it("changes a line only from the version shown, and refuses words already listed", async () => {
    const w = await createWedding(owner);
    const hall = await mk(owner, w, "Harbour Hall");
    await add(owner, w, hall, "Music ends by 11:00 pm");
    await add(owner, w, hall, "No confetti");
    const [music] = await listOf(hall);
    const changed = await owner.client.rpc("update_good_to_know", {
      p_wedding: w,
      p_item: music!.id,
      p_expected_version: music!.version,
      p_body: "Music ends by midnight",
    });
    expect(changed.error).toBeNull();
    expect(changed.data).toBe(music!.version + 1);
    const stale = await owner.client.rpc("update_good_to_know", {
      p_wedding: w,
      p_item: music!.id,
      p_expected_version: music!.version,
      p_body: "Music ends by 1:00 am",
    });
    expect(stale.error?.code).toBe("55000");
    const duplicate = await owner.client.rpc("update_good_to_know", {
      p_wedding: w,
      p_item: music!.id,
      p_expected_version: music!.version + 1,
      p_body: "no confetti",
    });
    expect(duplicate.error?.code).toBe("23505");
    const removedStale = await owner.client.rpc("remove_good_to_know", {
      p_wedding: w,
      p_item: music!.id,
      p_expected_version: music!.version,
    });
    expect(removedStale.error?.code).toBe("55000");
    const removed = await owner.client.rpc("remove_good_to_know", {
      p_wedding: w,
      p_item: music!.id,
      p_expected_version: music!.version + 1,
    });
    expect(removed.error).toBeNull();
    expect((await listOf(hall)).map((r) => r.body)).toEqual(["No confetti"]);
  });

  it("refuses blank, long, too many, archived records and another wedding's record", async () => {
    const w = await createWedding(owner);
    const hall = await mk(owner, w, "Harbour Hall");
    expect((await add(owner, w, hall, "   ")).error?.code).toBe("22023");
    expect((await add(owner, w, hall, "x".repeat(201))).error?.code).toBe("22023");
    for (let i = 0; i < 30; i++) expect((await add(owner, w, hall, `Rule ${i}`)).error).toBeNull();
    expect((await add(owner, w, hall, "One more")).error?.code).toBe("54000");

    const other = await createWedding(owner);
    expect((await add(owner, other, hall, "Wrong wedding")).error?.code).toBe("42501");
    await withSuperuser((db) =>
      db.query("update public.candidates set archived_at = now() where id = $1", [hall]),
    );
    expect((await add(owner, w, hall, "Archived")).error?.code).toBe("55000");
  });

  it("lets members read the list but only vendor managers write; outsiders see nothing", async () => {
    const w = await createWedding(owner);
    const hall = await mk(owner, w, "Harbour Hall");
    await add(owner, w, hall, "Music ends by 11:00 pm");
    const viewer = await addMember(w, "viewer", "gtk-viewer");
    const budgetEditor = await addMember(w, "editor", "gtk-budget", { budget: true });
    const vendorsEditor = await addMember(w, "editor", "gtk-vendors", { vendors: true });

    const seen = await viewer.client
      .from("candidate_good_to_know")
      .select("body")
      .eq("candidate_id", hall);
    expect(seen.data?.map((r) => r.body)).toEqual(["Music ends by 11:00 pm"]);
    const hidden = await stranger.client
      .from("candidate_good_to_know")
      .select("body")
      .eq("candidate_id", hall);
    expect(hidden.data).toEqual([]);

    expect((await add(viewer, w, hall, "No candles")).error?.code).toBe("42501");
    expect((await add(budgetEditor, w, hall, "No candles")).error?.code).toBe("42501");
    expect((await add(stranger, w, hall, "No candles")).error?.code).toBe("42501");
    expect((await add(vendorsEditor, w, hall, "No candles")).error).toBeNull();
    const [row] = await listOf(hall);
    const viewerRemove = await viewer.client.rpc("remove_good_to_know", {
      p_wedding: w,
      p_item: row!.id,
      p_expected_version: row!.version,
    });
    expect(viewerRemove.error?.code).toBe("42501");

    // No direct writes, even for the owner.
    const direct = await owner.client
      .from("candidate_good_to_know")
      .insert({ wedding_id: w, candidate_id: hall, body: "Direct", position: 9 });
    expect(direct.error).not.toBeNull();
  });

  it("keeps a line from a file when the file is deleted, and goes with its record", async () => {
    const w = await createWedding(owner);
    const hall = await mk(owner, w, "Harbour Hall");
    const doc = await withSuperuser(async (db) => {
      const r = await db.query(
        `insert into public.documents (id, wedding_id, kind, title, storage_key, mime, bytes, uploaded_by)
         select g, $1::uuid, 'other', 'Brochure', $1::uuid::text || '/' || g::text, 'application/pdf', 10, $2::uuid
           from gen_random_uuid() g returning id`,
        [w, owner.id],
      );
      const id = r.rows[0].id as string;
      await db.query(
        `insert into public.candidate_good_to_know (wedding_id, candidate_id, body, source, document_id, evidence, position)
         values ($1, $2, 'Music must end by 11:00 pm.', 'file', $3, 'Music must end by 11:00 pm.', 0)`,
        [w, hall, id],
      );
      return id;
    });
    // A typed line can't carry a file.
    const bad = await withSuperuser((db) =>
      db
        .query(
          `insert into public.candidate_good_to_know (wedding_id, candidate_id, body, source, document_id, position)
           values ($1, $2, 'Typed', 'manual', $3, 1)`,
          [w, hall, doc],
        )
        .then(
          () => null,
          (e: { code: string }) => e.code,
        ),
    );
    expect(bad).toBe("23514");
    await withSuperuser((db) => db.query("delete from public.documents where id = $1", [doc]));
    const kept = await q<{ document_id: string | null; evidence: string | null }>(
      "select document_id, evidence from public.candidate_good_to_know where candidate_id = $1",
      [hall],
    );
    expect(kept).toEqual([{ document_id: null, evidence: "Music must end by 11:00 pm." }]);
    await withSuperuser((db) => db.query("delete from public.candidates where id = $1", [hall]));
    expect(await listOf(hall)).toEqual([]);
  });
});
