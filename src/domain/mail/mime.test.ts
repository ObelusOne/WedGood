import { describe, expect, it } from "vitest";
import { buildEml, tinyPdf } from "../../../tests/fixtures/mail/build-eml";
import {
  decodeHeader,
  decodeQuotedPrintable,
  leafParts,
  MIME_LIMITS,
  parseMessage,
  parseParams,
  rawHeader,
} from "./mime";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

describe("parseMessage", () => {
  it("reads headers, a text part and a base64 attachment", () => {
    const pdf = tinyPdf("Harbour Hall Example");
    const r = parseMessage(
      buildEml({
        from: "Alex Example <alex@example.test>",
        to: "w0@in.example.test",
        subject: "Fwd: Brochure",
        text: "See attached.",
        attachments: [{ filename: "brochure.pdf", type: "application/pdf", bytes: pdf }],
      }),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(rawHeader(r.message.headers, "subject")).toBe("Fwd: Brochure");
    const leaves = leafParts(r.message.root);
    expect(leaves.map((l) => l.type)).toEqual(["text/plain", "application/pdf"]);
    expect(dec(leaves[0]?.body ?? new Uint8Array())).toBe("See attached.");
    expect(leaves[1]?.filename).toBe("brochure.pdf");
    expect(leaves[1]?.disposition).toBe("attachment");
    expect(leaves[1]?.body).toEqual(pdf);
  });

  it("unfolds headers and keeps a body with no MIME headers as plain text", () => {
    const r = parseMessage(
      enc("From: a@example.test\r\nSubject: A long\r\n  folded subject\r\n\r\nHello\r\n"),
    );
    expect(r.ok && rawHeader(r.message.headers, "subject")).toBe("A long folded subject");
    expect(r.ok && r.message.root.type).toBe("text/plain");
    expect(r.ok && dec(r.message.root.body)).toBe("Hello\r\n");
  });

  it("refuses something that isn't a message", () => {
    expect(parseMessage(enc("just some text with no headers")).ok).toBe(false);
    expect(parseMessage(enc("Subject: no sender\r\n\r\nHi")).ok).toBe(false);
    expect(parseMessage(enc(" starts with a space\r\nFrom: a@b.test\r\n\r\n")).ok).toBe(false);
  });

  it("refuses a multipart without a boundary", () => {
    const r = parseMessage(
      enc("From: a@example.test\r\nContent-Type: multipart/mixed\r\n\r\nbody"),
    );
    expect(r).toEqual({ ok: false, reason: "A multipart section has no boundary." });
  });

  it("refuses nesting deeper than the limit and more parts than the limit", () => {
    let body = "hi";
    for (let i = 0; i <= MIME_LIMITS.maxDepth + 1; i += 1) {
      body = `Content-Type: multipart/mixed; boundary="b${i}"\r\n\r\n--b${i}\r\n${body}\r\n--b${i}--`;
    }
    expect(parseMessage(enc(`From: a@example.test\r\n${body}`))).toEqual({
      ok: false,
      reason: "The message is nested too deeply.",
    });

    const many = Array.from({ length: MIME_LIMITS.maxParts + 1 }, () => "--b\r\n\r\nx").join(
      "\r\n",
    );
    expect(
      parseMessage(
        enc(
          `From: a@example.test\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n${many}\r\n--b--`,
        ),
      ),
    ).toEqual({ ok: false, reason: "The message has too many parts." });
  });

  it("reads a message forwarded as an attachment", () => {
    const inner =
      "From: Harbour Hall <events@harbourhall.example>\r\nSubject: Quote\r\n\r\nOur quote";
    const r = parseMessage(
      enc(
        [
          "From: alex@example.test",
          'Content-Type: multipart/mixed; boundary="x"',
          "",
          "--x",
          "Content-Type: text/plain",
          "",
          "FYI",
          "--x",
          "Content-Type: message/rfc822",
          'Content-Disposition: attachment; filename="Quote.eml"',
          "",
          inner,
          "--x--",
        ].join("\r\n"),
      ),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const forwarded = r.message.root.children[1]?.message;
    expect(forwarded && rawHeader(forwarded.headers, "from")).toBe(
      "Harbour Hall <events@harbourhall.example>",
    );
  });
});

describe("headers and parameters", () => {
  it("decodes encoded words, joining adjacent ones", () => {
    expect(decodeHeader("=?UTF-8?B?Q2Fmw6k=?= =?UTF-8?Q?_menu?=")).toBe("Café menu");
    expect(decodeHeader("=?iso-8859-1?Q?Men=FC?=")).toBe("Menü");
    expect(decodeHeader("Plain")).toBe("Plain");
  });

  it("reads RFC 2231 file names and quoted values", () => {
    expect(parseParams(`attachment; filename*=utf-8''Men%C3%BC%20A.pdf`).params.filename).toBe(
      "Menü A.pdf",
    );
    expect(
      parseParams(`attachment; filename*0="Long "; filename*1="name.pdf"`).params.filename,
    ).toBe("Long name.pdf");
    const ct = parseParams(`Multipart/Mixed; boundary="a;b"; charset=UTF-8`);
    expect(ct.value).toBe("multipart/mixed");
    expect(ct.params).toEqual({ boundary: "a;b", charset: "UTF-8" });
  });

  it("decodes quoted-printable with soft line breaks", () => {
    expect(dec(decodeQuotedPrintable("Caf=C3=A9 =\r\nmenu=3D1"))).toBe("Café menu=1");
  });
});
