import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// EVT-3 (ADR-075): events created with the wedding in one create_wedding call and one idempotency
// key, and "Add several events" as one create_events call. All or nothing; a retry creates nothing
// twice; every rule a single event has (permission, 12-event limit, unique name, payload check,
// audit) holds for each. Every name is synthetic.

const key = () => `key-${randomUUID()}`;

async function ok<T>(
  p: PromiseLike<{ data: T; error: { message: string; code?: string } | null }>,
) {
  const r = await p;
  if (r.error) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}
async function code(p: PromiseLike<{ error: { code?: string } | null }>) {
  return (await p).error?.code ?? null;
}
const q = async <T>(sql: string, params: unknown[] = []) =>
  withSuperuser(async (db) => (await db.query(sql, params)).rows as T[]);

let owner: TestUser;
let helper: TestUser; // editor granted the guest list
let viewer: TestUser; // editor with no areas
let stranger: TestUser;

const weddingArgs = (name: string) => ({
  p_name: name,
  p_timezone: "America/Chicago",
  p_base_currency: "USD",
});

async function eventsOf(wedding: string) {
  return q<{ name: string; kind: string; local_date: string | null }>(
    `select name, kind, to_char(local_date, 'YYYY-MM-DD') as local_date
       from public.events where wedding_id = $1 order by lower(name)`,
    [wedding],
  );
}

async function weddingsNamed(user: TestUser, name: string) {
  const rows = await q<{ n: number }>(
    `select count(*)::int n from public.weddings w
       join public.memberships m on m.wedding_id = w.id
      where m.user_id = $1 and w.name = $2`,
    [user.id, name],
  );
  return rows[0]?.n ?? 0;
}

const named = (n: number, prefix = "Party") =>
  Array.from({ length: n }, (_, i) => ({ name: `${prefix} ${i + 1}`, kind: "other" }));

beforeAll(async () => {
  [owner, helper, viewer, stranger] = await Promise.all([
    createUser("evt3-owner"),
    createUser("evt3-helper"),
    createUser("evt3-viewer"),
    createUser("evt3-stranger"),
  ]);
});

describe("create_wedding with events (EVT-3)", () => {
  it("creates the wedding, its owner and every event in one call, each audited", async () => {
    const w = (await ok(
      owner.client.rpc("create_wedding", {
        ...weddingArgs("Up front (example)"),
        p_idempotency_key: key(),
        p_events: [
          { name: "Ceremony", kind: "ceremony", localDate: "2099-06-12" },
          { name: "Reception", kind: "reception", localDate: null },
          { name: "Golf outing", kind: "other", localDate: "2099-06-11" },
        ],
      }),
    )) as string;
    // Ordered by name: events made in one transaction share their creation time.
    expect(await eventsOf(w)).toEqual([
      { name: "Ceremony", kind: "ceremony", local_date: "2099-06-12" },
      { name: "Golf outing", kind: "other", local_date: "2099-06-11" },
      { name: "Reception", kind: "reception", local_date: null },
    ]);
    const [member] = await q<{ role: string }>(
      "select role from public.memberships where wedding_id = $1 and user_id = $2",
      [w, owner.id],
    );
    expect(member?.role).toBe("owner");
    const audit = await q<{ action: string; n: number }>(
      `select action, count(*)::int n from public.audit_events
        where wedding_id = $1 group by action order by action`,
      [w],
    );
    expect(audit).toEqual([
      { action: "event.created", n: 3 },
      { action: "wedding.created", n: 1 },
    ]);
  });

  it("returns the same wedding on a retry with the same key, without a second set of events", async () => {
    const k = key();
    const args = {
      ...weddingArgs("Retry up front (example)"),
      p_idempotency_key: k,
      p_events: [
        { name: "Brunch", kind: "brunch" },
        { name: "Welcome party", kind: "welcome" },
      ],
    };
    const first = (await ok(owner.client.rpc("create_wedding", args))) as string;
    const second = (await ok(owner.client.rpc("create_wedding", args))) as string;
    expect(second).toBe(first);
    expect(await eventsOf(first)).toHaveLength(2);
    expect(await weddingsNamed(owner, "Retry up front (example)")).toBe(1);

    // The same key with different events is refused rather than guessed.
    expect(
      await code(
        owner.client.rpc("create_wedding", {
          ...args,
          p_events: [{ name: "Brunch", kind: "brunch" }],
        }),
      ),
    ).toBe("23505");
    expect(await weddingsNamed(owner, "Retry up front (example)")).toBe(1);
  });

  it("refuses the whole wedding when any event is refused, and keeps the key unused", async () => {
    const name = "All or nothing (example)";
    const k = key();
    const bad = [
      [
        { name: "Ceremony", kind: "ceremony" },
        { name: "Gala", kind: "gala" },
      ],
      [{ name: "Reception" }, { name: "reception" }],
      [{ name: "" }],
      named(13),
    ];
    const codes: (string | null)[] = [];
    for (const events of bad) {
      codes.push(
        await code(
          owner.client.rpc("create_wedding", {
            ...weddingArgs(name),
            p_idempotency_key: k,
            p_events: events,
          }),
        ),
      );
    }
    expect(codes).toEqual(["22023", "23505", "22023", "54000"]);
    expect(
      await code(
        owner.client.rpc("create_wedding", {
          ...weddingArgs(name),
          p_events: { name: "Ceremony" },
        }),
      ),
    ).toBe("22023");
    expect(await weddingsNamed(owner, name)).toBe(0);
    const keys = await q<{ n: number }>(
      `select count(*)::int n from public.idempotency_keys
        where actor_scope = $1 and operation = 'create_wedding' and key = $2`,
      [owner.id, k],
    );
    expect(keys[0]?.n).toBe(0);

    // Nothing was kept, so the same key now creates the wedding once it is corrected.
    const w = (await ok(
      owner.client.rpc("create_wedding", {
        ...weddingArgs(name),
        p_idempotency_key: k,
        p_events: named(12),
      }),
    )) as string;
    expect(await eventsOf(w)).toHaveLength(12);
  });

  it("treats an empty list as no events, hashing as a request without them", async () => {
    const k = key();
    const first = (await ok(
      owner.client.rpc("create_wedding", {
        ...weddingArgs("No events (example)"),
        p_idempotency_key: k,
      }),
    )) as string;
    const again = (await ok(
      owner.client.rpc("create_wedding", {
        ...weddingArgs("No events (example)"),
        p_idempotency_key: k,
        p_events: [],
      }),
    )) as string;
    expect(again).toBe(first);
    expect(await eventsOf(first)).toEqual([]);
  });

  it("still works for callers that send no events", async () => {
    const w = await createWedding(owner, { name: "Plain (example)" });
    expect(await eventsOf(w)).toEqual([]);
  });
});

describe("create_events (Add several events)", () => {
  async function wedding(label: string) {
    const w = await createWedding(owner, { name: `${label} (example)` });
    await withSuperuser((db) =>
      db.query(
        `insert into public.memberships (wedding_id, user_id, role, permissions) values
           ($1, $2, 'editor', '{"guests":true}'), ($1, $3, 'editor', '{}')`,
        [w, helper.id, viewer.id],
      ),
    );
    return w;
  }

  it("adds several events at once, and a retry with the same key adds nothing", async () => {
    const w = await wedding("Several");
    await ok(
      owner.client.rpc("create_event", {
        p_wedding: w,
        p_event: { name: "Ceremony", kind: "ceremony" },
      }),
    );
    const k = key();
    const events = [
      { name: "Rehearsal dinner", kind: "rehearsal", localDate: "2099-06-11" },
      { name: "Golf outing", kind: "other" },
    ];
    expect(
      await ok(
        owner.client.rpc("create_events", { p_wedding: w, p_events: events, p_idempotency_key: k }),
      ),
    ).toBe(2);
    expect(
      await ok(
        owner.client.rpc("create_events", { p_wedding: w, p_events: events, p_idempotency_key: k }),
      ),
    ).toBe(2);
    expect((await eventsOf(w)).map((e) => e.name)).toEqual([
      "Ceremony",
      "Golf outing",
      "Rehearsal dinner",
    ]);
    expect(
      await code(
        owner.client.rpc("create_events", {
          p_wedding: w,
          p_events: [{ name: "Brunch", kind: "brunch" }],
          p_idempotency_key: k,
        }),
      ),
    ).toBe("23505");
    const audit = await q<{ n: number }>(
      "select count(*)::int n from public.audit_events where wedding_id = $1 and action = 'event.created'",
      [w],
    );
    expect(audit[0]?.n).toBe(3);
  });

  it("lets a guest-list editor add them, and refuses a viewer and a stranger with nothing created", async () => {
    const w = await wedding("Who adds");
    expect(
      await ok(
        helper.client.rpc("create_events", {
          p_wedding: w,
          p_events: [{ name: "Brunch", kind: "brunch" }],
        }),
      ),
    ).toBe(1);
    for (const user of [viewer, stranger]) {
      expect(
        await code(
          user.client.rpc("create_events", { p_wedding: w, p_events: [{ name: "After-party" }] }),
        ),
      ).toBe("42501");
    }
    expect((await eventsOf(w)).map((e) => e.name)).toEqual(["Brunch"]);
  });

  it("is all or nothing past the limit, on a name clash, or with a bad event", async () => {
    const w = await wedding("Limits");
    await ok(owner.client.rpc("create_events", { p_wedding: w, p_events: named(10, "Old") }));

    // Ten already there: three more passes twelve, so none of the three is added.
    expect(
      await code(owner.client.rpc("create_events", { p_wedding: w, p_events: named(3) })),
    ).toBe("54000");
    // A name the wedding already uses (ignoring case), or twice in the batch.
    expect(
      await code(
        owner.client.rpc("create_events", {
          p_wedding: w,
          p_events: [{ name: "Brunch" }, { name: "OLD 1" }],
        }),
      ),
    ).toBe("23505");
    expect(
      await code(
        owner.client.rpc("create_events", {
          p_wedding: w,
          p_events: [{ name: "Brunch" }, { name: "brunch" }],
        }),
      ),
    ).toBe("23505");
    // A bad kind, an empty list, or something that is not a list.
    expect(
      await code(
        owner.client.rpc("create_events", {
          p_wedding: w,
          p_events: [{ name: "Brunch" }, { name: "Gala", kind: "gala" }],
        }),
      ),
    ).toBe("22023");
    expect(await code(owner.client.rpc("create_events", { p_wedding: w, p_events: [] }))).toBe(
      "22023",
    );
    expect(
      await code(owner.client.rpc("create_events", { p_wedding: w, p_events: { name: "Brunch" } })),
    ).toBe("22023");
    expect(await eventsOf(w)).toHaveLength(10);

    // Two more fit exactly.
    expect(await ok(owner.client.rpc("create_events", { p_wedding: w, p_events: named(2) }))).toBe(
      2,
    );
    expect(await eventsOf(w)).toHaveLength(12);
  });
});
