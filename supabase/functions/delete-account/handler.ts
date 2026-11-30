/**
 * In-app account deletion (App Store guideline 5.1.1(v)); also called from
 * the web since OPERATION LIBERATION 02-A (SG-PRIV-02).
 *
 * The caller proves who they are with their own access token; the function
 * deletes exactly that user with the service-role key, which lives only in
 * the Edge Function environment. Deleting the auth user cascades every
 * cloud row (sync_accounts → sync_records, cloud_backups:
 * migrations 20260925012500/20260925014000). Nothing on any device is
 * touched.
 *
 * CORS: a browser may call only from an allow-listed exact origin
 * (`ALLOWED_ORIGINS`, comma-separated; default the production origin). No
 * wildcard and no credentials header: the token travels in Authorization.
 * Requests without an Origin header (native iOS) are unaffected.
 */
export type Env = {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ALLOWED_ORIGINS?: string;
};

export const DEFAULT_ALLOWED_ORIGINS = ["https://super-gongik.vercel.app"];

const JSON_HEADERS = { "Content-Type": "application/json" };

/** Exact origins only; wildcard, path or non-https (except localhost) dropped. */
export function allowedOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "")
    return [...DEFAULT_ALLOWED_ORIGINS];
  const result: string[] = [];
  for (const entry of raw.split(",")) {
    const value = entry.trim();
    if (!value || value.includes("*")) continue;
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      continue;
    }
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local))
      continue;
    if (
      url.username ||
      url.password ||
      (url.pathname !== "/" && url.pathname !== "")
    )
      continue;
    if (url.search || url.hash) continue;
    if (!result.includes(url.origin)) result.push(url.origin);
  }
  return result;
}

function corsHeaders(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function reply(
  status: number,
  body: Record<string, unknown>,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...extra },
  });
}

export async function handle(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const origin = request.headers.get("Origin");
  let cors: Record<string, string> = {};
  if (origin !== null) {
    if (!allowedOrigins(env.ALLOWED_ORIGINS).includes(origin)) {
      return reply(403, { error: "origin_not_allowed" }, { Vary: "Origin" });
    }
    cors = corsHeaders(origin);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
  }
  if (request.method !== "POST")
    return reply(405, { error: "method_not_allowed" }, cors);
  const authorization = request.headers.get("Authorization") ?? "";
  if (!/^Bearer \S+$/.test(authorization))
    return reply(401, { error: "missing_token" }, cors);

  try {
    // Who is calling? Ask Auth with the caller's own token.
    const userResponse = await fetchImpl(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization },
    });
    if (userResponse.status !== 200)
      return reply(401, { error: "invalid_token" }, cors);
    const user = (await userResponse.json()) as { id?: unknown };
    if (typeof user.id !== "string" || !/^[0-9a-f-]{36}$/i.test(user.id)) {
      return reply(401, { error: "invalid_token" }, cors);
    }

    // Delete exactly that user. The id never comes from the request body.
    const deletion = await fetchImpl(
      `${env.SUPABASE_URL}/auth/v1/admin/users/${user.id}`,
      {
        method: "DELETE",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        },
      },
    );
    if (deletion.status !== 200 && deletion.status !== 204) {
      return reply(502, { error: "delete_failed" }, cors);
    }
  } catch {
    return reply(502, { error: "auth_unavailable" }, cors);
  }
  return reply(200, { deleted: true }, cors);
}
