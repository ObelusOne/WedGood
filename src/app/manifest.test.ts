import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "./manifest";

describe("the installable app's manifest (INTAKE-9)", () => {
  const m = manifest();

  it("is a share target that posts files and text to /share", () => {
    expect(m.share_target).toMatchObject({
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url" },
    });
    const files = m.share_target?.params.files;
    const accept = (Array.isArray(files) ? files[0] : files)?.accept;
    expect(accept).toEqual(expect.arrayContaining(["application/pdf", "image/jpeg", ".docx"]));
  });

  it("can be installed: a name, a start page, standalone, and icons that exist", () => {
    expect(m.name).toBeTruthy();
    expect(m.start_url).toBe("/app");
    expect(m.display).toBe("standalone");
    const sizes = (m.icons ?? []).map((i) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect((m.icons ?? []).some((i) => i.purpose === "maskable")).toBe(true);
    for (const icon of m.icons ?? []) {
      expect(existsSync(path.join(process.cwd(), "public", icon.src))).toBe(true);
    }
  });
});
