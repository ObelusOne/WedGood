import { describe, expect, it } from "vitest";
import { aligned, parseAuthResults, senderAuthenticated } from "./sender-auth";

const check = (raw: string, domain = "example.test") =>
  senderAuthenticated(parseAuthResults(raw), domain);

describe("parseAuthResults", () => {
  it("reads methods, results and properties, skipping an authserv-id and comments", () => {
    expect(
      parseAuthResults(
        "mx.example.net; spf=pass (sender ok) smtp.mailfrom=example.test; dkim=pass header.d=Example.Test; dmarc=pass header.from=example.test",
      ),
    ).toEqual([
      { method: "spf", result: "pass", props: { "smtp.mailfrom": "example.test" } },
      { method: "dkim", result: "pass", props: { "header.d": "example.test" } },
      { method: "dmarc", result: "pass", props: { "header.from": "example.test" } },
    ]);
  });
});

describe("senderAuthenticated", () => {
  it("accepts DMARC passing for the From domain", () => {
    expect(check("dmarc=pass header.from=example.test")).toEqual({ ok: true, by: "dmarc" });
    expect(check("dmarc=pass")).toEqual({ ok: true, by: "dmarc" });
  });

  it("accepts an aligned DKIM pass when DMARC didn't fail", () => {
    expect(check("dkim=pass header.d=example.test; dmarc=none")).toEqual({ ok: true, by: "dkim" });
    expect(check("dkim=pass header.d=example.test", "mail.example.test")).toEqual({
      ok: true,
      by: "dkim",
    });
  });

  it("refuses a DMARC failure whatever else passed", () => {
    expect(check("dkim=pass header.d=example.test; dmarc=fail header.from=example.test")).toEqual({
      ok: false,
    });
    expect(check("dmarc=temperror; dkim=pass header.d=example.test")).toEqual({ ok: false });
  });

  it("refuses DMARC passing for another domain, a DKIM pass for another domain, and SPF alone", () => {
    expect(check("dmarc=pass header.from=other.test")).toEqual({ ok: false });
    expect(check("dkim=pass header.d=attacker.test")).toEqual({ ok: false });
    expect(check("dkim=pass header.d=notexample.test")).toEqual({ ok: false });
    expect(check("spf=pass smtp.mailfrom=example.test")).toEqual({ ok: false });
    expect(check("")).toEqual({ ok: false });
    expect(check("dkim=fail header.d=example.test")).toEqual({ ok: false });
  });
});

describe("aligned", () => {
  it("matches the same domain or one inside the other, never a bare label", () => {
    expect(aligned("example.test", "EXAMPLE.test.")).toBe(true);
    expect(aligned("mail.example.test", "example.test")).toBe(true);
    expect(aligned("badexample.test", "example.test")).toBe(false);
    expect(aligned("test", "example.test")).toBe(false);
  });
});
