import { readCloudConfig } from "./cloud-config";

export type SocialAuthProvider = "google" | "kakao" | "naver";

export const SOCIAL_AUTH_OPTIONS: ReadonlyArray<{
  id: SocialAuthProvider;
  label: string;
  pendingLabel: string;
}> = [
  {
    id: "kakao",
    label: "카카오로 계속하기",
    pendingLabel: "카카오 연결 중…",
  },
  {
    id: "google",
    label: "Google로 계속하기",
    pendingLabel: "Google 연결 중…",
  },
  {
    id: "naver",
    label: "NAVER로 계속하기",
    pendingLabel: "NAVER 연결 중…",
  },
];

const PROVIDER_IDS: Record<SocialAuthProvider, string> = {
  google: "google",
  kakao: "kakao",
  naver: "custom:naver",
};

export type SocialSignInErrorKind =
  "UNCONFIGURED" | "NETWORK" | "PROVIDER" | "UNTRUSTED_ORIGIN";

export class SocialSignInError extends Error {
  constructor(readonly kind: SocialSignInErrorKind) {
    super(kind);
    this.name = "SocialSignInError";
  }
}

export function socialProviderId(provider: SocialAuthProvider): string {
  return PROVIDER_IDS[provider];
}

/**
 * Sign-in methods that work on the hosted project. NAVER needs the
 * `custom:naver` provider and the email code needs custom SMTP (the built-in
 * sender reaches organization members only), so both stay hidden until the
 * build says otherwise — the same rule as the iOS SG_SIGN_IN_* settings.
 */
export type SignInFlags = { email: boolean; naver: boolean };

export function readSignInFlags(): SignInFlags {
  return {
    email: process.env.NEXT_PUBLIC_SIGN_IN_EMAIL === "true",
    naver: process.env.NEXT_PUBLIC_SIGN_IN_NAVER === "true",
  };
}

export function enabledSocialOptions(flags: SignInFlags) {
  return SOCIAL_AUTH_OPTIONS.filter(
    (option) => option.id !== "naver" || flags.naver,
  );
}

/**
 * Where Supabase sends the browser back. The trailing slash matters: the
 * allow-list patterns end in `/**`, which matches `origin/` but not a bare
 * origin, and an unmatched preview origin silently falls back to the
 * production Site URL.
 */
export function authRedirectURL(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/`;
}

/**
 * Origins this build may send to Supabase as the OAuth / magic-link return
 * address (SG-AUTH-01). Without `NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS` only the
 * production origin and local development qualify; a deployment on any other
 * host (including an unlisted `*.vercel.app` preview) does not start sign-in.
 *
 * This is the app's half. The hosted Supabase redirect allow-list must also
 * list exact owned origins: an attacker can start an authorize request
 * without this app (docs/AUTH_REDIRECTS.md).
 */
export const DEFAULT_AUTH_REDIRECT_ORIGINS: readonly string[] = [
  "https://super-gongik.vercel.app",
  "http://localhost:3000",
];

/** A canonical origin (scheme://host[:port]) or null for anything else. */
function canonicalOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes("*")) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    return null;
  }
  if (url.username || url.password) return null;
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
    return null;
  }
  return url.origin;
}

/**
 * `NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS`: comma-separated exact origins. Invalid
 * or wildcard entries are dropped, never widened; a list of only invalid
 * entries trusts nothing.
 */
export function readAuthRedirectOrigins(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") {
    return [...DEFAULT_AUTH_REDIRECT_ORIGINS];
  }
  const origins = raw
    .split(",")
    .map((entry) => canonicalOrigin(entry))
    .filter((entry): entry is string => entry !== null);
  return [...new Set(origins)];
}

/** The return URL for `origin`, or null when this build does not trust it. */
export function trustedAuthRedirectURL(
  origin: string,
  allowed: readonly string[],
): string | null {
  const canonical = canonicalOrigin(origin);
  if (!canonical || !allowed.includes(canonical)) return null;
  return authRedirectURL(canonical);
}

export function currentAuthRedirectURL(): string | null {
  if (typeof window === "undefined") return null;
  return trustedAuthRedirectURL(
    window.location.origin,
    readAuthRedirectOrigins(process.env.NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS),
  );
}

/** GoTrue came back with ?error=… or #error=… instead of a code. */
export function hasAuthReturnError(location: {
  search: string;
  hash: string;
}): boolean {
  return /[?&#]error(_description)?=/.test(location.search + location.hash);
}

/** The same URL without GoTrue's error parameters (for history.replaceState). */
export function withoutAuthReturnError(href: string): string {
  const url = new URL(href);
  for (const key of ["error", "error_code", "error_description"]) {
    url.searchParams.delete(key);
  }
  if (/error/.test(url.hash)) url.hash = "";
  return url.pathname + url.search + url.hash;
}

/**
 * Starts a Supabase OAuth/OIDC redirect without loading the cloud-sync
 * controller first. Guest mode therefore stays network-free until the user
 * explicitly presses a sign-in button.
 *
 * Google and Kakao are built-in Supabase providers. NAVER is configured in
 * Supabase as the custom OIDC provider `custom:naver`.
 */
export async function startSocialSignIn(
  provider: SocialAuthProvider,
): Promise<void> {
  const config = readCloudConfig();
  if (!config || typeof window === "undefined") {
    throw new SocialSignInError("UNCONFIGURED");
  }
  const redirectTo = currentAuthRedirectURL();
  if (!redirectTo) {
    throw new SocialSignInError("UNTRUSTED_ORIGIN");
  }

  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
    },
  });

  const providerId = socialProviderId(provider) as Parameters<
    typeof client.auth.signInWithOAuth
  >[0]["provider"];

  const { error } = await client.auth.signInWithOAuth({
    provider: providerId,
    options: {
      redirectTo,
      // Supabase's Kakao defaults include account_email even when email is
      // optional. Override the provider scope for non-Biz Kakao apps.
      ...(provider === "kakao"
        ? { queryParams: { scope: "profile_nickname profile_image" } }
        : {}),
    },
  });

  if (!error) return;
  if (error.status === 0 || error.status === undefined) {
    throw new SocialSignInError("NETWORK");
  }
  throw new SocialSignInError("PROVIDER");
}
