// The service worker (src/pwa/service-worker.js, served at /sw.js) is the
// installed app's offline contract. These tests run the real worker source in
// a VM with an in-memory Cache Storage and a scripted network.
//
// LIB-PWA-01 (Operation LIBERATION): the previous worker precached only "/"
// and the icons, so after a first visit the app's own code was not stored and
// an offline cold start (with the browser's HTTP cache evicted) hung on the
// loading screen. See scripts/release-gate-offline.cjs for the browser proof.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

import {
  buildVersion,
  isClientChunk,
  listBuildAssets,
  readServiceWorkerBuild,
  readServiceWorkerTemplate,
  renderServiceWorker,
} from "@/pwa/build-assets";

const ORIGIN = "https://super-gongik.vercel.app";

const ASSETS = [
  "/_next/static/chunks/app.js",
  "/_next/static/chunks/framework.js",
  "/_next/static/chunks/app.css",
  "/_next/static/chunks/privacy.js",
  "/_next/static/chunks/lazy-import.js",
  "/_next/static/media/font.woff2",
];

const HOME_HTML =
  '<html><head><link rel="stylesheet" href="/_next/static/chunks/app.css">' +
  '<script src="/_next/static/chunks/framework.js"></script></head><body>' +
  '<script>self.__next_f.push([1,"I:[\\"static/chunks/app.js\\"]"])</script>' +
  "APP</body></html>";
const PRIVACY_HTML =
  '<html><script src="/_next/static/chunks/framework.js"></script>' +
  '<script src="/_next/static/chunks/privacy.js"></script>PRIVACY</html>';
const EXTRAS = [
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
  "/brand-mark.png",
];

type Handler = (event: Record<string, unknown>) => void;

function response(
  body: string,
  status = 200,
  extra: { redirected?: boolean; vary?: string } = {},
) {
  const value = new Response(body, {
    status,
    headers: extra.vary ? { Vary: extra.vary } : {},
  });
  Object.defineProperty(value, "type", { value: "basic" });
  if (extra.redirected)
    Object.defineProperty(value, "redirected", { value: true });
  return value;
}

// Like WebKit (LIB-PWA-07): a stored response with a Vary header is only
// found when the lookup passes `ignoreVary`. The worker keeps one
// representation per URL, so it must always pass it.
function visible(
  hit: Response | undefined,
  options: { ignoreVary?: boolean },
): Response | undefined {
  if (!hit) return undefined;
  if (hit.headers.has("vary") && !options.ignoreVary) return undefined;
  return hit.clone();
}

function createCacheStorage(options: { dropPuts?: boolean } = {}) {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (request: string | Request, ignoreSearch = false) => {
    const url = new URL(typeof request === "string" ? request : request.url);
    return ignoreSearch ? `${url.origin}${url.pathname}` : url.href;
  };
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    return {
      async put(request: string | Request, value: Response) {
        // dropPuts: resolves but stores nothing, as WebKit was seen to do.
        if (!options.dropPuts) store.set(keyOf(request), value);
      },
      async match(
        request: string | Request,
        options: { ignoreSearch?: boolean; ignoreVary?: boolean } = {},
      ) {
        return visible(
          store.get(keyOf(request, options.ignoreSearch)),
          options,
        );
      },
      async keys() {
        return [...store.keys()].map((url) => new Request(url));
      },
      async delete(request: string | Request) {
        return store.delete(keyOf(request));
      },
    };
  };
  return {
    stores,
    open,
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async match(
      request: string | Request,
      options: {
        ignoreSearch?: boolean;
        ignoreVary?: boolean;
        cacheName?: string;
      } = {},
    ) {
      const names = options.cacheName
        ? [options.cacheName]
        : [...stores.keys()];
      for (const name of names) {
        const store = stores.get(name);
        const hit = visible(
          store?.get(keyOf(request, options.ignoreSearch)),
          options,
        );
        if (hit) return hit;
      }
      return undefined;
    },
  };
}

type Network = (url: URL) => Response | Promise<Response>;

function defaultNetwork(
  overrides: Record<string, Response | "fail"> = {},
): Network {
  return (url) => {
    const override = overrides[url.pathname];
    if (override === "fail") throw new TypeError("network down");
    if (override) return override;
    // Next.js varies pages on its router headers and Accept-Encoding.
    const vary = "rsc, next-router-state-tree, Accept-Encoding";
    if (url.pathname === "/") return response(HOME_HTML, 200, { vary });
    if (url.pathname === "/privacy")
      return response(PRIVACY_HTML, 200, { vary });
    if (ASSETS.includes(url.pathname) || EXTRAS.includes(url.pathname)) {
      return response(`body of ${url.pathname}`);
    }
    return response("not found", 404);
  };
}

function loadWorker(options: {
  network?: Network;
  version?: string;
  assets?: string[];
  caches?: ReturnType<typeof createCacheStorage>;
  active?: boolean;
}) {
  const handlers: Record<string, Handler> = {};
  const caches = options.caches ?? createCacheStorage();
  const fetched: string[] = [];
  let online = true;
  let network = options.network ?? defaultNetwork();
  const calls = { skipWaiting: 0, claim: 0 };
  const sandbox = {
    self: {
      location: { origin: ORIGIN },
      registration: { active: options.active ? {} : null },
      addEventListener: (type: string, handler: Handler) => {
        handlers[type] = handler;
      },
      skipWaiting: async () => {
        calls.skipWaiting += 1;
      },
      clients: {
        claim: async () => {
          calls.claim += 1;
        },
      },
    },
    caches,
    fetch: async (input: string | Request) => {
      const url = new URL(typeof input === "string" ? input : input.url);
      fetched.push(url.pathname);
      if (!online) throw new TypeError("offline");
      return network(url);
    },
    URL,
    Response,
    Request,
    Promise,
    Set,
    Map,
    JSON,
    Date,
    Error,
    TypeError,
    console,
  };
  const source = renderServiceWorker(readServiceWorkerTemplate(), {
    version: options.version ?? "v1",
    assets: options.assets ?? ASSETS,
  });
  runInNewContext(source, sandbox);

  async function lifecycle(type: "install" | "activate") {
    let pending: Promise<unknown> = Promise.resolve();
    handlers[type]!({ waitUntil: (p: Promise<unknown>) => (pending = p) });
    return pending;
  }

  function request(
    path: string,
    init: {
      mode?: string;
      method?: string;
      headers?: Record<string, string>;
    } = {},
  ): Promise<Response> | null {
    const url = path.startsWith("http") ? path : `${ORIGIN}${path}`;
    const req = new Request(url, {
      method: init.method ?? "GET",
      headers: init.headers,
    });
    Object.defineProperty(req, "mode", { value: init.mode ?? "no-cors" });
    let responded = null as Promise<Response> | null;
    handlers.fetch!({
      request: req,
      respondWith: (p: Promise<Response>) => (responded = p),
    });
    return responded;
  }

  async function message(data: unknown) {
    let reply: unknown;
    let pending: Promise<unknown> = Promise.resolve();
    handlers.message!({
      data,
      ports: [{ postMessage: (value: unknown) => (reply = value) }],
      waitUntil: (p: Promise<unknown>) => (pending = p),
    });
    await pending;
    return reply;
  }

  return {
    caches,
    fetched,
    calls,
    lifecycle,
    request,
    message,
    setOnline: (value: boolean) => (online = value),
    setNetwork: (value: Network) => (network = value),
  };
}

async function textOf(response: Promise<Response> | null) {
  expect(response).not.toBeNull();
  return (await response!).text();
}

describe("service worker install (precache)", () => {
  it("stores both pages, every asset they reference and the icons", async () => {
    const worker = loadWorker({});
    await worker.lifecycle("install");
    const stored = [...worker.caches.stores.get("sg-precache-v1")!.keys()].map(
      (url) => new URL(url).pathname,
    );
    expect(stored.sort()).toEqual(
      [
        "/",
        "/privacy",
        "/__sg/precache.json",
        "/_next/static/chunks/app.css",
        "/_next/static/chunks/app.js",
        "/_next/static/chunks/framework.js",
        "/_next/static/chunks/privacy.js",
        ...EXTRAS,
      ].sort(),
    );
    // Lazy chunks (file parsers) and fonts are cached on first use instead.
    expect(stored).not.toContain("/_next/static/chunks/lazy-import.js");
    expect(await worker.message({ type: "SG_STATUS" })).toEqual({
      version: "v1",
      ready: true,
      assets: 12,
      fallbacks: [],
    });
  });

  it("fails the whole install when one file cannot be downloaded", async () => {
    const worker = loadWorker({
      network: defaultNetwork({
        "/_next/static/chunks/app.js": response("boom", 500),
      }),
    });
    await expect(worker.lifecycle("install")).rejects.toThrow(
      /app\.js answered 500/,
    );
    // No half-filled cache is left behind for the fetch handler to trust.
    expect(worker.caches.stores.has("sg-precache-v1")).toBe(false);
  });

  it("does not install when written entries cannot be read back (LIB-PWA-08)", async () => {
    const caches = createCacheStorage({ dropPuts: true });
    const worker = loadWorker({ caches });
    await expect(worker.lifecycle("install")).rejects.toThrow(
      /entries not readable after writing \(cache holds 0\)/,
    );
    expect(caches.stores.has("sg-precache-v1")).toBe(false);
    expect(worker.calls.skipWaiting).toBe(0);
  });

  it("refuses a redirected page (e.g. a login wall) as the offline shell", async () => {
    const worker = loadWorker({
      network: defaultNetwork({
        "/": response(HOME_HTML, 200, { redirected: true }),
      }),
    });
    await expect(worker.lifecycle("install")).rejects.toThrow();
  });

  it("refuses a page from another deployment (asset not in this build)", async () => {
    const worker = loadWorker({
      network: defaultNetwork({
        "/": response('<script src="/_next/static/chunks/NEWER.js"></script>'),
      }),
    });
    await expect(worker.lifecycle("install")).rejects.toThrow(/another build/);
  });

  it("takes over at once only when nothing was installed before", async () => {
    const first = loadWorker({ active: false });
    await first.lifecycle("install");
    expect(first.calls.skipWaiting).toBe(1);

    const update = loadWorker({ active: true });
    await update.lifecycle("install");
    expect(update.calls.skipWaiting).toBe(0);
    await update.message({ type: "SG_SKIP_WAITING" });
    expect(update.calls.skipWaiting).toBe(1);
  });

  it("reuses unchanged hashed files from the previous version", async () => {
    const caches = createCacheStorage();
    const v1 = loadWorker({ caches, version: "v1" });
    await v1.lifecycle("install");
    const v2 = loadWorker({ caches, version: "v2", active: true });
    await v2.lifecycle("install");
    const downloaded = v2.fetched.filter((path) => path.startsWith("/_next/"));
    expect(downloaded).toEqual([]);
    expect(caches.stores.has("sg-precache-v2")).toBe(true);
  });
});

describe("service worker activation (cleanup)", () => {
  it("keeps the current and the previous version, drops older and legacy caches", async () => {
    const caches = createCacheStorage();
    await caches.open("super-gongik-shell-v6");
    for (const version of ["v1", "v2", "v3"]) {
      const worker = loadWorker({ caches, version, active: version !== "v1" });
      await worker.lifecycle("install");
      await worker.lifecycle("activate");
    }
    expect(
      (await caches.keys()).filter((name) => name.startsWith("sg-precache-")),
    ).toEqual(["sg-precache-v2", "sg-precache-v3"]);
    expect(await caches.keys()).not.toContain("super-gongik-shell-v6");
  });

  it("removes runtime files that are not part of the current build", async () => {
    const caches = createCacheStorage();
    const runtime = await caches.open("sg-runtime-assets");
    await runtime.put(
      `${ORIGIN}/_next/static/chunks/old-build.js`,
      response("old"),
    );
    await runtime.put(
      `${ORIGIN}/_next/static/chunks/lazy-import.js`,
      response("lazy"),
    );
    const worker = loadWorker({ caches });
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    const left = (await runtime.keys()).map(
      (request) => new URL(request.url).pathname,
    );
    expect(left).toEqual(["/_next/static/chunks/lazy-import.js"]);
    expect(worker.calls.claim).toBe(1);
  });
});

describe("service worker fetch", () => {
  async function installed() {
    const worker = loadWorker({});
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    worker.fetched.length = 0;
    return worker;
  }

  it("opens the app from the precache with no network at all", async () => {
    const worker = await installed();
    worker.setOnline(false);
    expect(await textOf(worker.request("/", { mode: "navigate" }))).toContain(
      "APP",
    );
    expect(
      await textOf(worker.request("/?code=abc&state=x", { mode: "navigate" })),
    ).toContain("APP");
    expect(
      await textOf(worker.request("/privacy", { mode: "navigate" })),
    ).toContain("PRIVACY");
    expect(await textOf(worker.request("/_next/static/chunks/app.js"))).toBe(
      "body of /_next/static/chunks/app.js",
    );
    expect(worker.fetched).toEqual([]);
  });

  it("serves the same build's HTML even when a newer one is online", async () => {
    const worker = await installed();
    worker.setNetwork(() => response("NEWER DEPLOYMENT"));
    expect(await textOf(worker.request("/", { mode: "navigate" }))).toContain(
      "APP",
    );
  });

  it("matches build files regardless of a skew-protection query", async () => {
    const worker = await installed();
    worker.setOnline(false);
    expect(
      await textOf(worker.request("/_next/static/chunks/app.js?dpl=dpl_123")),
    ).toBe("body of /_next/static/chunks/app.js");
  });

  it("caches a lazily loaded build file on first use, never an error", async () => {
    const worker = await installed();
    worker.setNetwork(() => response("down for maintenance", 503));
    expect(
      (await worker.request("/_next/static/chunks/lazy-import.js"))!.status,
    ).toBe(503);
    expect(
      await worker.caches.match(`${ORIGIN}/_next/static/chunks/lazy-import.js`),
    ).toBeUndefined();

    worker.setNetwork(defaultNetwork());
    await worker.request("/_next/static/chunks/lazy-import.js");
    worker.setOnline(false);
    expect(
      await textOf(worker.request("/_next/static/chunks/lazy-import.js")),
    ).toBe("body of /_next/static/chunks/lazy-import.js");
  });

  it("does not store files that are not part of this build", async () => {
    const worker = await installed();
    worker.setNetwork(() => response("stray"));
    await worker.request("/_next/static/chunks/unknown.js");
    expect(
      await worker.caches.match(`${ORIGIN}/_next/static/chunks/unknown.js`),
    ).toBeUndefined();
  });

  it("leaves cross-origin, non-GET, ranged and data requests to the network", async () => {
    const worker = await installed();
    expect(
      await worker.request("https://abc.supabase.co/rest/v1/records", {
        mode: "cors",
      }),
    ).toBeNull();
    expect(
      await worker.request("/", { method: "POST", mode: "navigate" }),
    ).toBeNull();
    expect(
      await worker.request("/_next/static/chunks/app.js", {
        headers: { range: "bytes=0-1" },
      }),
    ).toBeNull();
    expect(
      await worker.request("/privacy?_rsc=abc", { mode: "cors" }),
    ).toBeNull();
  });

  it("explains an unknown page offline instead of showing a browser error", async () => {
    const worker = await installed();
    worker.setOnline(false);
    const page = await worker.request("/somewhere", { mode: "navigate" })!;
    expect(page.status).toBe(503);
    expect(await page.text()).toContain("인터넷에 연결되어 있지 않아요");
  });
});

describe("files loaded before the worker took control (LIB-PWA-09)", () => {
  it("keeps this build's files the page reports, and nothing else", async () => {
    const worker = loadWorker({});
    await worker.lifecycle("install");
    await worker.lifecycle("activate");
    const reply = await worker.message({
      type: "SG_CACHE_URLS",
      urls: [
        "/_next/static/media/font.woff2",
        "/_next/static/chunks/lazy-import.js",
        "/_next/static/chunks/app.js", // already precached
        "/_next/static/chunks/not-in-this-build.js",
        "https://evil.example/_next/static/media/font.woff2",
        "/api/secret",
        "::not a url::",
      ],
    });
    expect(reply).toEqual({ stored: 2 });
    worker.setOnline(false);
    expect(await textOf(worker.request("/_next/static/media/font.woff2"))).toBe(
      "body of /_next/static/media/font.woff2",
    );
    expect(
      await worker.caches.match(
        `${ORIGIN}/_next/static/chunks/not-in-this-build.js`,
      ),
    ).toBeUndefined();
  });

  it("warms this build's font files only when asked", async () => {
    const worker = loadWorker({});
    await worker.lifecycle("install");
    expect(await worker.message({ type: "SG_CACHE_URLS", urls: [] })).toEqual({
      stored: 0,
    });
    expect(
      await worker.message({
        type: "SG_CACHE_URLS",
        urls: [],
        warmFonts: true,
      }),
    ).toEqual({ stored: 1 });
    worker.setOnline(false);
    expect(await textOf(worker.request("/_next/static/media/font.woff2"))).toBe(
      "body of /_next/static/media/font.woff2",
    );
  });

  it("does not fail when the network is already gone", async () => {
    const worker = loadWorker({});
    await worker.lifecycle("install");
    worker.setOnline(false);
    expect(
      await worker.message({
        type: "SG_CACHE_URLS",
        urls: ["/_next/static/media/font.woff2"],
      }),
    ).toEqual({ stored: 0 });
  });
});

describe("build version", () => {
  it("changes with the file set or the build id and is safe to embed", () => {
    const a = buildVersion(ASSETS, "build-1");
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(buildVersion(ASSETS, "build-1")).toBe(a);
    expect(buildVersion(ASSETS, "build-2")).not.toBe(a);
    expect(
      buildVersion([...ASSETS, "/_next/static/chunks/x.js"], "build-1"),
    ).not.toBe(a);
    expect(() =>
      renderServiceWorker("", { version: 'x";alert(1)//', assets: [] }),
    ).toThrow(/unsafe version/);
  });
});

// LIB-PWA-10: on Vercel the deployment adapter turns on
// `supportsImmutableAssets`, and Turbopack writes the client bundle to
// .next/static/immutable/{chunks,media}. The build-time check rejected that
// layout ("the build has no client chunks"), so every Production deploy after
// #116 failed while local and preview-less CI builds passed.
describe("immutable asset layout (Vercel, LIB-PWA-10)", () => {
  const IMMUTABLE_ASSETS = [
    "/_next/static/immutable/chunks/app.js",
    "/_next/static/immutable/chunks/framework.js",
    "/_next/static/immutable/chunks/app.css",
    "/_next/static/immutable/chunks/privacy.js",
    "/_next/static/immutable/media/font.woff2",
  ];
  const HOME =
    '<html><head><link rel="stylesheet" href="/_next/static/immutable/chunks/app.css">' +
    '<script src="/_next/static/immutable/chunks/framework.js"></script></head><body>' +
    '<script>self.__next_f.push([1,"I:[\\"static/immutable/chunks/app.js\\"]"])</script>' +
    "APP</body></html>";
  const PRIVACY =
    '<html><script src="/_next/static/immutable/chunks/framework.js"></script>' +
    '<script src="/_next/static/immutable/chunks/privacy.js"></script>PRIVACY</html>';
  const network: Network = (url) => {
    if (url.pathname === "/") return response(HOME);
    if (url.pathname === "/privacy") return response(PRIVACY);
    if (
      IMMUTABLE_ASSETS.includes(url.pathname) ||
      EXTRAS.includes(url.pathname)
    ) {
      return response(`body of ${url.pathname}`);
    }
    return response("not found", 404);
  };

  it("precaches the immutable chunks the pages reference and serves them offline", async () => {
    const worker = loadWorker({ assets: IMMUTABLE_ASSETS, network });
    await worker.lifecycle("install");
    const stored = [...worker.caches.stores.get("sg-precache-v1")!.keys()].map(
      (url) => new URL(url).pathname,
    );
    for (const chunk of IMMUTABLE_ASSETS.filter((a) => !a.endsWith(".woff2"))) {
      expect(stored).toContain(chunk);
    }
    await worker.lifecycle("activate");
    worker.setOnline(false);
    expect(
      await textOf(worker.request("/_next/static/immutable/chunks/app.js")),
    ).toBe("body of /_next/static/immutable/chunks/app.js");
  });

  it("warms immutable font files", async () => {
    const worker = loadWorker({ assets: IMMUTABLE_ASSETS, network });
    await worker.lifecycle("install");
    expect(
      await worker.message({
        type: "SG_CACHE_URLS",
        urls: [],
        warmFonts: true,
      }),
    ).toEqual({ stored: 1 });
  });
});

describe("build asset listing (LIB-PWA-10)", () => {
  function fakeBuild(layout: "classic" | "immutable") {
    const dist = mkdtempSync(join(tmpdir(), "sg-next-"));
    const base = layout === "immutable" ? "static/immutable" : "static";
    for (const file of [
      `${base}/chunks/app.js`,
      `${base}/chunks/app.js.map`,
      `${base}/media/font.woff2`,
      "static/build-abc/_buildManifest.js",
    ]) {
      mkdirSync(dirname(join(dist, file)), { recursive: true });
      writeFileSync(join(dist, file), "x");
    }
    writeFileSync(join(dist, "BUILD_ID"), "build-abc\n");
    return dist;
  }

  it.each(["classic", "immutable"] as const)(
    "accepts the %s layout and lists its files under /_next/static",
    (layout) => {
      const dist = fakeBuild(layout);
      try {
        const build = readServiceWorkerBuild(dist);
        const prefix =
          layout === "immutable" ? "/_next/static/immutable" : "/_next/static";
        expect(build.assets).toEqual(
          [
            "/_next/static/build-abc/_buildManifest.js",
            `${prefix}/chunks/app.js`,
            `${prefix}/media/font.woff2`,
          ].sort(),
        );
        expect(build.version).toMatch(/^[0-9a-f]{16}$/);
      } finally {
        rmSync(dist, { recursive: true, force: true });
      }
    },
  );

  it("still refuses a build with no client chunks at all", () => {
    const dist = mkdtempSync(join(tmpdir(), "sg-next-"));
    try {
      mkdirSync(join(dist, "static/media"), { recursive: true });
      writeFileSync(join(dist, "static/media/font.woff2"), "x");
      expect(() => listBuildAssets(join(dist, "static"))).toThrow(
        /no client chunks/,
      );
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it("recognises client chunks in both layouts only", () => {
    expect(isClientChunk("/_next/static/chunks/a.js")).toBe(true);
    expect(isClientChunk("/_next/static/immutable/chunks/a.js")).toBe(true);
    expect(isClientChunk("/_next/static/media/a.woff2")).toBe(false);
    expect(isClientChunk("/_next/static/immutable/media/a.woff2")).toBe(false);
  });
});
