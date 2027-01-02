import { describe, expect, it } from "vitest";
import {
  isForwardingLocalPart,
  matchRecord,
  recipientLocalPart,
  skippedSentence,
  skipReasonFor,
  websiteDomain,
} from "./forwarding";

const LOCAL = "w0123456789abcdef0123456789abcdef";

describe("addresses", () => {
  it("takes the local part only at our domain and in the address's shape", () => {
    expect(isForwardingLocalPart(LOCAL)).toBe(true);
    expect(recipientLocalPart(`${LOCAL}@in.example.test`, "in.example.test")).toBe(LOCAL);
    expect(recipientLocalPart(`<${LOCAL.toUpperCase()}@IN.example.test>`, "in.example.test")).toBe(
      LOCAL,
    );
    expect(recipientLocalPart(`${LOCAL}@other.test`, "in.example.test")).toBeNull();
    expect(recipientLocalPart(`${LOCAL}+tag@in.example.test`, "in.example.test")).toBeNull();
    expect(recipientLocalPart("postmaster@in.example.test", "in.example.test")).toBeNull();
    expect(recipientLocalPart("", "in.example.test")).toBeNull();
  });
});

describe("matchRecord", () => {
  const hall = {
    id: "hall",
    emails: ["events@harbourhall.example", null],
    websites: ["https://www.harbourhall.example/weddings"],
  };
  const lens = { id: "lens", emails: ["lensandlight@gmail.com"], websites: ["instagram.com/lens"] };
  const bloom = { id: "bloom", emails: [null], websites: ["bloom.example"] };

  it("matches the exact address first, including a webmail address", () => {
    expect(matchRecord("LensAndLight@gmail.com", [hall, lens, bloom])).toBe("lens");
  });

  it("matches a business domain to one record's email or website, subdomains included", () => {
    expect(matchRecord("sales@harbourhall.example", [hall, lens, bloom])).toBe("hall");
    expect(matchRecord("info@mail.bloom.example", [hall, lens, bloom])).toBe("bloom");
  });

  it("matches nothing from a webmail or shared-site domain, two matches, or no sender", () => {
    expect(matchRecord("someone@gmail.com", [hall, lens, bloom])).toBeNull();
    expect(matchRecord("noreply@instagram.com", [hall, lens, bloom])).toBeNull();
    expect(
      matchRecord("team@theknot.com", [{ id: "x", emails: [], websites: ["theknot.com/x"] }]),
    ).toBeNull();
    expect(
      matchRecord("a@harbourhall.example", [hall, { ...hall, id: "hall-2", emails: [] }]),
    ).toBeNull();
    expect(matchRecord(null, [hall])).toBeNull();
    expect(matchRecord("a@elsewhere.example", [hall, lens, bloom])).toBeNull();
  });

  it("reads website values with or without a scheme, and refuses other schemes", () => {
    expect(websiteDomain("www.Bloom.example/shop")).toBe("bloom.example");
    expect(websiteDomain("http://bloom.example.")).toBe("bloom.example");
    expect(websiteDomain("mailto:a@b.example")).toBeNull();
    expect(websiteDomain("localhost")).toBeNull();
    expect(websiteDomain("")).toBeNull();
  });
});

describe("files not kept", () => {
  it("sorts reader refusals into codes", () => {
    expect(skipReasonFor("The file is empty.")).toBe("empty");
    expect(skipReasonFor("The file is larger than 10 MB.")).toBe("too_large");
    expect(skipReasonFor("Word and Excel files with macros aren't accepted. Save it…")).toBe(
      "type",
    );
    expect(skipReasonFor("The PDF couldn't be read.")).toBe("unreadable");
  });

  it("says why in a sentence, and says the message text was cut", () => {
    expect(skippedSentence({ name: "setup.exe", reason: "type" })).toBe(
      "setup.exe wasn't kept: this kind of file can't be added.",
    );
    expect(skippedSentence({ name: "Message text", reason: "too_large" })).toBe(
      "The message text was long, so only its first 50,000 characters were kept.",
    );
  });
});
