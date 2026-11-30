/**
 * Build files (/_next/static/…) this page has loaded so far, from Resource
 * Timing. Sent to the service worker so files fetched before it controlled
 * the page — fonts and lazy chunks of the first visit — are kept for offline
 * use too (src/pwa/service-worker.js, SG_CACHE_URLS).
 */
export function loadedBuildAssets(
  entries: readonly { name: string }[] = typeof performance === "undefined"
    ? []
    : performance.getEntriesByType("resource"),
  origin: string = typeof location === "undefined" ? "" : location.origin,
): string[] {
  const urls = new Set<string>();
  for (const entry of entries) {
    try {
      const url = new URL(entry.name, origin || undefined);
      if (url.origin === origin && url.pathname.startsWith("/_next/static/")) {
        urls.add(url.pathname);
      }
    } catch {
      // Not a URL: ignore.
    }
  }
  return [...urls];
}

/** The person asked the browser to save data (Save-Data / Data Saver). */
export function prefersReducedData(
  nav: Navigator | undefined = globalThis.navigator,
) {
  const connection = (
    nav as Navigator & { connection?: { saveData?: boolean } }
  )?.connection;
  return Boolean(connection?.saveData);
}

/**
 * Fire and forget: the worker caches what it does not have yet, and — unless
 * the person asked to save data — every font file of this build for offline
 * screens (service-worker.js, D-08).
 */
export async function reportLoadedAssets(container: ServiceWorkerContainer) {
  // Offline there is nothing to fetch; the worker stays free for the page.
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const registration = await container.ready;
  const worker = registration.active;
  if (!worker) return;
  // Once per worker and tab session is enough: later loads of the same
  // version request nothing the worker has not already seen.
  const key = `super-gongik:sw-assets-reported:${worker.scriptURL}`;
  try {
    if (sessionStorage.getItem(key) === "1") return;
    sessionStorage.setItem(key, "1");
  } catch {
    // Storage refused: report anyway.
  }
  worker.postMessage({
    type: "SG_CACHE_URLS",
    urls: loadedBuildAssets(),
    warmFonts: !prefersReducedData(),
  });
}
