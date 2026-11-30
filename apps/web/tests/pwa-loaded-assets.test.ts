import { describe, expect, it } from "vitest";

import { loadedBuildAssets, prefersReducedData } from "@/lib/pwa/loaded-assets";

describe("loaded build assets", () => {
  it("keeps same-origin /_next/static paths once, without the query", () => {
    expect(
      loadedBuildAssets(
        [
          { name: "https://app.example/_next/static/media/a.woff2" },
          { name: "https://app.example/_next/static/media/a.woff2?dpl=1" },
          { name: "https://app.example/_next/static/chunks/b.js" },
          { name: "https://cdn.example/_next/static/chunks/c.js" },
          { name: "https://app.example/privacy" },
          { name: "not a url" },
        ],
        "https://app.example",
      ),
    ).toEqual(["/_next/static/media/a.woff2", "/_next/static/chunks/b.js"]);
  });
});

describe("save-data preference", () => {
  it("skips the font warm-up when the person asked to save data", () => {
    expect(
      prefersReducedData({
        connection: { saveData: true },
      } as unknown as Navigator),
    ).toBe(true);
    expect(prefersReducedData({} as Navigator)).toBe(false);
  });
});
