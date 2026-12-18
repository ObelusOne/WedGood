import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

let owner: TestUser;
let stranger: TestUser;

async function addMember(wedding: string, role: "partner" | "editor" | "viewer", label: string) {
  const user = await createUser(label);
  await withSuperuser((db) =>
    db.query("insert into public.memberships (wedding_id, user_id, role) values ($1,$2,$3)", [
      wedding,
      user.id,
      role,
    ]),
  );
  return user;
}

async function candidate(user: TestUser, wedding: string, kind: "venue" | "vendor" = "venue") {
  const { data, error } = await user.client.rpc("create_candidate_with_profile", {
    p_wedding: wedding,
    p_kind: kind,
    p_category: kind === "venue" ? "venue" : "florist",
    p_name: kind === "venue" ? "Garden House" : "Fern",
  });
  expect(error).toBeNull();
  return data as string;
}

async function dates(id: string): Promise<string[]> {
  return withSuperuser(async (db) => {
    const r = await db.query<{ d: string }>(
      "select to_char(available_on, 'YYYY-MM-DD') d from public.candidate_available_dates where candidate_id = $1 order by 1",
      [id],
    );
    return r.rows.map((x) => x.d);
  });
}

async function actions(wedding: string): Promise<{ action: string; safe_changes: unknown }[]> {
  return withSuperuser(async (db) => {
    const r = await db.query<{ action: string; safe_changes: unknown }>(
      "select action, safe_changes from public.audit_events where wedding_id=$1 and action like 'candidate.available%' order by occurred_at, id",
      [wedding],
    );
    return r.rows;
  });
}

beforeAll(async () => {
  owner = await createUser("avail-owner");
  stranger = await createUser("avail-stranger");
});

describe("available dates", () => {
  it("adds dates, keeps the ones already saved and counts only the new ones", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w);
    const first = await owner.client.rpc("add_candidate_available_dates", {
      p_wedding: w,
      p_candidate: id,
      p_dates: ["2027-06-12", "2027-06-13", "2027-06-13"],
    });
    expect(first.error).toBeNull();
    expect(first.data).toBe(2);
    const again = await owner.client.rpc("add_candidate_available_dates", {
      p_wedding: w,
      p_candidate: id,
      p_dates: ["2027-06-13", "2027-06-14"],
    });
    expect(again.data).toBe(1);
    expect(await dates(id)).toEqual(["2027-06-12", "2027-06-13", "2027-06-14"]);

    const none = await owner.client.rpc("add_candidate_available_dates", {
      p_wedding: w,
      p_candidate: id,
      p_dates: ["2027-06-12"],
    });
    expect(none.data).toBe(0);
    // The audit records counts only, and nothing for a call that changed nothing.
    const log = await actions(w);
    expect(log.map((a) => a.action)).toEqual([
      "candidate.available_dates_added",
      "candidate.available_dates_added",
    ]);
    expect(log.map((a) => a.safe_changes)).toEqual([{ count: 2 }, { count: 1 }]);
  });

  it("works for a vendor too and removes dates one at a time", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w, "vendor");
    await owner.client.rpc("add_candidate_available_dates", {
      p_wedding: w,
      p_candidate: id,
      p_dates: ["2027-09-04", "2027-09-05"],
    });
    const removed = await owner.client.rpc("remove_candidate_available_dates", {
      p_wedding: w,
      p_candidate: id,
      p_dates: ["2027-09-04", "2027-12-25"],
    });
    expect(removed.error).toBeNull();
    expect(removed.data).toBe(1);
    expect(await dates(id)).toEqual(["2027-09-05"]);
  });

  it("refuses an empty, oversized, out-of-range or null list", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w);
    const call = (p_dates: (string | null)[] | null) =>
      owner.client.rpc("add_candidate_available_dates", {
        p_wedding: w,
        p_candidate: id,
        p_dates: p_dates as string[],
      });
    expect((await call([])).error?.code).toBe("22023");
    expect((await call(null)).error?.code).toBe("22023");
    expect((await call(["1999-12-31"])).error?.code).toBe("22023");
    expect((await call(["2027-01-01", null])).error?.code).toBe("22023");
    const many = Array.from({ length: 367 }, (_, i) => {
      const d = new Date(Date.UTC(2027, 0, 1 + i));
      return d.toISOString().slice(0, 10);
    });
    expect((await call(many)).error?.code).toBe("22023");
    expect(await dates(id)).toEqual([]);
  });

  it("holds at most 1,000 dates and undoes the call that went over", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w);
    const run = (start: number, n: number) =>
      owner.client.rpc("add_candidate_available_dates", {
        p_wedding: w,
        p_candidate: id,
        p_dates: Array.from({ length: n }, (_, i) =>
          new Date(Date.UTC(2027, 0, 1 + start + i)).toISOString().slice(0, 10),
        ),
      });
    for (const start of [0, 300, 600]) expect((await run(start, 300)).error).toBeNull();
    expect((await dates(id)).length).toBe(900);
    expect((await run(900, 100)).error).toBeNull();
    const over = await run(1000, 1);
    expect(over.error?.code).toBe("54000");
    expect((await dates(id)).length).toBe(1000);
  });

  it("is limited to members who manage vendors, and to this wedding's records", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w);
    const viewer = await addMember(w, "viewer", "avail-viewer");
    for (const user of [viewer, stranger]) {
      const add = await user.client.rpc("add_candidate_available_dates", {
        p_wedding: w,
        p_candidate: id,
        p_dates: ["2027-06-12"],
      });
      expect(add.error?.code).toBe("42501");
      const remove = await user.client.rpc("remove_candidate_available_dates", {
        p_wedding: w,
        p_candidate: id,
        p_dates: ["2027-06-12"],
      });
      expect(remove.error?.code).toBe("42501");
    }
    // Another wedding's record can't be reached through my own wedding.
    const mine = await createWedding(stranger);
    const cross = await stranger.client.rpc("add_candidate_available_dates", {
      p_wedding: mine,
      p_candidate: id,
      p_dates: ["2027-06-12"],
    });
    expect(cross.error?.code).toBe("42501");
    expect(await dates(id)).toEqual([]);
  });

  it("is readable by members only, and goes with the record", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w);
    await owner.client.rpc("add_candidate_available_dates", {
      p_wedding: w,
      p_candidate: id,
      p_dates: ["2027-06-12"],
    });
    const viewer = await addMember(w, "viewer", "avail-reader");
    const seen = await viewer.client.from("candidate_available_dates").select("available_on");
    expect(seen.data).toHaveLength(1);
    const hidden = await stranger.client.from("candidate_available_dates").select("available_on");
    expect(hidden.data).toEqual([]);
    const write = await owner.client
      .from("candidate_available_dates")
      .insert({ wedding_id: w, candidate_id: id, available_on: "2027-06-20" });
    expect(write.error).not.toBeNull();
    await withSuperuser((db) => db.query("delete from public.candidates where id = $1", [id]));
    expect(await dates(id)).toEqual([]);
  });
});

describe("set_candidate_availability", () => {
  it("sets, changes and clears the status for a venue and a vendor, with one version bump each", async () => {
    const w = await createWedding(owner);
    for (const kind of ["venue", "vendor"] as const) {
      const id = await candidate(owner, w, kind);
      const set = await owner.client.rpc("set_candidate_availability", {
        p_wedding: w,
        p_candidate: id,
        p_expected_version: 1,
        p_availability: "limited",
      });
      expect(set.error).toBeNull();
      const bumped = set.data as number;
      expect(bumped).toBeGreaterThan(1);

      const same = await owner.client.rpc("set_candidate_availability", {
        p_wedding: w,
        p_candidate: id,
        p_expected_version: bumped,
        p_availability: "limited",
      });
      expect(same.data).toBe(bumped);

      const cleared = await owner.client.rpc("set_candidate_availability", {
        p_wedding: w,
        p_candidate: id,
        p_expected_version: bumped,
      });
      expect(cleared.data).toBe(bumped + 1);
      const row = await withSuperuser((db) =>
        db.query<{ availability: string | null }>(
          "select availability from public.candidates where id = $1",
          [id],
        ),
      );
      expect(row.rows[0]?.availability).toBeNull();
    }
    const log = await withSuperuser((db) =>
      db.query<{ safe_changes: unknown }>(
        "select safe_changes from public.audit_events where wedding_id=$1 and action='candidate.availability_changed' order by occurred_at, id",
        [w],
      ),
    );
    expect(log.rows.map((r) => r.safe_changes)).toEqual([
      { from: null, to: "limited" },
      { from: "limited", to: null },
      { from: null, to: "limited" },
      { from: "limited", to: null },
    ]);
  });

  it("refuses a stale version, an unknown status and anyone who can't manage vendors", async () => {
    const w = await createWedding(owner);
    const id = await candidate(owner, w);
    const args = { p_wedding: w, p_candidate: id, p_expected_version: 1 };
    const set = await owner.client.rpc("set_candidate_availability", {
      ...args,
      p_availability: "available",
    });
    expect(set.error).toBeNull();
    const stale = await owner.client.rpc("set_candidate_availability", {
      ...args,
      p_availability: "unavailable",
    });
    expect(stale.error?.code).toBe("55000");
    const bad = await owner.client.rpc("set_candidate_availability", {
      ...args,
      p_expected_version: set.data as number,
      p_availability: "maybe",
    });
    expect(bad.error?.code).toBe("22023");
    const viewer = await addMember(w, "viewer", "avail-status-viewer");
    for (const user of [viewer, stranger]) {
      const { error } = await user.client.rpc("set_candidate_availability", {
        ...args,
        p_expected_version: set.data as number,
        p_availability: "limited",
      });
      expect(error?.code).toBe("42501");
    }
  });
});
