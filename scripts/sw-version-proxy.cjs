// Test-only reverse proxy for scripts/release-gate-offline.cjs.
//
// Two jobs the browser's own emulation cannot do reliably:
//   * DOWN: the app port stops listening and open connections are closed,
//     so every request is refused, as in airplane mode. Playwright's
//     `offline` flag does not reach requests a service worker makes in
//     Chromium, and in WebKit it breaks navigations the worker would answer;
//     a closed port is a real outage for page and worker alike. (Accepting a
//     connection and then resetting it is not the same thing.)
//   * BUMP: /sw.js is served with a different version stamp, which is exactly
//     what a new deployment looks like to an installed app.
//
// Usage: SG_PROXY_TARGET=http://127.0.0.1:3000 SG_PROXY_PORT=3001 \
//          node scripts/sw-version-proxy.cjs
// Control on its own port (SG_PROXY_CONTROL_PORT, default app port + 1000):
//   POST /__sg_proxy/{down,up,bump,reset}
const http = require("node:http");

const target = new URL(process.env.SG_PROXY_TARGET || "http://127.0.0.1:3000");
const port = Number(process.env.SG_PROXY_PORT || 3001);
const controlPort = Number(process.env.SG_PROXY_CONTROL_PORT || port + 1000);

let bump = 0;
let listening = false;
const sockets = new Set();

function forward(request, response) {
  const pathname = new URL(request.url, "http://proxy").pathname;
  const headers = { ...request.headers, host: target.host };
  // /sw.js is rewritten as text, so ask for it uncompressed.
  if (pathname === "/sw.js") delete headers["accept-encoding"];
  const upstream = http.request(
    {
      hostname: target.hostname,
      port: target.port,
      path: request.url,
      method: request.method,
      headers,
    },
    (upstreamResponse) => {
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
        const outgoing = { ...upstreamResponse.headers };
        delete outgoing["content-length"];
        delete outgoing["content-encoding"];
        delete outgoing.etag;
        response.writeHead(upstreamResponse.statusCode, outgoing);
        response.end(body);
      });
    },
  );
  upstream.on("error", () => request.socket.destroy());
  request.pipe(upstream);
}

const app = http.createServer(forward);
app.on("connection", (socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});

function up() {
  if (listening) return Promise.resolve();
  return new Promise((resolve) => {
    app.listen(port, "127.0.0.1", () => {
      listening = true;
      resolve();
    });
  });
}

function down() {
  if (!listening) return Promise.resolve();
  listening = false;
  return new Promise((resolve) => {
    app.close(() => resolve());
    for (const socket of sockets) socket.destroy();
  });
}

async function control(request, response) {
  const command = request.url.slice("/__sg_proxy/".length);
  if (command === "down") await down();
  else if (command === "up") await up();
  else if (command === "bump") bump += 1;
  else if (command === "reset") {
    bump = 0;
    await up();
  } else {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ down: !listening, bump }));
}

http
  .createServer((request, response) => {
    if (request.url.startsWith("/__sg_proxy/")) {
      control(request, response).catch((error) => {
        response.writeHead(500).end(String(error));
      });
      return;
    }
    response.writeHead(404).end();
  })
  .listen(controlPort, "127.0.0.1");

up().then(() => {
  console.log(
    `sw-version-proxy on :${port} -> ${target.origin} (control :${controlPort})`,
  );
});
