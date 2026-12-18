import { beforeAll, describe, expect, it } from "vitest";
import { createUser, createWedding, withSuperuser, type TestUser } from "./helpers";

// VEN-1 (ADR-049): choose_candidate and set_candidate_hold. Chosen is reached only by choosing, is
// reversible, never books, keeps one chosen venue per event, and every write path keeps holds and
// choices consistent.

let owner: TestUser;
let stranger: TestUser;

type Row = { id: string; name: string; stage: string; held_until: string | null; version: number };

async function row(id: string): Promise<Row> {
  return withSuperuser(async (db) => {
    const r = await db.query<Row>(
      `select id, name, stage, held_until::text, version from public.candidates where id = $1`,
      [id],
    );
    return r.rows[0]!;
  });
}

async function choicesOf(wedding: string): Promise<{ event_id: string; candidate_id: string }[]> {
  return withSuperuser(async (db) => {
    const r = await db.query<{ event_id: string; candidate_id: string }>(
      "select event_id, candidate_id from public.venue_choices where wedding_id = $1",
      [wedding],
    );
    return r.rows;
  });
}

async function count(sql: string, args: unknown[]): Promise<number> {
  return withSuperuser(async (db) => Number((await db.query(sql, args)).rows[0].n));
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

async function event(user: TestUser, wedding: string, name: string) {
  const { data, error } = await user.client.rpc("create_event", {
    p_wedding: wedding,
    p_event: { name, kind: "other" },
  });
  if (error) throw error;
  return data as string;
}

async function addMember(
  wedding: string,
  role: "editor" | "viewer",
  label: string,
  permissions: Record<string, boolean> = {},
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

async function choose(
  user: TestUser,
  wedding: string,
  candidate: string,
  opts: { events?: string[]; replace?: boolean; pass?: string[]; addTask?: boolean } = {},
) {
  const { version } = await row(candidate);
  return user.client.rpc("choose_candidate", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_version: version,
    ...(opts.events && { p_events: opts.events }),
    ...(opts.replace !== undefined && { p_replace: opts.replace }),
    ...(opts.pass && { p_pass: opts.pass }),
    ...(opts.addTask !== undefined && { p_add_task: opts.addTask }),
  });
}

async function hold(user: TestUser, wedding: string, candidate: string, date: string | null) {
  const { version } = await row(candidate);
  return user.client.rpc("set_candidate_hold", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_version: version,
    ...(date !== null && { p_held_until: date }),
  });
}

async function setStage(user: TestUser, wedding: string, candidate: string, stage: string) {
  const { version } = await row(candidate);
  return user.client.rpc("set_candidate_stage", {
    p_wedding: wedding,
    p_candidate: candidate,
    p_expected_version: version,
    p_stage: stage,
  });
}

beforeAll(async () => {
  owner = await createUser("choice-owner");
  stranger = await createUser("choice-stranger");
});

describe("choose_candidate", () => {
  it("chooses a venue for an event, audits it, and creates no commitment", async () => {
    const w = await createWedding(owner, { name: "Choose" });
    const reception = await event(owner, w, "Reception");
    const hall = await mk(owner, w, "Hall");

    const { data, error } = await choose(owner, w, hall, { events: [reception] });
    expect(error).toBeNull();
    expect(data).toMatchObject({ passed: 0, replaced: 0, task: null });
    expect((await row(hall)).stage).toBe("chosen");
    expect(await choicesOf(w)).toEqual([{ event_id: reception, candidate_id: hall }]);
    expect(
      await count(
        "select count(*) n from public.audit_events where entity_id = $1 and action = 'candidate.stage_changed' and safe_changes->>'to' = 'chosen'",
        [hall],
      ),
    ).toBe(1);
    expect(
      await count("select count(*) n from public.commitments where wedding_id = $1", [w]),
    ).toBe(0);
  });

  it("is never reachable from the status control or a bulk change", async () => {
    const w = await createWedding(owner, { name: "No shortcut" });
    const hall = await mk(owner, w, "Hall");
    const stage = await setStage(owner, w, hall, "chosen");
    expect(stage.error?.code).toBe("22023");
    const bulk = await owner.client.rpc("bulk_update_candidates", {
      p_wedding: w,
      p_kind: "venue",
      p_items: [{ id: hall, version: (await row(hall)).version }],
      p_action: "stage",
      p_value: "chosen",
    });
    expect(bulk.error?.code).toBe("22023");
    expect((await row(hall)).stage).toBe("saved");
  });

  it("can be undone through the status control, which clears the event choice", async () => {
    const w = await createWedding(owner, { name: "Undo" });
    const e = await event(owner, w, "Reception");
    const hall = await mk(owner, w, "Hall");
    expect((await choose(owner, w, hall, { events: [e] })).error).toBeNull();
    expect((await setStage(owner, w, hall, "considering")).error).toBeNull();
    expect((await row(hall)).stage).toBe("considering");
    expect(await choicesOf(w)).toEqual([]);
  });

  it("needs an event for a venue once the wedding has events, and none for a vendor", async () => {
    const w = await createWedding(owner, { name: "Events needed" });
    const e = await event(owner, w, "Reception");
    const hall = await mk(owner, w, "Hall");
    const dj = await mk(owner, w, "DJ", "vendor", "music");
    expect((await choose(owner, w, hall)).error?.message).toBe("choose an event");
    expect((await choose(owner, w, dj, { events: [e] })).error?.code).toBe("22023");
    expect((await choose(owner, w, dj)).error).toBeNull();
  });

  it("allows one chosen venue per event and asks before replacing", async () => {
    const w = await createWedding(owner, { name: "One per event" });
    const ceremony = await event(owner, w, "Ceremony");
    const reception = await event(owner, w, "Reception");
    const a = await mk(owner, w, "A Hall");
    const b = await mk(owner, w, "B Barn");

    expect((await choose(owner, w, a, { events: [ceremony, reception] })).error).toBeNull();
    const refused = await choose(owner, w, b, { events: [reception] });
    expect(refused.error?.code).toBe("23P01");
    expect((await row(b)).stage).toBe("saved");

    // Replacing one of A's two events leaves A chosen for the other.
    const partly = await choose(owner, w, b, { events: [reception], replace: true });
    expect(partly.error).toBeNull();
    expect(partly.data).toMatchObject({ replaced: 0 });
    expect((await row(a)).stage).toBe("chosen");
    expect(await choicesOf(w)).toEqual(
      expect.arrayContaining([
        { event_id: ceremony, candidate_id: a },
        { event_id: reception, candidate_id: b },
      ]),
    );

    // Replacing its last one sends A back to Considering.
    const fully = await choose(owner, w, b, { events: [ceremony, reception], replace: true });
    expect(fully.data).toMatchObject({ replaced: 1 });
    expect((await row(a)).stage).toBe("considering");
    expect((await choicesOf(w)).every((c) => c.candidate_id === b)).toBe(true);
  });

  it("keeps one chosen venue at a time in a wedding with no events", async () => {
    const w = await createWedding(owner, { name: "No events" });
    const a = await mk(owner, w, "A Hall");
    const b = await mk(owner, w, "B Barn");
    expect((await choose(owner, w, a)).error).toBeNull();
    expect((await choose(owner, w, b)).error?.code).toBe("23P01");
    const replaced = await choose(owner, w, b, { replace: true });
    expect(replaced.data).toMatchObject({ replaced: 1 });
    expect((await row(a)).stage).toBe("considering");
    expect((await row(b)).stage).toBe("chosen");
  });

  it("lets vendors have several chosen in one category", async () => {
    const w = await createWedding(owner, { name: "Vendors" });
    const one = await mk(owner, w, "Band", "vendor", "music");
    const two = await mk(owner, w, "DJ", "vendor", "music");
    expect((await choose(owner, w, one)).error).toBeNull();
    expect((await choose(owner, w, two)).error).toBeNull();
    expect((await row(one)).stage).toBe("chosen");
    expect((await row(two)).stage).toBe("chosen");
  });

  it("marks the picked others as passed, skips booked ones, and adds a to-do without sending anything", async () => {
    const w = await createWedding(owner, { name: "Pass others" });
    const pick = await mk(owner, w, "Pick", "vendor", "florist");
    const other = await mk(owner, w, "Other", "vendor", "florist");
    const signed = await mk(owner, w, "Signed", "vendor", "florist");
    await withSuperuser((db) =>
      db.query("update public.candidates set stage = 'booked' where id = $1", [signed]),
    );

    const { data, error } = await choose(owner, w, pick, {
      pass: [other, signed],
      addTask: true,
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ passed: 1 });
    expect((await row(other)).stage).toBe("declined");
    expect((await row(signed)).stage).toBe("booked");
    const task = await withSuperuser(
      async (db) =>
        (
          await db.query<{ title: string; notes: string; candidate_id: string }>(
            "select title, notes, candidate_id from public.tasks where wedding_id = $1",
            [w],
          )
        ).rows,
    );
    expect(task).toEqual([
      {
        title: "Let the other options know you chose Pick",
        notes: "Marked as passed: Other.",
        candidate_id: pick,
      },
    ]);
  });

  it("refuses to pass an option of another category", async () => {
    const w = await createWedding(owner, { name: "Wrong kind" });
    const pick = await mk(owner, w, "Pick", "vendor", "florist");
    const cake = await mk(owner, w, "Cake", "vendor", "bakery");
    expect((await choose(owner, w, pick, { pass: [cake] })).error?.code).toBe("22023");
    expect((await row(pick)).stage).toBe("saved");
    expect((await row(cake)).stage).toBe("saved");
  });

  it("checks the version and refuses booked records", async () => {
    const w = await createWedding(owner, { name: "Version" });
    const hall = await mk(owner, w, "Hall");
    const stale = await owner.client.rpc("choose_candidate", {
      p_wedding: w,
      p_candidate: hall,
      p_expected_version: 99,
    });
    expect(stale.error?.code).toBe("55000");
    await withSuperuser((db) =>
      db.query("update public.candidates set stage = 'booked' where id = $1", [hall]),
    );
    expect((await choose(owner, w, hall)).error?.code).toBe("22023");
  });

  it("refuses viewers, outsiders, and to-dos for someone without the plan area", async () => {
    const w = await createWedding(owner, { name: "Permissions" });
    const hall = await mk(owner, w, "Hall");
    const viewer = await addMember(w, "viewer", "choice-viewer");
    const vendorsOnly = await addMember(w, "editor", "choice-vendors-editor", { vendors: true });
    for (const who of [viewer, stranger]) {
      expect((await choose(who, w, hall)).error?.code).toBe("42501");
      expect((await hold(who, w, hall, "2027-03-01")).error?.code).toBe("42501");
    }
    expect((await choose(vendorsOnly, w, hall, { addTask: true })).error?.code).toBe("42501");
    expect((await row(hall)).stage).toBe("saved");
    expect((await choose(vendorsOnly, w, hall)).error).toBeNull();
  });

  it("lets only one of two venues chosen at the same moment for one event win", async () => {
    const w = await createWedding(owner, { name: "Race" });
    const e = await event(owner, w, "Reception");
    const a = await mk(owner, w, "A Hall");
    const b = await mk(owner, w, "B Barn");
    const [ra, rb] = await Promise.all([
      choose(owner, w, a, { events: [e] }),
      choose(owner, w, b, { events: [e] }),
    ]);
    const failures = [ra, rb].filter((r) => r.error !== null);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.error?.code).toBe("23P01");
    expect(await choicesOf(w)).toHaveLength(1);
    const stages = [(await row(a)).stage, (await row(b)).stage].sort();
    expect(stages).toEqual(["chosen", "saved"]);
  });
});

describe("set_candidate_hold", () => {
  it("sets, keeps and clears a hold with a version bump and audit", async () => {
    const w = await createWedding(owner, { name: "Hold" });
    const hall = await mk(owner, w, "Hall");
    expect((await hold(owner, w, hall, "2027-03-01")).error).toBeNull();
    const held = await row(hall);
    expect(held.held_until).toBe("2027-03-01");
    expect((await hold(owner, w, hall, "2027-03-01")).data).toBe(held.version);
    expect((await hold(owner, w, hall, null)).error).toBeNull();
    expect((await row(hall)).held_until).toBeNull();
    expect(
      await count(
        "select count(*) n from public.audit_events where entity_id = $1 and action = 'candidate.hold_set'",
        [hall],
      ),
    ).toBe(2);
  });

  it("is cleared by booking or passing, and refused on those statuses", async () => {
    const w = await createWedding(owner, { name: "Hold cleared" });
    const e = await event(owner, w, "Reception");
    const hall = await mk(owner, w, "Hall");
    const barn = await mk(owner, w, "Barn");
    await hold(owner, w, hall, "2027-03-01");
    await hold(owner, w, barn, "2027-03-02");
    expect((await choose(owner, w, hall, { events: [e] })).error).toBeNull();
    expect((await row(hall)).held_until).toBe("2027-03-01");

    // Booking (any path that sets booked) clears the hold and the event choice.
    await withSuperuser((db) =>
      db.query("update public.candidates set stage = 'booked' where id = $1", [hall]),
    );
    expect((await row(hall)).held_until).toBeNull();
    expect(await choicesOf(w)).toEqual([]);

    expect((await setStage(owner, w, barn, "declined")).error).toBeNull();
    expect((await row(barn)).held_until).toBeNull();
    expect((await hold(owner, w, barn, "2027-04-01")).error?.code).toBe("22023");
  });
});
