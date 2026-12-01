// LIB-ARCH-01: the native bundle (sg-core.js) is built from native-core and
// the shared packages only. native-core used to import 13 modules straight
// out of apps/web/src/lib through an `@/` alias, so a web-only edit could
// change what ships inside the iOS app. Those modules now live in
// packages/app-model; this test keeps the dependency direction one-way.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(ts|tsx|mjs|js)$/.test(name)) out.push(path);
  }
  return out;
}

function importSpecifiers(file: string): string[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/(?:from|import\(|import)\s*["']([^"']+)["']/g)].map(
    (match) => match[1],
  );
}

function violations(dirs: string[], forbidden: RegExp) {
  return dirs.flatMap((dir) =>
    sources(join(repo, dir)).flatMap((file) =>
      importSpecifiers(file)
        .filter((spec) => forbidden.test(spec))
        .map((spec) => `${relative(repo, file)} → ${spec}`),
    ),
  );
}

describe("package boundaries (LIB-ARCH-01)", () => {
  it("native-core and app-model never reach into apps/web", () => {
    expect(
      violations(
        [
          "packages/native-core/src",
          "packages/native-core/scripts",
          "packages/app-model/src",
        ],
        /^@\/|apps\/web|\.\.\/\.\.\/\.\.\/apps/,
      ),
    ).toEqual([]);
  });

  it("app-model stays framework-free (no React or Next.js)", () => {
    expect(
      violations(["packages/app-model/src"], /^(react|react-dom|next)(\/|$)/),
    ).toEqual([]);
  });
});
