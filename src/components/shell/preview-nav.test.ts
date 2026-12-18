import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { navGroups, workspaceSections } = await import("./nav-groups");
const { workspaceNavigation } = await import("@/server/workspace/navigation");
const { parseGrants } = await import("@/domain/permissions");

// An owner sees every page the live menu can list (flags aside).
const owner = {
  user: { id: "u", email: null },
  wedding: { id: "w", name: "W", date: null, timezone: "UTC", shareGuestTotals: false },
  membership: { id: "m", role: "owner", grants: parseGrants({}), version: 1 },
} as unknown as Parameters<typeof workspaceNavigation>[0];

describe("sample workspace navigation (RD-03B)", () => {
  it("uses the live sections, names and order", () => {
    expect(navGroups.map(({ key, label }) => [key, label])).toEqual(
      workspaceSections.map(({ key, label }) => [key, label]),
    );
  });

  it("names only tools a live wedding lists in the same section", () => {
    const live = workspaceNavigation(owner);
    for (const group of navGroups) {
      const labels = (live[group.key] ?? []).map((item) => item.label);
      for (const tool of group.tools) expect(labels, group.key).toContain(tool.name);
    }
  });
});
