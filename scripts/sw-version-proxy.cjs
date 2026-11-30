// Test-only reverse proxy for scripts/release-gate-offline.cjs.
//
// Two jobs the browser's own emulation cannot do reliably:
//   * DOWN: every connection is dropped. Playwright's `offline` flag does not
//     reach requests a service worker makes in Chromium, so a gate that only
//     sets it can pass while the worker quietly downloads from the server.
//     Dropping connections here is a real outage for page and worker alike.
//   * BUMP: /sw.js is served with a different version stamp, which is exactly
//     what a new deployment looks like to an installed app.
//
// Usage: SG_PROXY_TARGET=http://127.0.0.1:3000 SG_PROXY_PORT=3001 \
//          node scripts/sw-version-proxy.cjs
// Control: POST /__sg_proxy/{down,up,bump,reset}
const http = require("node:http");

const target = new URL(process.env.SG_PROXY_TARGET || "http://127.0.0.1:3000");
const port = Number(process.env.SG_PROXY_PORT || 3001);

let down = false;
let bump = 0;

function control(request, response) {
  const command = request.url.slice("/__sg_proxy/".length);
  if (command === "down") down = true;
  else if (command === "up") down = false;
  else if (command === "bump") bump += 1;
  else if (command === "reset") {
    down = false;
    bump = 0;
  } else {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ down, bump }));
}

const server = http.createServer((request, response) => {
  if (request.url.startsWith("/__sg_proxy/")) {
    control(request, response);
    return;
  }
  if (down) {
    request.socket.destroy();
    return;
  }
  const headers = { ...request.headers, host: target.host };
  // /sw.js is rewritten as text, so ask for it uncompressed.
  if (new URL(request.url, "http://proxy").pathname === "/sw.js") {
    delete headers["accept-encoding"];
  }
  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port,
      path: request.url,
      method: request.method,
      headers,
    },
    (upstreamResponse) => {
      const pathname = new URL(request.url, "http://proxy").pathname;
      if (pathname !== "/sw.js" || bump === 0) {
        response.writeHead(
          upstreamResponse.statusCode,
          upstreamResponse.headers,
        );
        upstreamResponse.pipe(response);
        return;
      }
      const chunks = [];
      upstreamResponse.on("data", (chunk) => chunks.push(chunk));
      upstreamResponse.on("end", () => {
        const body = Buffer.concat(chunks)
          .toString("utf8")
          .replace(
            /const VERSION = "([^"]+)";/,
            (_, version) => `const VERSION = "${version}-next${bump}";`,
          );
        const headers = { ...upstreamResponse.headers };
        delete headers["content-length"];
        delete headers["content-encoding"];
        delete headers.etag;
        response.writeHead(upstreamResponse.statusCode, headers);
        response.end(body);
      });
    },
  );
  upstream.on("error", () => request.socket.destroy());
  request.pipe(upstream);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`sw-version-proxy on :${port} -> ${target.origin}`);
});
