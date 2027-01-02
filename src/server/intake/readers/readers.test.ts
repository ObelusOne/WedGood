// INTAKE-2: every synthetic sample in tests/fixtures/intake reads to what it should, or is refused
// with its reason. Regenerate the samples with `pnpm intake:samples`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readIntakeFile, readPastedMessage, textParts } from ".";
import { capParts, columnName, TEXT_LIMITS, type TextPart } from "./types";
import { decodeEntities, walkXml, XmlError, type XmlEvent } from "./xml";
import { serialToIso } from "./xlsx";
import { openZip } from "./zip";

const DIR = join(process.cwd(), "tests", "fixtures", "intake");
const manifest = JSON.parse(readFileSync(join(DIR, "manifest.json"), "utf8")) as {
  file: string;
  declared: string;
}[];
const declared = (file: string) => manifest.find((s) => s.file === file)?.declared ?? "";
const bytesOf = (file: string) => new Uint8Array(readFileSync(join(DIR, file)));
const read = (file: string) => readIntakeFile(bytesOf(file), file, declared(file));

async function parts(file: string): Promise<TextPart[]> {
  const r = await read(file);
  if (!r.ok) throw new Error(`${file} was refused: ${r.reason}`);
  return r.parts;
}
async function refusal(file: string): Promise<string> {
  const r = await read(file);
  if (r.ok) throw new Error(`${file} was read`);
  return r.reason;
}
const summary = (ps: TextPart[]) => ps.map((p) => [p.kind, p.label, p.body, p.image_only ?? false]);

describe("the sample set", () => {
  it("lists every sample file, and every file is listed", () => {
    const files = new Set(manifest.map((s) => s.file));
    // The content samples and recordings (INTAKE-5) live in their own folders.
    const onDisk = readdirSync(DIR, { withFileTypes: true })
      .filter((f) => f.isFile() && f.name !== "manifest.json")
      .map((f) => f.name);
    expect([...files].sort()).toEqual(onDisk.sort());
  });

  it("is covered by a test below", () => {
    const tested = [
      "brochure.pdf",
      "scanned.pdf",
      "mixed.pdf",
      "encrypted.pdf",
      "corrupt.pdf",
      "empty.pdf",
      "script.pdf",
      "package-menu.docx",
      "macro.docx",
      "password.docx",
      "zip-encrypted.docx",
      "not-office.docx",
      "price-list.xlsx",
      "zip-bomb.xlsx",
      "lying-sizes.xlsx",
      "quote.csv",
      "windows-1252.csv",
      "utf16.csv",
      "message.txt",
      "binary.txt",
      "photo.png",
    ];
    expect(manifest.map((s) => s.file).sort()).toEqual(tested.sort());
  });
});

describe("PDF", () => {
  it("reads each page's text layer", async () => {
    const r = await read("brochure.pdf");
    expect(r.ok && [r.mime, r.reader, r.readerVersion]).toEqual(["application/pdf", "pdf", "1"]);
    expect(summary(await parts("brochure.pdf"))).toEqual([
      [
        "page",
        "Page 1",
        "Willow Barn\nSaturday rate $9,500 for up to 10 hours.\nService charge 22% on food and drink.",
        false,
      ],
      [
        "page",
        "Page 2",
        "Seated capacity 150, standing 200.\nDeposit of $2,000 holds your date.",
        false,
      ],
    ]);
  });

  it("marks a page with no text as image-only, alone or beside a text page", async () => {
    expect(summary(await parts("scanned.pdf"))).toEqual([["page", "Page 1", "", true]]);
    expect(summary(await parts("mixed.pdf"))).toEqual([
      ["page", "Page 1", "Fernwood Estate menu\nDinner from $110 per guest.", false],
      ["page", "Page 2", "", true],
    ]);
  });

  it("refuses a password, damage, an empty file and scripts, each with its reason", async () => {
    expect(await refusal("encrypted.pdf")).toMatch(/protected by a password/);
    expect(await refusal("corrupt.pdf")).toMatch(/couldn't be opened/);
    expect(await refusal("empty.pdf")).toBe("The file is empty.");
    expect(await refusal("script.pdf")).toMatch(/scripts or embedded files/);
  });
});

describe("Word", () => {
  it("reads paragraphs and tables in order as numbered parts, with cell references", async () => {
    const ps = await parts("package-menu.docx");
    expect(ps.map((p) => [p.kind, p.label])).toEqual([
      ["paragraph", "Part 1"],
      ["paragraph", "Part 2"],
      ["table", "Part 3 · table"],
      ["paragraph", "Part 4"],
      ["paragraph", "Part 5"],
      ["paragraph", "Part 6"],
    ]);
    expect(ps[1]?.body).toBe("Valid for\t2027 Saturdays"); // a run's tab, not the tab stop
    expect(ps[2]?.cells?.[1]).toEqual([
      { r: "A2", v: "Garden" },
      { r: "B2", v: "$95" },
      { r: "C2", v: "Three courses, house wine" },
    ]);
    expect(ps[2]?.body).toBe(
      "Package\tPrice per guest\tIncludes\nGarden\t$95\tThree courses, house wine\nGrand\t$140\tFour courses, open bar",
    );
    expect(ps[5]?.body).toBe("Contact\nevents@juniper-hall.example");
  });

  it("leaves out hidden text and tracked deletions", async () => {
    const ps = await parts("package-menu.docx");
    expect(ps[3]?.body).toBe("Minimum 80 guests. Service charge 20%.");
    expect(ps[4]?.body).toBe("Deposit: 30% to hold the date.");
    const all = ps.map((p) => p.body).join("\n");
    expect(all).not.toMatch(/IGNORE|BOOKED|50%/);
  });

  it("refuses macros, passwords and zips that aren't Word or Excel", async () => {
    expect(await refusal("macro.docx")).toMatch(/with macros aren't accepted/);
    expect(await refusal("password.docx")).toMatch(/password-protected Office file/);
    expect(await refusal("zip-encrypted.docx")).toMatch(/protected by a password/);
    expect(await refusal("not-office.docx")).toMatch(/Only Word \(\.docx\) and Excel/);
  });
});

describe("Excel", () => {
  it("reads each sheet with cell references, saved formula values and displayed dates and percents", async () => {
    const ps = await parts("price-list.xlsx");
    expect(ps.map((p) => [p.kind, p.label])).toEqual([
      ["sheet", "Sheet: Pricing"],
      ["sheet", "Sheet: Notes (hidden)"],
    ]);
    expect(ps[0]?.body).toBe(
      [
        "Package\tPrice\tService charge\tHold date",
        "Garden\t9500\t22%\t2027-06-12",
        "Grand\t14000\t20%\t2027-06-19",
        "Total\t23500\tAsk us\tTRUE",
      ].join("\n"),
    );
    // The formula with no saved value (C5 =NOW()) is left out, never evaluated.
    expect(ps[0]?.cells?.[3]).toEqual([
      { r: "A5", v: "Total" },
      { r: "B5", v: "23500" },
      { r: "D5", v: "Ask us" },
      { r: "E5", v: "TRUE" },
    ]);
    expect(ps[1]?.body).toBe("Note\tInternal only");
  });

  it("refuses a zip bomb before inflating it, and a sheet that lies about its size", async () => {
    expect(await refusal("zip-bomb.xlsx")).toMatch(/expands to more than we can read safely/);
    expect(await refusal("lying-sizes.xlsx")).toMatch(/couldn't be read/);
  });

  it("converts serial dates in both date systems", () => {
    expect(serialToIso(46550, false, false)).toBe("2027-06-12");
    expect(serialToIso(61, false, false)).toBe("1900-03-01");
    expect(serialToIso(46550.75, false, true)).toBe("2027-06-12 18:00");
    expect(serialToIso(0, true, false)).toBe("1904-01-01");
    expect(serialToIso(-1, false, false)).toBeNull();
    expect(serialToIso(30, false, false)).toBeNull(); // before Excel's phantom 29 Feb 1900
  });
});

describe("CSV and text", () => {
  it("reads a CSV as a sheet; a formula-looking cell stays text", async () => {
    const ps = await parts("quote.csv");
    expect(ps.map((p) => [p.kind, p.label])).toEqual([["sheet", "Sheet"]]);
    expect(ps[0]?.cells).toEqual([
      [
        { r: "A1", v: "Item" },
        { r: "B1", v: "Amount" },
        { r: "D1", v: "Note" },
      ],
      [
        { r: "A2", v: "Venue hire" },
        { r: "B2", v: "9500" },
        { r: "D2", v: "Saturday, 10 hours" },
      ],
      [
        { r: "A3", v: "Service charge" },
        { r: "B3", v: "22%" },
      ],
      [
        { r: "A4", v: "Total" },
        { r: "B4", v: "=SUM(B2:B3)" },
        { r: "D4", v: "Formula kept as text" },
      ],
    ]);
  });

  it("decodes Windows-1252 and UTF-16 files", async () => {
    expect((await parts("windows-1252.csv"))[0]?.body).toBe("Café\tPrice\nBrunch\t€45");
    expect((await parts("utf16.csv"))[0]?.body).toBe("Florist\tPrice\nPeony Studio\t1800");
  });

  it("reads a text file and refuses binary bytes named .txt", async () => {
    const ps = await parts("message.txt");
    expect(ps).toHaveLength(1);
    expect(ps[0]?.body).toContain("Our Saturday rate is $9,500 plus a 22% service charge.");
    expect(await refusal("binary.txt")).toMatch(/doesn't look like a text file/);
  });

  it("splits long text at blank lines, within the part limit", () => {
    const para = `${"word ".repeat(9000).trim()}\n\n`;
    const out = textParts(para.repeat(3));
    expect(out.length).toBeGreaterThan(1);
    expect(out.every((p) => p.body.length <= TEXT_LIMITS.maxPartChars)).toBe(true);
    expect(out.map((p) => p.label)).toEqual(out.map((_, i) => `Part ${i + 1}`));
  });
});

describe("photos and pasted messages", () => {
  it("keeps a photo as one image-only part for the model to read later", async () => {
    expect(summary(await parts("photo.png"))).toEqual([["image", "Image", "", true]]);
  });

  it("keeps From and Subject apart from the message", () => {
    const r = readPastedMessage({
      text: "Hi Sam,\n\nRate is $9,500.",
      sender: "Rosa",
      subject: "Your date",
    });
    expect(r.reader).toBe("message");
    expect(summary(r.parts)).toEqual([
      ["field", "From", "Rosa", false],
      ["field", "Subject", "Your date", false],
      ["message", "Message", "Hi Sam,\n\nRate is $9,500.", false],
    ]);
    expect(
      summary(readPastedMessage({ text: "Only text", sender: null, subject: null }).parts),
    ).toEqual([["message", "Message", "Only text", false]]);
  });
});

describe("type decisions", () => {
  it("refuses other file types, naming what is accepted", async () => {
    const r = await readIntakeFile(
      new TextEncoder().encode("<html>hi</html>"),
      "page.html",
      "text/html",
    );
    expect(!r.ok && r.reason).toMatch(/Only PDF, Word \(\.docx\), Excel \(\.xlsx\), CSV, text/);
  });

  it("refuses a PDF whose declared type disagrees, as ADR-020 does", async () => {
    const r = await readIntakeFile(bytesOf("brochure.pdf"), "brochure.pdf", "image/png");
    expect(!r.ok && r.reason).toMatch(/don't match its type/);
  });
});

describe("zip limits", () => {
  it("refuses bytes with no end-of-directory record", () => {
    const r = openZip(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]));
    expect(!r.ok && r.reason).toMatch(/couldn't be opened/);
  });

  it("returns nothing for an entry that fails its CRC", () => {
    const bytes = bytesOf("price-list.xlsx");
    const opened = openZip(bytes);
    if (!opened.ok) throw new Error("price-list.xlsx should open");
    const entry = opened.zip.entries.get("xl/workbook.xml");
    if (!entry) throw new Error("no workbook");
    const copy = bytes.slice();
    const tampered = openZip(copy);
    if (!tampered.ok) throw new Error("should open");
    // Flip a byte inside the stored data of the workbook entry.
    const view = new DataView(copy.buffer);
    const start =
      entry.localOffset +
      30 +
      view.getUint16(entry.localOffset + 26, true) +
      view.getUint16(entry.localOffset + 28, true);
    copy[start + 2] = (copy[start + 2] ?? 0) ^ 0xff;
    expect(tampered.zip.read("xl/workbook.xml")).toBeNull();
    expect(opened.zip.read("xl/workbook.xml")).not.toBeNull();
  });
});

describe("XML", () => {
  const events = (xml: string) => {
    const out: XmlEvent[] = [];
    walkXml(xml, (e) => out.push(e));
    return out;
  };

  it("refuses document type declarations, so no entity can be defined or fetched", () => {
    expect(() => events('<!DOCTYPE x [<!ENTITY a "aaaa">]><x>&a;</x>')).toThrow(XmlError);
    expect(() => events('<x><!ENTITY b SYSTEM "file:///etc/passwd"></x>')).toThrow(XmlError);
  });

  it("decodes the predefined entities and character references, and nothing else", () => {
    expect(
      decodeEntities("&lt;b&gt; &amp; &quot;x&quot; &apos;y&apos; &#36;9&#x2c;500 &nbsp; &#0;"),
    ).toBe("<b> & \"x\" 'y' $9,500 &nbsp; &#0;");
  });

  it("emits a close for self-closing tags and keeps CDATA as text", () => {
    expect(events('<a x="1 &amp; 2"><b/><![CDATA[<raw>]]></a>')).toEqual([
      { type: "open", name: "a", attrs: { x: "1 & 2" }, selfClosing: false },
      { type: "open", name: "b", attrs: {}, selfClosing: true },
      { type: "close", name: "b" },
      { type: "text", text: "<raw>" },
      { type: "close", name: "a" },
    ]);
  });
});

describe("caps", () => {
  it("names columns past Z", () => {
    expect([0, 25, 26, 51, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "ZZ", "AAA"]);
  });

  it("stops at the document-wide character limit and marks the part where it stopped", () => {
    const big = (n: number): TextPart => ({
      kind: "page",
      label: `Page ${n}`,
      body: "x".repeat(TEXT_LIMITS.maxPartChars),
    });
    const out = capParts(Array.from({ length: 12 }, (_, i) => big(i + 1)));
    const total = out.reduce((n, p) => n + p.body.length, 0);
    expect(total).toBe(TEXT_LIMITS.maxTotalChars);
    expect(out[out.length - 1]?.truncated).toBe(true);
    expect(out.slice(0, -1).every((p) => !p.truncated)).toBe(true);
  });
});
