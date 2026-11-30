import {
  readServiceWorkerBuild,
  readServiceWorkerTemplate,
  renderServiceWorker,
} from "@/pwa/build-assets";

// Prerendered once by `next build` (the client bundle is on disk by then) and
// served as a static file afterwards. Headers come from next.config.ts.
export const dynamic = "force-static";

export function GET() {
  const source = renderServiceWorker(
    readServiceWorkerTemplate(),
    readServiceWorkerBuild(),
  );
  return new Response(source, {
    headers: { "Content-Type": "application/javascript; charset=utf-8" },
  });
}
