import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { adminClient, anonClient, createUser, createWedding, withSuperuser } from "./helpers";
import type { TestUser } from "./helpers";

// RF-04B (ADR-060): couple photos on the guest website. The rules that matter are privacy rules: a
// draft photo is never public, unpublishing ends access at once, and nobody outside the wedding
// can reach another wedding's photos or the private bucket. Real local Postgres, PostgREST, RLS and
// Storage. Every name and photo here is synthetic.

const BUCKET = "wedding-site-photos";
// A real 1x1 WebP, so the bucket's type rule is met by real bytes.
const WEBP = Buffer.from("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==", "base64");
const SIZES = [480, 960, 1600];

let owner: TestUser;
let other: TestUser;

const sha = (raw: string) => createHash("sha256").update(raw).digest("hex");
const client = () => `c-${randomUUID().slice(0, 12)}`;
const slug = () => `photos-${randomUUID().slice(0, 8)}`;

beforeAll(async () => {
  owner = await createUser("photo-owner");
  other = await createUser("photo-other");
});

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

const keyOf = (place: "draft" | "published", w: string, photo: string, size: number) =>
  `${place}/${w}/${photo}/${size}.webp`;

/** Puts the three sizes in one place, as the app does. */
async function putPhoto(place: "draft" | "published", w: string, photo: string) {
  for (const size of SIZES) {
    const up = await adminClient()
      .storage.from(BUCKET)
      .upload(keyOf(place, w, photo, size), WEBP, { contentType: "image/webp", upsert: true });
    if (up.error) throw new Error(up.error.message);
  }
}

const draft = { template: "classic", title: "Alex & Morgan", faq: [], registry: [], events: [] };

type Site = { w: string; version: number };
/** A wedding with a saved draft (site version 1). */
async function mkSite(u: TestUser = owner): Promise<Site> {
  const w = await createWedding(u);
  const saved = await u.client.rpc("save_site_draft", {
    p_wedding: w,
    p_expected_version: 0,
    p_draft: draft,
  });
  if (saved.error) throw new Error(saved.error.message);
  return { w, version: saved.data as number };
}

type Slot = "cover" | "story";
async function setPhoto(
  u: TestUser,
  site: Site,
  slotName: Slot,
  photo: string,
  over: Partial<{
    version: number;
    alt: string;
    rights: string;
    width: number;
    height: number;
  }> = {},
) {
  return u.client.rpc("set_site_photo", {
    p_wedding: site.w,
    p_expected_version: over.version ?? site.version,
    p_slot: slotName,
    p_photo: photo,
    p_alt: over.alt ?? "Two people laughing",
    p_rights: over.rights ?? "own",
    p_width: over.width ?? 1600,
    p_height: over.height ?? 1067,
  });
}

/** Stores a draft photo and sets it. Returns the id and the site's new version. */
async function addPhoto(u: TestUser, site: Site, slotName: Slot, over = {}) {
  const id = randomUUID();
  await putPhoto("draft", site.w, id);
  const r = await setPhoto(u, site, slotName, id, over);
  if (r.error) throw new Error(r.error.message);
  site.version = await versionOf(site.w);
  return id;
}

const row = (w: string) =>
  withSuperuser(async (db) => {
    const r = await db.query<{
      version: number;
      draft_rev: number;
      photos: Record<string, Record<string, unknown>>;
      published: Record<string, unknown> | null;
      slug: string | null;
    }>(
      "select version, draft_rev, photos, published, slug from public.wedding_sites where wedding_id = $1",
      [w],
    );
    return r.rows[0]!;
  });
const versionOf = async (w: string) => (await row(w)).version;

const publish = async (u: TestUser, site: Site, s: string) => {
  const r = await u.client.rpc("publish_site", {
    p_wedding: site.w,
    p_expected_version: site.version,
    p_slug: s,
  });
  if (!r.error) site.version = r.data as number;
  return r;
};
const unpublish = async (u: TestUser, site: Site) => {
  const r = await u.client.rpc("unpublish_site", {
    p_wedding: site.w,
    p_expected_version: site.version,
  });
  if (!r.error) site.version = r.data as number;
  return r;
};
const publicPrefix = async (s: string, photo: string) =>
  (await adminClient().rpc("public_site_photo", { p_slug: s, p_photo: photo })).data as
    string | null;

describe("set_site_photo", () => {
  it("stores the photo beside the draft, bumps the version and audits it without the words", async () => {
    const site = await mkSite();
    const before = await row(site.w);
    const id = await addPhoto(owner, site, "cover", { alt: "A secret description" });
    const after = await row(site.w);
    expect(after.photos.cover).toEqual({
      id,
      alt: "A secret description",
      w: 1600,
      h: 1067,
      rights: "own",
    });
    expect(after.version).toBe(before.version + 1);
    expect(after.draft_rev).toBe(before.draft_rev + 1);
    const audits = await withSuperuser(async (db) => {
      const r = await db.query<{ safe_changes: Record<string, unknown> }>(
        "select safe_changes from public.audit_events where wedding_id = $1 and action = 'wedding_site.photo_set'",
        [site.w],
      );
      return r.rows;
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]!.safe_changes).toEqual({ slot: "cover", rights: "own", replaced: false });
  });

  it("is for people who edit the plan, and nobody else", async () => {
    const site = await mkSite();
    const id = randomUUID();
    await putPhoto("draft", site.w, id);
    const viewer = await addMember(site.w, "viewer", "photo-viewer");
    for (const u of [viewer, other]) {
      expect((await setPhoto(u, site, "cover", id)).error?.code).toBe("42501");
    }
    const anon = await anonClient().rpc("set_site_photo", {
      p_wedding: site.w,
      p_expected_version: site.version,
      p_slot: "cover",
      p_photo: id,
      p_alt: "x",
      p_rights: "own",
      p_width: 1,
      p_height: 1,
    });
    expect(anon.error).not.toBeNull();
    expect((await row(site.w)).photos).toEqual({});
  });

  it("refuses what the editor would refuse, and stores nothing", async () => {
    const site = await mkSite();
    const id = randomUUID();
    await putPhoto("draft", site.w, id);
    const bad: Array<[string, Parameters<typeof setPhoto>[4]]> = [
      ["empty alt text", { alt: "   " }],
      ["alt text over 200 characters", { alt: "a".repeat(201) }],
      ["a control character in alt text", { alt: "bell\u0007" }],
      ["inspiration-only rights", { rights: "reference" }],
      ["no rights answer", { rights: "" }],
      ["a zero width", { width: 0 }],
      ["a huge height", { height: 10001 }],
    ];
    for (const [label, over] of bad) {
      const r = await setPhoto(owner, site, "cover", id, over);
      expect(r.error?.code, label).toBe("22023");
    }
    expect((await setPhoto(owner, site, "banner" as Slot, id)).error?.code).toBe("22023");
    expect((await row(site.w)).photos).toEqual({});
  });

  it("refuses a photo whose files are not all stored, or are in another wedding's folder", async () => {
    const site = await mkSite();
    const missing = randomUUID();
    expect((await setPhoto(owner, site, "cover", missing)).error?.code).toBe("22023");
    // Only two of three sizes.
    const partial = randomUUID();
    for (const size of [480, 960]) {
      await adminClient()
        .storage.from(BUCKET)
        .upload(keyOf("draft", site.w, partial, size), WEBP, { contentType: "image/webp" });
    }
    expect((await setPhoto(owner, site, "cover", partial)).error?.code).toBe("22023");
    // Files in the right shape but under someone else's wedding id.
    const stolen = randomUUID();
    const rival = await mkSite(other);
    await putPhoto("draft", rival.w, stolen);
    expect((await setPhoto(owner, site, "cover", stolen)).error?.code).toBe("22023");
    // A published copy is not a draft copy.
    const published = randomUUID();
    await putPhoto("published", site.w, published);
    expect((await setPhoto(owner, site, "cover", published)).error?.code).toBe("22023");
  });

  it("refuses a stale version, a missing site, and one photo in both slots", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover");
    expect((await setPhoto(owner, site, "story", id)).error?.code).toBe("22023");
    const fresh = randomUUID();
    await putPhoto("draft", site.w, fresh);
    expect((await setPhoto(owner, site, "story", fresh, { version: 1 })).error?.code).toBe("55000");
    const noSite = await createWedding(owner);
    await putPhoto("draft", noSite, fresh);
    const r = await owner.client.rpc("set_site_photo", {
      p_wedding: noSite,
      p_expected_version: 0,
      p_slot: "cover",
      p_photo: fresh,
      p_alt: "x",
      p_rights: "own",
      p_width: 1,
      p_height: 1,
    });
    expect(r.error?.code).toBe("55000");
  });

  it("returns the photo it replaced, nothing for an alt-text change, and removes cleanly", async () => {
    const site = await mkSite();
    const first = await addPhoto(owner, site, "cover");
    // Same photo, new words: nothing retired.
    const same = await setPhoto(owner, site, "cover", first, { alt: "New words" });
    expect(same.error).toBeNull();
    expect(same.data).toBeNull();
    site.version = await versionOf(site.w);
    expect((await row(site.w)).photos.cover?.alt).toBe("New words");
    // A different photo: the first comes back so the app can delete its files.
    const second = randomUUID();
    await putPhoto("draft", site.w, second);
    const replaced = await setPhoto(owner, site, "cover", second);
    expect(replaced.data).toBe(first);
    site.version = await versionOf(site.w);
    // Removing returns the id once, then nothing.
    const gone = await owner.client.rpc("remove_site_photo", {
      p_wedding: site.w,
      p_expected_version: site.version,
      p_slot: "cover",
    });
    expect(gone.data).toBe(second);
    site.version = await versionOf(site.w);
    const again = await owner.client.rpc("remove_site_photo", {
      p_wedding: site.w,
      p_expected_version: site.version,
      p_slot: "cover",
    });
    expect(again.error).toBeNull();
    expect(again.data).toBeNull();
    expect((await row(site.w)).photos).toEqual({});
  });

  it("does not let a text save drop or change a photo", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover");
    const saved = await owner.client.rpc("save_site_draft", {
      p_wedding: site.w,
      p_expected_version: site.version,
      p_draft: { ...draft, title: "A new title" },
    });
    expect(saved.error).toBeNull();
    expect((await row(site.w)).photos.cover?.id).toBe(id);
  });
});

describe("who can read the saved photos", () => {
  it("lets editors read them, and not viewers or strangers", async () => {
    const site = await mkSite();
    await addPhoto(owner, site, "cover");
    const viewer = await addMember(site.w, "viewer", "photo-viewer2");
    const own = await owner.client.from("wedding_sites").select("photos").eq("wedding_id", site.w);
    expect(own.data?.[0]?.photos).toMatchObject({ cover: { alt: "Two people laughing" } });
    for (const u of [viewer, other]) {
      const r = await u.client.from("wedding_sites").select("photos").eq("wedding_id", site.w);
      expect(r.data ?? []).toEqual([]);
    }
  });

  it("gives draft photos, cover and story, only to those who edit the plan", async () => {
    const site = await mkSite();
    const cover = await addPhoto(owner, site, "cover");
    const story = await addPhoto(owner, site, "story");
    const viewer = await addMember(site.w, "viewer", "photo-viewer3");
    const prefix = (u: TestUser, photo: string, w = site.w) =>
      u.client
        .rpc("site_draft_photo_prefix", { p_wedding: w, p_photo: photo })
        .then((r) => r.data as string | null);
    expect(await prefix(owner, cover)).toBe(`draft/${site.w}/${cover}/`);
    expect(await prefix(owner, story)).toBe(`draft/${site.w}/${story}/`);
    // Home waits for publishing, so a viewer has no draft photo at all.
    expect(await prefix(viewer, cover)).toBeNull();
    expect(await prefix(viewer, story)).toBeNull();
    expect(await prefix(other, cover)).toBeNull();
    expect(await prefix(other, story)).toBeNull();
    // A photo id from this wedding, asked for under another wedding, finds nothing.
    const rival = await mkSite(other);
    expect(await prefix(other, cover, rival.w)).toBeNull();
    expect(await prefix(owner, cover, rival.w)).toBeNull();
  });

  it("shows Home the cover only once it is published, to members only", async () => {
    const site = await mkSite();
    const cover = await addPhoto(owner, site, "cover", { alt: "Hero words" });
    const viewer = await addMember(site.w, "viewer", "photo-viewer4");
    const hero = (u: TestUser) =>
      u.client.rpc("site_cover_photo", { p_wedding: site.w }).then((r) => r.data);
    // Draft only: nobody gets it, not even the owner.
    expect(await hero(owner)).toBeNull();
    expect(await hero(viewer)).toBeNull();

    await putPhoto("published", site.w, cover);
    const s = slug();
    expect((await publish(owner, site, s)).error).toBeNull();
    const live = { slug: s, id: cover, alt: "Hero words", w: 1600, h: 1067 };
    expect(await hero(owner)).toEqual(live);
    expect(await hero(viewer)).toEqual(live);
    expect(await hero(other)).toBeNull();

    // A newer draft cover does not show until it is published.
    const newer = await addPhoto(owner, site, "cover", { alt: "Newer" });
    expect(await hero(owner)).toEqual(live);
    await putPhoto("published", site.w, newer);
    expect((await publish(owner, site, s)).error).toBeNull();
    expect(await hero(owner)).toMatchObject({ id: newer, alt: "Newer" });

    expect((await unpublish(owner, site)).error).toBeNull();
    expect(await hero(owner)).toBeNull();
  });

  it("answers no one who is signed out", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover");
    const a = anonClient();
    expect(
      (await a.rpc("site_draft_photo_prefix", { p_wedding: site.w, p_photo: id })).error,
    ).not.toBeNull();
    expect((await a.rpc("site_cover_photo", { p_wedding: site.w })).error).not.toBeNull();
    expect((await a.rpc("public_site_photo", { p_slug: "x", p_photo: id })).error).not.toBeNull();
  });
});

describe("publishing a photo", () => {
  it("never serves a draft photo, published or not", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover");
    // Not published: no slug exists, and a guessed slug finds nothing.
    expect(await publicPrefix("anything-here", id)).toBeNull();
    const s = slug();
    // Published copies are missing, so publishing is refused and nothing goes live.
    expect((await publish(owner, site, s)).error?.code).toBe("22023");
    expect((await row(site.w)).published).toBeNull();
    expect(await publicPrefix(s, id)).toBeNull();
  });

  it("goes live with the photo once the published copies exist, carrying only id, alt and size", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover", { alt: "Public words", rights: "permission" });
    const story = await addPhoto(owner, site, "story");
    await putPhoto("published", site.w, id);
    await putPhoto("published", site.w, story);
    const s = slug();
    expect((await publish(owner, site, s)).error).toBeNull();

    const live = (await adminClient().rpc("public_site_view", { p_slug: s })).data as {
      photos?: Record<string, Record<string, unknown>>;
    };
    expect(live.photos?.cover).toEqual({ id, alt: "Public words", w: 1600, h: 1067 });
    expect(Object.keys(live.photos?.story ?? {}).sort()).toEqual(["alt", "h", "id", "w"]);
    // The rights answer and every path stay in the database.
    expect(JSON.stringify(live)).not.toMatch(/rights|permission|draft\/|published\//);
    expect(await publicPrefix(s, id)).toBe(`published/${site.w}/${id}/`);
    expect(await publicPrefix(s, story)).toBe(`published/${site.w}/${story}/`);
    // A photo that is not in the snapshot is not served under this site's address.
    expect(await publicPrefix(s, randomUUID())).toBeNull();
    // Slugs are lower case.
    expect(await publicPrefix(s.toUpperCase(), id)).toBe(`published/${site.w}/${id}/`);
  });

  it("keeps showing the photo that was published until the next publish", async () => {
    const site = await mkSite();
    const first = await addPhoto(owner, site, "cover");
    await putPhoto("published", site.w, first);
    const s = slug();
    expect((await publish(owner, site, s)).error).toBeNull();

    const second = await addPhoto(owner, site, "cover", { alt: "Newer" });
    expect(await publicPrefix(s, first)).toBe(`published/${site.w}/${first}/`);
    expect(await publicPrefix(s, second)).toBeNull();

    await putPhoto("published", site.w, second);
    expect((await publish(owner, site, s)).error).toBeNull();
    expect(await publicPrefix(s, second)).toBe(`published/${site.w}/${second}/`);
    expect(await publicPrefix(s, first)).toBeNull();
  });

  it("stops serving the photo the moment the site is unpublished", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover");
    await putPhoto("published", site.w, id);
    const s = slug();
    expect((await publish(owner, site, s)).error).toBeNull();
    expect(await publicPrefix(s, id)).not.toBeNull();

    expect((await unpublish(owner, site)).error).toBeNull();
    expect(await publicPrefix(s, id)).toBeNull();
    expect((await adminClient().rpc("public_site_view", { p_slug: s })).data).toBeNull();
    // The couple's draft photo is untouched, ready to publish again.
    expect((await row(site.w)).photos.cover?.id).toBe(id);
  });

  it("does not serve one wedding's photo under another wedding's address", async () => {
    const a = await mkSite();
    const b = await mkSite(other);
    const photoA = await addPhoto(owner, a, "cover");
    await putPhoto("published", a.w, photoA);
    const sa = slug();
    expect((await publish(owner, a, sa)).error).toBeNull();
    const sb = slug();
    expect((await publish(other, b, sb)).error).toBeNull();
    expect(await publicPrefix(sb, photoA)).toBeNull();
    expect(await publicPrefix(sa, photoA)).toBe(`published/${a.w}/${photoA}/`);
  });

  it("is refused for a published copy that belongs to another wedding", async () => {
    const site = await mkSite();
    const rival = await mkSite(other);
    const id = await addPhoto(owner, site, "cover");
    await putPhoto("published", rival.w, id);
    expect((await publish(owner, site, slug())).error?.code).toBe("22023");
  });
});

describe("the guest reply pages", () => {
  async function invitationFor(site: Site) {
    const guest = (
      await owner.client.rpc("create_guest", {
        p_wedding: site.w,
        p_guest: { name: "Ada Example" },
      })
    ).data as string;
    const eventId = (
      await owner.client.rpc("create_event", {
        p_wedding: site.w,
        p_event: { name: "Ceremony", kind: "ceremony" },
      })
    ).data as string;
    const raw = randomBytes(32).toString("base64url");
    const made = await owner.client.rpc("create_invitations", {
      p_wedding: site.w,
      p_event_id: eventId,
      p_groups: [{ guestIds: [guest], householdId: null }],
      p_plus_one_quota: 0,
      p_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
      p_token_hashes: [sha(raw)],
      p_idempotency_key: `key-${randomUUID()}`,
    });
    if (made.error) throw new Error(made.error.message);
    return raw;
  }
  const view = async (raw: string) =>
    (await adminClient().rpc("rsvp_view", { p_token_hash: sha(raw), p_client: client() }))
      .data as Record<string, unknown>;

  it("carries the published cover photo only while the site is published, and no rights answer", async () => {
    const site = await mkSite();
    const raw = await invitationFor(site);
    expect((await view(raw)).coverPhoto).toBeNull();

    const id = await addPhoto(owner, site, "cover", { alt: "On the confirmation" });
    // The draft photo is not on the reply page before publishing.
    expect((await view(raw)).coverPhoto).toBeNull();
    await putPhoto("published", site.w, id);
    expect((await publish(owner, site, slug())).error).toBeNull();
    const v = await view(raw);
    expect(v.coverPhoto).toEqual({ id, alt: "On the confirmation", w: 1600, h: 1067 });
    expect(JSON.stringify(v)).not.toMatch(/rights/);

    expect((await unpublish(owner, site)).error).toBeNull();
    expect((await view(raw)).coverPhoto).toBeNull();
  });
});

describe("the private bucket", () => {
  it("is closed to every signed-in and signed-out client", async () => {
    const site = await mkSite();
    const id = await addPhoto(owner, site, "cover");
    await putPhoto("published", site.w, id);
    expect((await publish(owner, site, slug())).error).toBeNull();

    for (const place of ["draft", "published"] as const) {
      const key = keyOf(place, site.w, id, 960);
      // Control: the file is really there, and only the service role can read it.
      const control = await adminClient().storage.from(BUCKET).download(key);
      expect(control.error, `${place} exists for the service role`).toBeNull();
      expect(control.data?.size).toBe(WEBP.length);
      for (const c of [owner.client, other.client, anonClient()]) {
        const read = await c.storage.from(BUCKET).download(key);
        expect(read.data, `${place} download`).toBeNull();
        const signed = await c.storage.from(BUCKET).createSignedUrl(key, 30);
        expect(signed.data, `${place} signed url`).toBeNull();
      }
      const listed = await owner.client.storage.from(BUCKET).list(`${place}/${site.w}`);
      expect(listed.data ?? []).toEqual([]);
    }
    for (const c of [owner.client, other.client, anonClient()]) {
      const write = await c.storage
        .from(BUCKET)
        .upload(keyOf("published", site.w, randomUUID(), 480), WEBP, { contentType: "image/webp" });
      expect(write.error).not.toBeNull();
    }
    const base = process.env.TEST_API_URL ?? "http://127.0.0.1:54321";
    const direct = await fetch(
      `${base}/storage/v1/object/public/${BUCKET}/${keyOf("published", site.w, id, 960)}`,
    );
    expect(direct.status).toBeGreaterThanOrEqual(400);
  });

  it("accepts only WebP", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const up = await adminClient()
      .storage.from(BUCKET)
      .upload(`draft/${randomUUID()}/${randomUUID()}/480.webp`, png, { contentType: "image/png" });
    expect(up.error).not.toBeNull();
  });
});
