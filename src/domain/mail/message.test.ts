import { describe, expect, it } from "vitest";
import { buildEml, gmailForward, tinyPdf } from "../../../tests/fixtures/mail/build-eml";
import {
  cleanSubject,
  formatAddress,
  htmlToText,
  mailContent,
  originalSender,
  parseAddressList,
} from "./message";
import { parseMessage } from "./mime";

const enc = (s: string) => new TextEncoder().encode(s);
function content(bytes: Uint8Array) {
  const r = parseMessage(bytes);
  if (!r.ok) throw new Error(r.reason);
  return mailContent(r.message);
}

describe("addresses", () => {
  it("reads names, quotes, comments and several entries", () => {
    expect(parseAddressList('"Example, Alex" <alex@example.test>, b@example.test (Sam)')).toEqual([
      { name: "Example, Alex", address: "alex@example.test" },
      { name: null, address: "b@example.test" },
    ]);
    expect(parseAddressList("=?UTF-8?Q?Ren=C3=A9e?= <renee@example.test>")).toEqual([
      { name: "Renée", address: "renee@example.test" },
    ]);
    expect(parseAddressList("Friends: a@example.test, b@example.test;")).toHaveLength(2);
  });

  it("refuses anything it can't read, rather than guessing", () => {
    expect(parseAddressList("not an address")).toBeNull();
    expect(parseAddressList("Alex <alex@example.test")).toBeNull();
    expect(parseAddressList('"unclosed <a@example.test>')).toBeNull();
    expect(parseAddressList("a@b")).toBeNull();
  });

  it("formats one line without markup", () => {
    expect(formatAddress({ name: 'Harbour <Hall>"', address: "e@h.example" })).toBe(
      "Harbour Hall <e@h.example>",
    );
  });
});

describe("cleanSubject", () => {
  it("drops forwarding prefixes and control characters", () => {
    expect(cleanSubject("Fwd: FW: Re-quote\tfor June")).toBe("Re-quote for June");
    expect(cleanSubject("=?UTF-8?Q?Fwd:_Men=C3=BC?=")).toBe("Menü");
    expect(cleanSubject("Fwd: ")).toBeNull();
    expect(cleanSubject(null)).toBeNull();
  });
});

describe("htmlToText", () => {
  it("keeps text and line breaks, drops scripts, styles and comments", () => {
    expect(
      htmlToText(
        "<html><head><style>p{}</style></head><body><p>Dinner &amp; dancing</p><script>alert(1)</script><!-- hidden --><table><tr><td>Per guest</td><td>$95</td></tr></table>Line<br>two&nbsp;&#36;5</body></html>",
      ),
    ).toBe("Dinner & dancing\n\nPer guest\t$95\n\nLine\ntwo $5");
  });
});

describe("mailContent", () => {
  it("prefers the plain text and lists attachments", () => {
    const c = content(
      buildEml({
        from: "alex@example.test",
        to: "w@in.example.test",
        subject: "Brochure",
        text: "Plain version",
        html: "<p>HTML version</p>",
        attachments: [{ filename: "a.pdf", type: "application/pdf", bytes: tinyPdf("A") }],
      }),
    );
    expect(c.text).toBe("Plain version");
    expect(c.attachments.map((a) => a.filename)).toEqual(["a.pdf"]);
  });

  it("uses the HTML as text when there is no plain version", () => {
    expect(
      content(
        buildEml({
          from: "a@example.test",
          to: "w@x.test",
          subject: "s",
          html: "<p>Only <b>HTML</b></p>",
        }),
      ).text,
    ).toBe("Only HTML");
  });

  it("skips a logo embedded in the HTML but keeps a photo attached inline", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const raw = [
      "From: a@example.test",
      'Content-Type: multipart/mixed; boundary="m"',
      "",
      "--m",
      'Content-Type: multipart/related; boundary="r"',
      "",
      "--r",
      "Content-Type: text/html",
      "",
      '<p>Hi <img src="cid:logo"></p>',
      "--r",
      "Content-Type: image/png",
      "Content-ID: <logo>",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(png).toString("base64"),
      "--r--",
      "--m",
      'Content-Type: image/png; name="IMG_0001.png"',
      'Content-Disposition: inline; filename="IMG_0001.png"',
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(png).toString("base64"),
      "--m--",
    ].join("\r\n");
    const c = content(enc(raw));
    expect(c.text).toBe("Hi");
    expect(c.attachments.map((a) => a.filename)).toEqual(["IMG_0001.png"]);
  });

  it("brings in a message forwarded as an attachment, with its header", () => {
    const raw = [
      "From: alex@example.test",
      'Content-Type: multipart/mixed; boundary="x"',
      "",
      "--x",
      "Content-Type: message/rfc822",
      "",
      "From: Harbour Hall <events@harbourhall.example>",
      "Subject: Your quote",
      "",
      "Dinner is $95 per guest.",
      "--x--",
    ].join("\r\n");
    const c = content(enc(raw));
    expect(c.text).toContain("From: Harbour Hall <events@harbourhall.example>");
    expect(c.text).toContain("Dinner is $95 per guest.");
    expect(originalSender(c)).toEqual({
      name: "Harbour Hall",
      address: "events@harbourhall.example",
    });
  });
});

describe("originalSender", () => {
  const withText = (text: string) =>
    content(buildEml({ from: "alex@example.test", to: "w@x.test", subject: "s", text }));

  it("finds the sender after Gmail's and Apple Mail's forwarding lines", () => {
    expect(
      originalSender(
        withText(
          gmailForward({
            from: "Harbour Hall Example <events@harbourhall.example>",
            subject: "Brochure",
            body: "Hello",
          }),
        ),
      ),
    ).toEqual({ name: "Harbour Hall Example", address: "events@harbourhall.example" });
    expect(
      originalSender(
        withText(
          "Begin forwarded message:\n\nFrom: Lens & Light <hello@lens.example>\nSubject: Packages",
        ),
      ),
    ).toEqual({ name: "Lens & Light", address: "hello@lens.example" });
  });

  it("reads Outlook's mailto form", () => {
    expect(
      originalSender(
        withText(
          "________________________________\nFrom: Bloom Florals [mailto:info@bloom.example]\nSent: Monday",
        ),
      ),
    ).toEqual({ name: "Bloom Florals", address: "info@bloom.example" });
  });

  it("has no sender without a forwarding line, or when the line can't be read", () => {
    expect(originalSender(withText("From: someone@example.test\nJust a note"))).toBeNull();
    expect(
      originalSender(withText("---------- Forwarded message ---------\nFrom: nobody")),
    ).toBeNull();
  });
});
