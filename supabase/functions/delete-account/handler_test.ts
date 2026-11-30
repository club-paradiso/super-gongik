import { handle, type Env } from "./handler.ts";

const env: Env = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_ANON_KEY: "anon",
  SUPABASE_SERVICE_ROLE_KEY: "service",
};
const USER = "00000000-0000-4000-8000-0000000000a1";

function equal(actual: unknown, expected: unknown) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(
      `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    );
  }
}

function fakeFetch(userStatus = 200, deleteStatus = 200) {
  const calls: Array<{ url: string; method: string; auth: string | null }> = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method: init?.method ?? "GET",
      auth: headers.get("Authorization"),
    });
    if (url.endsWith("/auth/v1/user")) {
      return new Response(JSON.stringify({ id: USER }), { status: userStatus });
    }
    return new Response(null, { status: deleteStatus });
  }) as typeof fetch;
  return { impl, calls };
}

const post = (headers: Record<string, string> = {}, body = "{}") =>
  new Request("https://fn/delete-account", { method: "POST", headers, body });

Deno.test("deletes exactly the caller with the service key", async () => {
  const { impl, calls } = fakeFetch();
  const response = await handle(
    post(
      { Authorization: "Bearer user-token" },
      JSON.stringify({ userId: "someone-else" }),
    ),
    env,
    impl,
  );
  equal(response.status, 200);
  equal(
    calls.map((c) => [c.method, c.url, c.auth]),
    [
      ["GET", "https://project.supabase.co/auth/v1/user", "Bearer user-token"],
      [
        "DELETE",
        `https://project.supabase.co/auth/v1/admin/users/${USER}`,
        "Bearer service",
      ],
    ],
  );
});

Deno.test(
  "refuses without a valid token and never calls the admin API",
  async () => {
    const missing = fakeFetch();
    equal((await handle(post(), env, missing.impl)).status, 401);
    equal(missing.calls.length, 0);
    const invalid = fakeFetch(401);
    equal(
      (await handle(post({ Authorization: "Bearer bad" }), env, invalid.impl))
        .status,
      401,
    );
    equal(invalid.calls.length, 1);
  },
);

Deno.test("reports a failed deletion and rejects other methods", async () => {
  equal(
    (
      await handle(
        post({ Authorization: "Bearer t" }),
        env,
        fakeFetch(200, 500).impl,
      )
    ).status,
    502,
  );
  equal(
    (
      await handle(
        new Request("https://fn", { method: "GET" }),
        env,
        fakeFetch().impl,
      )
    ).status,
    405,
  );
});

// SG-PRIV-02 (OPERATION LIBERATION 02-A): the web calls this function from the
// browser, so it answers CORS preflights, but only for allow-listed exact
// origins. No wildcard, no credentials header. Native clients send no Origin
// and are unaffected.
const PROD = "https://super-gongik.vercel.app";

function withOrigin(
  origin: string,
  method = "POST",
  headers: Record<string, string> = {},
) {
  return new Request("https://fn/delete-account", {
    method,
    headers: { Origin: origin, ...headers },
    body: method === "POST" ? "{}" : undefined,
  });
}

Deno.test("answers a preflight from the production origin only", async () => {
  const ok = await handle(withOrigin(PROD, "OPTIONS"), env, fakeFetch().impl);
  equal(ok.status, 204);
  equal(ok.headers.get("Access-Control-Allow-Origin"), PROD);
  equal(ok.headers.get("Access-Control-Allow-Credentials"), null);
  equal(ok.headers.get("Vary"), "Origin");
  const methods = ok.headers.get("Access-Control-Allow-Methods") ?? "";
  if (!methods.includes("POST")) throw new Error(`methods: ${methods}`);
  const allowed = (
    ok.headers.get("Access-Control-Allow-Headers") ?? ""
  ).toLowerCase();
  for (const header of [
    "authorization",
    "apikey",
    "content-type",
    "x-client-info",
  ]) {
    if (!allowed.includes(header))
      throw new Error(`missing ${header} in ${allowed}`);
  }

  const evil = await handle(
    withOrigin("https://evil-club-paradiso.vercel.app", "OPTIONS"),
    env,
    fakeFetch().impl,
  );
  equal(evil.status, 403);
  equal(evil.headers.get("Access-Control-Allow-Origin"), null);
});

Deno.test(
  "refuses a browser POST from a foreign origin before any lookup",
  async () => {
    const { impl, calls } = fakeFetch();
    const response = await handle(
      withOrigin("https://super-gongik.vercel.app.evil.example", "POST", {
        Authorization: "Bearer t",
      }),
      env,
      impl,
    );
    equal(response.status, 403);
    equal(calls.length, 0);
    equal(response.headers.get("Access-Control-Allow-Origin"), null);
  },
);

Deno.test("adds CORS headers to the allowed origin's result", async () => {
  const response = await handle(
    withOrigin(PROD, "POST", { Authorization: "Bearer t" }),
    env,
    fakeFetch().impl,
  );
  equal(response.status, 200);
  equal(response.headers.get("Access-Control-Allow-Origin"), PROD);
  equal(await response.json(), { deleted: true });
});

Deno.test(
  "uses ALLOWED_ORIGINS exactly and ignores wildcard entries",
  async () => {
    const staging = {
      ...env,
      ALLOWED_ORIGINS: "https://staging.example, https://*.vercel.app",
    };
    equal(
      (
        await handle(
          withOrigin("https://staging.example", "OPTIONS"),
          staging,
          fakeFetch().impl,
        )
      ).status,
      204,
    );
    equal(
      (await handle(withOrigin(PROD, "OPTIONS"), staging, fakeFetch().impl))
        .status,
      403,
    );
    equal(
      (
        await handle(
          withOrigin("https://x.vercel.app", "OPTIONS"),
          staging,
          fakeFetch().impl,
        )
      ).status,
      403,
    );
  },
);

Deno.test("native clients without Origin work as before", async () => {
  const response = await handle(
    post({ Authorization: "Bearer t" }),
    env,
    fakeFetch().impl,
  );
  equal(response.status, 200);
  equal(response.headers.get("Access-Control-Allow-Origin"), null);
});

Deno.test("an unreachable Auth API is a JSON 502, not a crash", async () => {
  const failing = (async () => {
    throw new TypeError("network down");
  }) as typeof fetch;
  const response = await handle(
    post({ Authorization: "Bearer t" }),
    env,
    failing,
  );
  equal(response.status, 502);
  equal(await response.json(), { error: "auth_unavailable" });
});
