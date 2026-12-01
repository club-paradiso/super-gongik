// SUPER GONGIK service worker (template).
//
// Served at /sw.js by src/app/sw.js/route.ts, which prepends two constants
// computed from the production build:
//   VERSION       changes with every build, so a deployment is a new worker;
//   BUILD_ASSETS  every /_next/static file of that build (no source maps).
//
// Contract (docs/operations/liberation/OFFLINE_CONTRACT.md):
//   * install precaches the two pages and every script, stylesheet and font
//     file they reference, all or nothing: one failed download fails the
//     install and the previous worker keeps serving its complete cache;
//   * pages are served from that precache, so HTML and code always come from
//     the same build (no mixed versions);
//   * a new worker waits until the page asks for it (the page asks only when
//     nothing is being edited) and never reloads anything by itself;
//   * only successful, same-origin, non-redirected GET responses are stored;
//   * Supabase, authentication and every other cross-origin or non-GET
//     request is never touched;
//   * caches hold application code only. User records live in localStorage,
//     which this worker never reads, writes or clears.

/* global VERSION, BUILD_ASSETS */

const PRECACHE_PREFIX = "sg-precache-";
const PRECACHE = `${PRECACHE_PREFIX}${VERSION}`;
const RUNTIME = "sg-runtime-assets";
const LEGACY_PREFIX = "super-gongik-shell-";
const MANIFEST_KEY = "/__sg/precache.json";
const SHELL_PAGES = ["/", "/privacy"];
const SHELL_EXTRAS = [
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
  "/brand-mark.png",
];
const BUILD_ASSET_SET = new Set(BUILD_ASSETS);
// One stored representation per URL. Next.js answers pages with
// `Vary: rsc, next-router-*, Accept-Encoding`; WebKit applies Vary when
// matching and then misses entries Chromium finds (LIB-PWA-07), so every
// lookup ignores it.
const MATCH = { ignoreVary: true };
// `immutable/` appears when the deployment adapter enables immutable assets
// (Vercel with Turbopack): /_next/static/immutable/chunks/….
const ASSET_REFERENCE =
  /(?:\/_next\/)?static\/(?:immutable\/)?(?:chunks|media|css)\/[A-Za-z0-9_.~%-]+(?:\/[A-Za-z0-9_.~%-]+)*\.(?:js|mjs|css|woff2?)/g;

function isStoredResponse(response) {
  return Boolean(
    response &&
    response.ok &&
    response.type === "basic" &&
    !response.redirected,
  );
}

function absolute(pathname) {
  return new URL(pathname, self.location.origin).href;
}

function referencedAssets(html) {
  const found = new Set();
  for (const match of html.matchAll(ASSET_REFERENCE)) {
    const value = match[0];
    found.add(value.startsWith("/_next/") ? value : `/_next/${value}`);
  }
  return [...found];
}

async function fromAnyCache(pathname) {
  return caches.match(absolute(pathname), { ...MATCH, ignoreSearch: true });
}

async function download(pathname, reload) {
  const response = await fetch(absolute(pathname), {
    cache: reload ? "reload" : "default",
    credentials: "same-origin",
  });
  if (!isStoredResponse(response)) {
    throw new Error(`precache: ${pathname} answered ${response.status}`);
  }
  return response;
}

async function precache() {
  const entries = new Map();
  const required = new Set(SHELL_EXTRAS);

  for (const page of SHELL_PAGES) {
    const response = await download(page, true);
    const html = await response.clone().text();
    entries.set(page, response);
    for (const asset of referencedAssets(html)) {
      // A page from a newer deployment than this worker: do not mix them.
      if (!BUILD_ASSET_SET.has(asset)) {
        throw new Error(
          `precache: ${page} references ${asset} from another build`,
        );
      }
      required.add(asset);
    }
  }

  for (const pathname of required) {
    // Hashed build files never change, so a copy from the previous version
    // is as good as a download and saves the user's mobile data.
    const reusable = pathname.startsWith("/_next/static/")
      ? await fromAnyCache(pathname)
      : undefined;
    entries.set(pathname, reusable || (await download(pathname, true)));
  }

  const cache = await caches.open(PRECACHE);
  try {
    // One write at a time: concurrent puts into one cache are where WebKit
    // was seen to end with an empty cache although every put resolved
    // (LIB-PWA-08).
    for (const [pathname, response] of entries) {
      await cache.put(absolute(pathname), response);
    }
    const manifest = {
      version: VERSION,
      entries: [...entries.keys()].sort(),
      createdAt: new Date().toISOString(),
    };
    await cache.put(
      absolute(MANIFEST_KEY),
      new Response(JSON.stringify(manifest), {
        headers: { "Content-Type": "application/json" },
      }),
    );
    // Verify before this worker may replace anything: read every entry back.
    // A worker whose cache is incomplete must not install; the browser keeps
    // the previous worker and retries later.
    const missing = [];
    for (const pathname of [...manifest.entries, MANIFEST_KEY]) {
      if (!(await cache.match(absolute(pathname), MATCH)))
        missing.push(pathname);
    }
    if (missing.length) {
      const stored = (await cache.keys()).length;
      throw new Error(
        `precache: ${missing.length} of ${manifest.entries.length + 1} entries not readable after writing (cache holds ${stored}); first: ${missing[0]}`,
      );
    }
  } catch (error) {
    await caches.delete(PRECACHE);
    throw error;
  }
}

// Last install outcome of this worker, reported by SG_STATUS for diagnosis.
let installOutcome = "not started";

self.addEventListener("install", (event) => {
  installOutcome = "running";
  event.waitUntil(
    precache()
      .then(() => {
        installOutcome = "precached";
      })
      .catch(async (error) => {
        installOutcome = `failed: ${String(error && error.message ? error.message : error)}`;
        await caches.delete(PRECACHE);
        throw error;
      })
      .then(() => {
        // The very first worker has nothing to replace: take over at once so
        // the first visit is already protected. Later versions wait.
        if (!self.registration.active) return self.skipWaiting();
        return undefined;
      }),
  );
});

async function pruneCaches() {
  const names = await caches.keys();
  const precaches = names.filter(
    (name) => name.startsWith(PRECACHE_PREFIX) && name !== PRECACHE,
  );
  // Keep the newest previous version for tabs still finishing on it.
  const keep = new Set([PRECACHE, precaches[precaches.length - 1]]);
  await Promise.all(
    names
      .filter(
        (name) =>
          name.startsWith(LEGACY_PREFIX) ||
          (name.startsWith(PRECACHE_PREFIX) && !keep.has(name)),
      )
      .map((name) => caches.delete(name)),
  );
  const runtime = await caches.open(RUNTIME);
  const requests = await runtime.keys();
  await Promise.all(
    requests
      .filter((request) => !BUILD_ASSET_SET.has(new URL(request.url).pathname))
      .map((request) => runtime.delete(request)),
  );
}

self.addEventListener("activate", (event) => {
  event.waitUntil(pruneCaches().then(() => self.clients.claim()));
});

async function status() {
  const names = await caches.keys();
  const diagnosis = {
    install: installOutcome,
    caches: names,
    fallbacks: networkFallbacks.slice(),
  };
  if (!names.includes(PRECACHE)) {
    return { version: VERSION, ready: false, assets: 0, ...diagnosis };
  }
  const cache = await caches.open(PRECACHE);
  const stored = await cache.match(absolute(MANIFEST_KEY), MATCH);
  if (!stored) {
    const keys = await cache.keys();
    return {
      version: VERSION,
      ready: false,
      assets: 0,
      stored: keys.length,
      ...diagnosis,
    };
  }
  const manifest = await stored.json();
  const present = await Promise.all(
    manifest.entries.map((pathname) => cache.match(absolute(pathname), MATCH)),
  );
  const missing = manifest.entries.filter((_, index) => !present[index]);
  return {
    version: VERSION,
    ready: missing.length === 0,
    assets: manifest.entries.length,
    fallbacks: diagnosis.fallbacks,
    ...(missing.length ? { missing: missing.slice(0, 5), ...diagnosis } : {}),
  };
}

/**
 * Files the page loaded before this worker controlled it (the first visit,
 * or a page opened before an update) were never seen by the fetch handler:
 * fonts and lazily loaded chunks above all. The page reports them; only
 * files of this build are taken, and they usually come from the browser's
 * HTTP cache, so this costs no extra download (LIB-PWA-09).
 */
async function cacheLoadedAssets(urls) {
  const runtime = await caches.open(RUNTIME);
  let stored = 0;
  for (const raw of urls.slice(0, 1000)) {
    let url;
    try {
      url = new URL(raw, self.location.origin);
    } catch {
      continue;
    }
    if (url.origin !== self.location.origin) continue;
    if (!BUILD_ASSET_SET.has(url.pathname)) continue;
    if (await fromAnyCache(url.pathname)) continue;
    try {
      const response = await fetch(absolute(url.pathname));
      if (isStoredResponse(response)) {
        await runtime.put(absolute(url.pathname), response);
        stored += 1;
      }
    } catch {
      // Offline or gone: it will be cached the next time it is used online.
    }
  }
  return stored;
}

/**
 * Every font file of this build, best effort, so offline screens use the
 * same typeface everywhere (Korean text spans many Pretendard subsets, and a
 * screen first opened offline would otherwise fall back to a system font).
 * Never part of install, so an update is not held up by it; hashed font
 * files are reused across versions, so this downloads once (D-08).
 */
function buildFonts() {
  return BUILD_ASSETS.filter(
    (pathname) =>
      /^\/_next\/static\/(?:immutable\/)?media\//.test(pathname) &&
      /\.woff2?$/.test(pathname),
  );
}

self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "SG_CACHE_URLS" && Array.isArray(data.urls)) {
    const port = event.ports && event.ports[0];
    const urls = data.warmFonts ? [...data.urls, ...buildFonts()] : data.urls;
    event.waitUntil(
      cacheLoadedAssets(urls).then(
        (stored) => port && port.postMessage({ stored }),
        () => port && port.postMessage({ stored: 0 }),
      ),
    );
    return;
  }
  if (data.type === "SG_SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (data.type === "SG_STATUS" && event.ports && event.ports[0]) {
    const port = event.ports[0];
    event.waitUntil(
      status().then(
        (value) => port.postMessage(value),
        (error) =>
          port.postMessage({
            version: VERSION,
            ready: false,
            error: String(error),
          }),
      ),
    );
  }
});

function offlinePage() {
  const html =
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<title>오프라인 · 슈퍼공익</title></head>" +
    '<body style="font-family:system-ui,sans-serif;padding:24px;line-height:1.6">' +
    '<h1 style="font-size:20px">인터넷에 연결되어 있지 않아요</h1>' +
    "<p>이 페이지는 연결된 뒤에 열 수 있어요. 기기에 저장한 기록은 그대로 있어요.</p>" +
    '<p><a href="/">슈퍼공익 열기</a></p></body></html>';
  return new Response(html, {
    status: 503,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

async function handleNavigation(request, url) {
  const page = url.pathname.replace(/\/+$/, "") || "/";
  if (SHELL_PAGES.includes(page)) {
    const cached = await caches.match(absolute(page), {
      ...MATCH,
      cacheName: PRECACHE,
    });
    if (cached) return cached;
  }
  try {
    return await fetch(request);
  } catch {
    if (SHELL_PAGES.includes(page)) {
      const fallback = await fromAnyCache(page);
      if (fallback) return fallback;
    }
    return offlinePage();
  }
}

// The last build files this worker could not answer from its caches and
// sent to the network (reported by SG_STATUS, for diagnosis only).
const networkFallbacks = [];

function noteFallback(pathname, outcome) {
  networkFallbacks.push(`${pathname} ${outcome}`);
  if (networkFallbacks.length > 20) networkFallbacks.shift();
}

async function handleBuildAsset(request, url) {
  const cached = await fromAnyCache(url.pathname);
  if (cached) return cached;
  let response;
  try {
    response = await fetch(request);
  } catch (error) {
    noteFallback(url.pathname, "network error");
    throw error;
  }
  noteFallback(url.pathname, String(response.status));
  if (isStoredResponse(response) && BUILD_ASSET_SET.has(url.pathname)) {
    const copy = response.clone();
    const runtime = await caches.open(RUNTIME);
    await runtime.put(absolute(url.pathname), copy);
  }
  return response;
}

async function handleShellExtra(request, url) {
  const cached = await caches.match(absolute(url.pathname), {
    ...MATCH,
    cacheName: PRECACHE,
  });
  if (cached) return cached;
  return fetch(request);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(handleNavigation(request, url));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(handleBuildAsset(request, url));
    return;
  }
  if (SHELL_EXTRAS.includes(url.pathname)) {
    event.respondWith(handleShellExtra(request, url));
  }
  // Everything else (RSC data, /privacy prefetches, Supabase, OAuth) goes to
  // the network untouched.
});
