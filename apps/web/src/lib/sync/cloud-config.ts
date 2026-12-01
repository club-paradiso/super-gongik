/**
 * Public cloud-sync configuration, inlined at build time. Both values are
 * public client configuration (the Supabase URL and anon/publishable key);
 * access control is enforced by Row Level Security on the server.
 */
export type CloudConfig = { url: string; anonKey: string };

export function readCloudConfig(): CloudConfig | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  return url && anonKey ? { url, anonKey } : null;
}

/**
 * Whether cloud sync may run (SG-PRIV-01, OPERATION LIBERATION 02-A).
 *
 * OFF: no credentials, or `NEXT_PUBLIC_CLOUD_SYNC=off`; local-only, no network.
 * RESTRICTED: credentials exist but `NEXT_PUBLIC_CLOUD_SYNC` is not
 *   `enabled`. Sign-in works so people can see, download or delete their
 *   cloud data and delete their account; nothing is uploaded or synced.
 * ENABLED: credentials and `NEXT_PUBLIC_CLOUD_SYNC=enabled`.
 *
 * Credentials alone never enable sync: turning it on is an explicit,
 * reviewable switch (docs/CLOUD_SYNC.md, issue #29).
 */
export type CloudActivationSetting = "OFF" | "RESTRICTED" | "ENABLED";

export function readCloudActivation(
  env: Record<string, string | undefined> = {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_CLOUD_SYNC: process.env.NEXT_PUBLIC_CLOUD_SYNC,
  },
): CloudActivationSetting {
  const configured = Boolean(
    env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim(),
  );
  const flag = env.NEXT_PUBLIC_CLOUD_SYNC?.trim().toLowerCase() ?? "";
  if (!configured || flag === "off") return "OFF";
  return flag === "enabled" ? "ENABLED" : "RESTRICTED";
}

/** supabase-js's default session storage key for a project URL. */
export function sessionStorageKey(url: string): string {
  return `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
}

/**
 * True when this device may hold a session: one was stored before, or the
 * page is returning from a sign-in link. Pure local check — no network.
 */
export function mayHaveSession(
  config: CloudConfig,
  storage: Pick<Storage, "getItem">,
  location: { search: string; hash: string },
): boolean {
  try {
    if (storage.getItem(sessionStorageKey(config.url)) !== null) return true;
  } catch {
    return false;
  }
  return (
    /[?&]code=/.test(location.search) ||
    /access_token=|error_description=/.test(location.hash)
  );
}

/**
 * Whether to show any sign-in or sync UI. Only when sync is ENABLED: a
 * paused cloud must not be advertised (people read a login button as a
 * working feature). Someone already signed in keeps the panel so they can
 * still download or delete their cloud data and sign out.
 */
export function showCloudUi(
  activation: CloudActivationSetting,
  hasSession: boolean,
): boolean {
  return activation === "ENABLED" || hasSession;
}
