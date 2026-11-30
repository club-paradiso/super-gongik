// The service worker keeps one offline shell at "/". Since 02A-03 adds a
// second page (/privacy), a navigation to any other page, an error page or
// a redirect must not overwrite that shell (SG-WEB-01 / SG-SEC-04).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";

import { describe, expect, it } from "vitest";

type Listener = (event: {
  request: Request;
  respondWith(p: Promise<Response>): void;
}) => void;

function loadWorker(network: (request: Request) => Promise<Response>) {
  const listeners: Record<string, Listener> = {};
  const store = new Map<string, Response>();
  const cache = {
    put: async (key: string, response: Response) => {
      store.set(key, response);
    },
    addAll: async () => undefined,
  };
  const sandbox = {
    self: {
      location: { origin: "https://super-gongik.vercel.app" },
      addEventListener: (type: string, listener: Listener) => {
        listeners[type] = listener;
      },
      skipWaiting: () => undefined,
      clients: { claim: () => undefined },
    },
    caches: {
      open: async () => cache,
      match: async (key: string) => store.get(key),
      keys: async () => [],
      delete: async () => true,
    },
    fetch: network,
    URL,
    Promise,
  };
  runInNewContext(
    readFileSync(resolve(__dirname, "../public/sw.js"), "utf8"),
    sandbox,
  );
  async function navigate(path: string) {
    const request = new Request(`https://super-gongik.vercel.app${path}`);
    Object.defineProperty(request, "mode", { value: "navigate" });
    let responded: Promise<Response> | null = null;
    listeners.fetch!({ request, respondWith: (p) => (responded = p) });
    const response = await responded!;
    await new Promise((r) => setTimeout(r, 0));
    return response;
  }
  return { navigate, shell: () => store.get("/") };
}

const page = (body: string, status = 200) => {
  const response = new Response(body, {
    status,
    headers: { "Content-Type": "text/html" },
  });
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
};

describe("service worker offline shell", () => {
  it("stores the app page as the shell", async () => {
    const worker = loadWorker(async () => page("APP"));
    await worker.navigate("/");
    expect(await worker.shell()!.text()).toBe("APP");
  });

  it("does not let /privacy replace the shell", async () => {
    const worker = loadWorker(async (request) =>
      page(new URL(request.url).pathname === "/" ? "APP" : "PRIVACY"),
    );
    await worker.navigate("/");
    await worker.navigate("/privacy");
    expect(await worker.shell()!.text()).toBe("APP");
  });

  it("does not cache an error page for /", async () => {
    const worker = loadWorker(async () => page("ERROR", 500));
    await worker.navigate("/");
    expect(worker.shell()).toBeUndefined();
  });

  it("falls back to the shell when offline", async () => {
    let online = true;
    const worker = loadWorker(async () => {
      if (!online) throw new TypeError("offline");
      return page("APP");
    });
    await worker.navigate("/");
    online = false;
    expect(await (await worker.navigate("/privacy")).text()).toBe("APP");
  });
});
