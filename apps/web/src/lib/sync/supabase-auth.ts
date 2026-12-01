import {
  CloudAuthError,
  type CloudAuth,
  type CloudSession,
} from "@super-gongik/app-model/sync/cloud-controller";
import type { CloudConfig } from "./cloud-config";
import { createSupabaseTransport } from "@super-gongik/app-model/sync/supabase-transport";
import { currentAuthRedirectURL } from "./social-auth";

/**
 * Supabase Auth with a one-time email code (or the magic link in the same
 * email). Loaded with a dynamic import, so guests never download the SDK.
 */
export async function loadSupabaseAuth(
  config: CloudConfig,
): Promise<CloudAuth> {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
    },
  });

  const toSession = (
    user: { id: string; email?: string | null } | null | undefined,
  ): CloudSession | null =>
    user ? { userId: user.id, email: user.email ?? null } : null;

  const authError = (error: { status?: number; code?: string } | null) => {
    if (!error) return new CloudAuthError("UNKNOWN");
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return new CloudAuthError("RATE_LIMITED");
    }
    if (
      error.code === "otp_expired" ||
      error.code === "invalid_credentials" ||
      error.status === 403
    ) {
      return new CloudAuthError("INVALID_CODE");
    }
    if (
      error.code === "validation_failed" ||
      error.code === "email_address_invalid"
    ) {
      return new CloudAuthError("INVALID_EMAIL");
    }
    if (error.status === 0 || error.status === undefined) {
      return new CloudAuthError("NETWORK");
    }
    return new CloudAuthError("UNKNOWN");
  };

  return {
    async getSession() {
      const { data } = await client.auth.getSession();
      return toSession(data.session?.user);
    },
    onChange(listener) {
      const { data } = client.auth.onAuthStateChange((_event, session) => {
        // Defer: calling Supabase from inside this callback can deadlock.
        setTimeout(() => listener(toSession(session?.user)), 0);
      });
      return () => data.subscription.unsubscribe();
    },
    async sendCode(email) {
      const { error } = await client.auth.signInWithOtp({
        email,
        options: {
          shouldCreateUser: true,
          // An untrusted origin is never sent; Supabase then uses its Site
          // URL. The numeric code works either way (SG-AUTH-01).
          emailRedirectTo: currentAuthRedirectURL() ?? undefined,
        },
      });
      if (error) throw authError(error);
    },
    async verifyCode(email, code) {
      const { data, error } = await client.auth.verifyOtp({
        email,
        token: code,
        type: "email",
      });
      const session = toSession(data.user);
      if (error || !session) throw authError(error);
      return session;
    },
    async signOut() {
      // This device only; other devices stay signed in.
      await client.auth.signOut({ scope: "local" });
    },
    async deleteAccount() {
      // supabase-js sends the session's access token; the function deletes
      // exactly that user (supabase/functions/delete-account). It answers a
      // browser only from an allow-listed origin (CORS).
      const { data, error } = await client.functions.invoke<{
        deleted?: boolean;
      }>("delete-account", { method: "POST", body: {} });
      if (!error && data?.deleted === true) return "DELETED";
      const name = (error as { name?: string } | null)?.name ?? "";
      return name === "FunctionsHttpError" ? "SERVER" : "NETWORK";
    },
    transport: (userId) =>
      createSupabaseTransport(client, {
        identity: {
          userId,
          // Local read of the shared session; no network request.
          session: async () => {
            const { data } = await client.auth.getSession();
            const session = data.session;
            return session
              ? { userId: session.user.id, accessToken: session.access_token }
              : null;
          },
        },
      }),
  };
}
