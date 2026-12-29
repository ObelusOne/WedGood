import { describe, expect, it } from "vitest";
import { guestHref, guestListReturn, guestRowId, listQueryString } from "./list-return";

const id = "6f1c1c2e-8f4c-4a4e-9a51-1f2d3c4b5a69";

describe("guest list return path", () => {
  it("keeps the list's search, event, filters and presentation in a fixed order", () => {
    expect(
      listQueryString({
        layout: "table",
        q: "ada",
        event: "e1",
        reply: "no_meal",
        add: "1",
        priority: "must",
        sort: "meal",
        dir: "desc",
      }),
    ).toBe("q=ada&event=e1&reply=no_meal&priority=must&layout=table&sort=meal&dir=desc");
  });

  it("drops empty, repeated and overlong values", () => {
    expect(
      listQueryString({ q: "  ", tag: ["a", "b"], age: "x".repeat(101), view: "archived" }),
    ).toBe("view=archived");
    expect(listQueryString({})).toBe("");
  });

  it("links to the guest without a query when the list had none", () => {
    expect(guestHref("/app/w", id, "")).toBe(`/app/w/guests/${id}`);
    expect(guestHref("/app/w", id, "q=ada lee&event=e1")).toBe(
      `/app/w/guests/${id}?back=q%3Dada+lee%26event%3De1`,
    );
  });

  it("returns to the same view and the guest's row", () => {
    const back = new URL(`http://x${guestHref("/app/w", id, "q=ada lee&event=e1")}`).searchParams;
    expect(guestListReturn(back.get("back") ?? undefined, id)).toBe(
      `guests?q=ada+lee&event=e1#${guestRowId(id)}`,
    );
    expect(guestListReturn(undefined, id)).toBe(`guests#guest-${id}`);
  });

  it("never carries anything but the list's own parameters", () => {
    expect(guestListReturn("next=https://evil.test&q=a#x", id)).toBe(`guests?q=a%23x#guest-${id}`);
    expect(guestListReturn("//evil.test/path", id)).toBe(`guests#guest-${id}`);
  });
});
