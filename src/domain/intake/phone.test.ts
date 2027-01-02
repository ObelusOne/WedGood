import { describe, expect, it } from "vitest";
import {
  isAndroid,
  isApplePhone,
  isShareProblem,
  movePage,
  parsePageOrder,
  photoPagesTitle,
  sharedMessage,
  sharedUrl,
  shareOriginAllowed,
} from "./phone";

const APP = "https://wedding.example.test";

describe("shareOriginAllowed", () => {
  it("accepts the share sheet and this app's own pages", () => {
    expect(shareOriginAllowed({ secFetchSite: "none", origin: null }, APP)).toBe(true);
    expect(shareOriginAllowed({ secFetchSite: "none", origin: "null" }, APP)).toBe(true);
    expect(shareOriginAllowed({ secFetchSite: "same-origin", origin: APP }, APP)).toBe(true);
    expect(shareOriginAllowed({ secFetchSite: " None ", origin: null }, APP)).toBe(true);
  });

  it("refuses a form on another site or a neighbouring subdomain, whatever Origin says", () => {
    expect(shareOriginAllowed({ secFetchSite: "cross-site", origin: APP }, APP)).toBe(false);
    expect(shareOriginAllowed({ secFetchSite: "same-site", origin: null }, APP)).toBe(false);
    expect(shareOriginAllowed({ secFetchSite: "something-new", origin: APP }, APP)).toBe(false);
  });

  it("without Sec-Fetch-Site, needs this app's exact Origin", () => {
    expect(shareOriginAllowed({ secFetchSite: null, origin: APP }, APP)).toBe(true);
    expect(shareOriginAllowed({ secFetchSite: null, origin: null }, APP)).toBe(false);
    expect(shareOriginAllowed({ secFetchSite: null, origin: "null" }, APP)).toBe(false);
    expect(shareOriginAllowed({ secFetchSite: "", origin: `${APP}.evil.test` }, APP)).toBe(false);
  });
});

describe("shared text and links", () => {
  it("keeps only web links", () => {
    expect(sharedUrl("https://willow.example.test/menu")).toBe("https://willow.example.test/menu");
    expect(sharedUrl(" http://a.example.test ")).toBe("http://a.example.test/");
    expect(sharedUrl("javascript:alert(1)")).toBeNull();
    expect(sharedUrl("intent://scan/#Intent;end")).toBeNull();
    expect(sharedUrl("https://user:pw@a.example.test")).toBeNull();
    expect(sharedUrl("not a link")).toBeNull();
    expect(sharedUrl(`https://a.example.test/${"x".repeat(2000)}`)).toBeNull();
  });

  it("makes a message with the title as Subject, adding the link once", () => {
    expect(
      sharedMessage({
        title: "Willow Barn menu",
        text: "Our packages",
        url: "https://w.example.test/",
      }),
    ).toEqual({ text: "Our packages\n\nhttps://w.example.test/", subject: "Willow Barn menu" });
    expect(
      sharedMessage({
        title: "",
        text: "See https://w.example.test/",
        url: "https://w.example.test/",
      }),
    ).toEqual({ text: "See https://w.example.test/", subject: null });
    expect(sharedMessage({ title: "Only a title", text: " ", url: "" })).toBeNull();
    expect(sharedMessage({ title: "x".repeat(400), text: "a", url: "" })?.subject).toHaveLength(
      200,
    );
  });
});

describe("page order", () => {
  it("accepts each photo exactly once", () => {
    expect(parsePageOrder("2,0,1", 3)).toEqual([2, 0, 1]);
    expect(parsePageOrder("", 0)).toEqual([]);
    expect(parsePageOrder("0", 1)).toEqual([0]);
  });

  it("refuses repeats, gaps, extras and anything that isn't an index", () => {
    expect(parsePageOrder("0,0,1", 3)).toBeNull();
    expect(parsePageOrder("0,1", 3)).toBeNull();
    expect(parsePageOrder("0,1,3", 3)).toBeNull();
    expect(parsePageOrder("0,1,-2", 3)).toBeNull();
    expect(parsePageOrder("0,1,x", 3)).toBeNull();
    expect(parsePageOrder("1", 0)).toBeNull();
  });

  it("moves a page up or down and ignores a move past either end", () => {
    expect(movePage(["a", "b", "c"], 2, -1)).toEqual(["a", "c", "b"]);
    expect(movePage(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(movePage(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(movePage(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
  });

  it("names a combined document by its pages", () => {
    expect(photoPagesTitle(3)).toBe("Photos, 3 pages");
    expect(photoPagesTitle(1)).toBe("Photo");
  });
});

describe("which phone", () => {
  it("tells iPhone and iPad (which says it is a Mac) from Android and computers", () => {
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15";
    const ipad =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
    const android =
      "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile";
    expect(isApplePhone(iphone, 5)).toBe(true);
    expect(isApplePhone(ipad, 5)).toBe(true);
    expect(isApplePhone(ipad, 0)).toBe(false);
    expect(isApplePhone(android, 5)).toBe(false);
    expect(isAndroid(android)).toBe(true);
    expect(isAndroid(iphone)).toBe(false);
  });

  it("knows its problem codes", () => {
    expect(isShareProblem("too-large")).toBe(true);
    expect(isShareProblem("other")).toBe(false);
  });
});
