import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * Build-time inputs of the service worker (see src/pwa/service-worker.js).
 *
 * Runs only while `next build` prerenders /sw.js: the client bundle is already
 * on disk under `.next/static` by then. Any missing input throws, so a build
 * can never ship a worker that does not know its own files.
 */
export type ServiceWorkerBuild = { version: string; assets: string[] };

/**
 * Client chunks live in `static/chunks/`, or in `static/immutable/chunks/`
 * when the deployment adapter turns on `supportsImmutableAssets` (Vercel does
 * for Turbopack builds). Both are served under the same path below /_next/.
 */
const CLIENT_CHUNK = /^\/_next\/static\/(?:immutable\/)?chunks\//;

export function isClientChunk(asset: string): boolean {
  return CLIENT_CHUNK.test(asset);
}

export function listBuildAssets(staticDir: string): string[] {
  if (!existsSync(staticDir)) {
    throw new Error(`service worker: ${staticDir} does not exist`);
  }
  const assets: string[] = [];
  const walk = (directory: string) => {
    for (const name of readdirSync(directory)) {
      const path = join(directory, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (!name.endsWith(".map")) {
        assets.push(
          `/_next/static/${relative(staticDir, path).split(sep).join("/")}`,
        );
      }
    }
  };
  walk(staticDir);
  assets.sort();
  if (!assets.some(isClientChunk)) {
    throw new Error(
      `service worker: the build has no client chunks under ${staticDir}`,
    );
  }
  return assets;
}

/**
 * The version changes whenever the build does: every hashed file name, plus
 * the build id, which also covers HTML-only changes (server-rendered text).
 */
export function buildVersion(assets: readonly string[], buildId: string) {
  return createHash("sha256")
    .update(buildId)
    .update("\n")
    .update(assets.join("\n"))
    .digest("hex")
    .slice(0, 16);
}

export function readServiceWorkerBuild(
  distDir = join(process.cwd(), ".next"),
): ServiceWorkerBuild {
  const staticDir = join(distDir, "static");
  const assets = listBuildAssets(staticDir);
  // The build id is the one directory under static/ that is not chunks/media.
  const buildIds = readdirSync(staticDir).filter(
    (name) =>
      !["chunks", "media", "css", "immutable"].includes(name) &&
      statSync(join(staticDir, name)).isDirectory(),
  );
  const buildIdFile = join(distDir, "BUILD_ID");
  const buildId = existsSync(buildIdFile)
    ? readFileSync(buildIdFile, "utf8").trim()
    : buildIds.sort().join(",");
  if (!buildId) throw new Error("service worker: no build id");
  return { version: buildVersion(assets, buildId), assets };
}

export function renderServiceWorker(
  template: string,
  build: ServiceWorkerBuild,
): string {
  if (!/^[0-9a-z-]+$/.test(build.version)) {
    throw new Error(`service worker: unsafe version ${build.version}`);
  }
  return [
    `const VERSION = "${build.version}";`,
    `const BUILD_ASSETS = ${JSON.stringify(build.assets)};`,
    template,
  ].join("\n");
}

export function readServiceWorkerTemplate(root = process.cwd()) {
  return readFileSync(join(root, "src", "pwa", "service-worker.js"), "utf8");
}
