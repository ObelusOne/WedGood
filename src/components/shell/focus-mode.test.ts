import { describe, expect, it } from "vitest";
import { escapeLeavesFocus } from "./focus-mode";

describe("escapeLeavesFocus", () => {
  const press = (over: Partial<Parameters<typeof escapeLeavesFocus>[0]> = {}) =>
    escapeLeavesFocus({ key: "Escape", defaultPrevented: false, dialogOpen: false, ...over });

  it("leaves focus mode on a free Escape", () => {
    expect(press()).toBe(true);
  });

  it("leaves Escape to an open tray", () => {
    expect(press({ dialogOpen: true })).toBe(false);
  });

  it("leaves Escape to a card or menu that already used it", () => {
    expect(press({ defaultPrevented: true })).toBe(false);
  });

  it("ignores other keys", () => {
    expect(press({ key: "Enter" })).toBe(false);
    expect(press({ key: "Esc" })).toBe(false);
  });
});
