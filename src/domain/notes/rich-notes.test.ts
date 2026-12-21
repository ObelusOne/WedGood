import { describe, expect, it } from "vitest";
import { escapeNoteText, plainNote, readNote, RICH_NOTE_PREFIX } from "./rich-notes";

describe("rich discovery notes", () => {
  it("keeps existing notes and pasted markup as literal text", () => {
    const literal = "<b>Existing notes & <script></script></b>";
    expect(readNote(literal)).toEqual([literal]);
    const stored = RICH_NOTE_PREFIX + "<b>" + escapeNoteText(literal) + "</b>";
    expect(readNote(stored)).toEqual([{ tag: "b", children: [literal] }]);
    expect(plainNote(stored)).toBe(literal);
  });

  it("restores marks and lists and searches through inline formatting", () => {
    const stored = RICH_NOTE_PREFIX + "Venue <b>with</b> access<ul><li><i>Garden</i></li></ul>";
    expect(plainNote(stored)).toContain("Venue with access");
    expect(readNote(stored).at(-1)).toEqual({
      tag: "ul",
      children: [{ tag: "li", children: [{ tag: "i", children: ["Garden"] }] }],
    });
  });

  it("falls back to literal text for malformed markup", () => {
    for (const suffix of ["<ul>missing item</ul>", "</b>", "<div><b>unclosed", "<li>orphan</li>"]) {
      const stored = RICH_NOTE_PREFIX + suffix;
      expect(readNote(stored)).toEqual([stored]);
    }
  });
});

describe("plainNote line breaks", () => {
  it("turns a break into one new line and a block into its own line", () => {
    expect(plainNote(RICH_NOTE_PREFIX + "<b>No nuts</b><br>Vegetarian")).toBe(
      "No nuts\nVegetarian",
    );
    expect(plainNote(RICH_NOTE_PREFIX + "<div>First</div><div>Second</div>")).toBe("First\nSecond");
    expect(plainNote(RICH_NOTE_PREFIX + "Intro<ul><li>One</li><li><i>Two</i></li></ul>Done")).toBe(
      "Intro\nOne\nTwo\nDone",
    );
  });

  it("keeps a blank line the editor showed, and leaves plain text alone", () => {
    expect(plainNote(RICH_NOTE_PREFIX + "<div>a</div><div><br></div><div>b</div>")).toBe("a\n\nb");
    expect(plainNote("Two\nlines, <b>literal</b>")).toBe("Two\nlines, <b>literal</b>");
    expect(plainNote("")).toBe("");
  });
});
