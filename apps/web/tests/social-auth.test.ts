import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_AUTH_REDIRECT_ORIGINS,
  SOCIAL_AUTH_OPTIONS,
  SocialSignInError,
  authRedirectURL,
  hasAuthReturnError,
  readAuthRedirectOrigins,
  socialProviderId,
  startSocialSignIn,
  trustedAuthRedirectURL,
  withoutAuthReturnError,
} from "../src/lib/sync/social-auth";

const { signInWithOAuth } = vi.hoisted(() => ({
  signInWithOAuth: vi.fn().mockResolvedValue({ error: null }),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { signInWithOAuth } }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("social auth requests", () => {
  it.each(["kakao", "google", "naver"] as const)(
    "returns %s to an allow-listed preview origin and only overrides Kakao scopes",
    async (provider) => {
      const origin = "https://super-gongik-test-club-paradiso.vercel.app";
      vi.stubGlobal("window", { location: { origin } });
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
      vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-test-key");
      vi.stubEnv("NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS", origin);

      await startSocialSignIn(provider);

      expect(signInWithOAuth).toHaveBeenCalledExactlyOnceWith({
        provider: socialProviderId(provider),
        options: {
          redirectTo: `${origin}/`,
          ...(provider === "kakao"
            ? { queryParams: { scope: "profile_nickname profile_image" } }
            : {}),
        },
      });
    },
  );
});

describe("social auth provider mapping", () => {
  it("uses built-in Supabase providers for Google and Kakao", () => {
    expect(socialProviderId("google")).toBe("google");
    expect(socialProviderId("kakao")).toBe("kakao");
  });

  it("uses the documented custom OIDC identifier for NAVER", () => {
    expect(socialProviderId("naver")).toBe("custom:naver");
  });

  it("keeps the three sign-in options in the intended UI order", () => {
    expect(SOCIAL_AUTH_OPTIONS.map((option) => option.id)).toEqual([
      "kakao",
      "google",
      "naver",
    ]);
  });
});

describe("returning from a sign-in that did not finish", () => {
  it("recognises GoTrue's error in the query (PKCE) and in the hash", () => {
    expect(
      hasAuthReturnError({
        search: "?error=access_denied&error_description=User+denied",
        hash: "",
      }),
    ).toBe(true);
    expect(
      hasAuthReturnError({ search: "", hash: "#error_description=denied" }),
    ).toBe(true);
  });

  it("ignores a successful return and ordinary addresses", () => {
    expect(hasAuthReturnError({ search: "?code=abc", hash: "" })).toBe(false);
    expect(hasAuthReturnError({ search: "?tab=calendar", hash: "" })).toBe(
      false,
    );
    expect(hasAuthReturnError({ search: "", hash: "" })).toBe(false);
  });

  it("removes only GoTrue's error parameters from the address", () => {
    expect(
      withoutAuthReturnError(
        "https://app.example/?tab=profile&error=access_denied&error_code=x&error_description=denied",
      ),
    ).toBe("/?tab=profile");
    expect(
      withoutAuthReturnError("https://app.example/#error=server_error"),
    ).toBe("/");
  });
});

// SG-AUTH-01 (OPERATION LIBERATION 02-A). The app only ever asks Supabase to
// return to an origin it was built to trust. This does not replace removing
// the wildcard from the hosted redirect allow-list (an attacker can start an
// authorize request without this app); it stops this build, served from an
// unexpected host, from starting sign-in against the production project.
describe("trusted auth redirect origins (SG-AUTH-01)", () => {
  it("defaults to the production origin and local development only", () => {
    expect(DEFAULT_AUTH_REDIRECT_ORIGINS).toEqual([
      "https://super-gongik.vercel.app",
      "http://localhost:3000",
    ]);
    expect(readAuthRedirectOrigins(undefined)).toEqual(
      DEFAULT_AUTH_REDIRECT_ORIGINS,
    );
    expect(readAuthRedirectOrigins("  ")).toEqual(
      DEFAULT_AUTH_REDIRECT_ORIGINS,
    );
  });

  it("returns the trailing-slash URL for an allowed origin", () => {
    const allowed = readAuthRedirectOrigins(undefined);
    expect(
      trustedAuthRedirectURL("https://super-gongik.vercel.app", allowed),
    ).toBe("https://super-gongik.vercel.app/");
    expect(trustedAuthRedirectURL("http://localhost:3000", allowed)).toBe(
      "http://localhost:3000/",
    );
    expect(authRedirectURL("https://super-gongik.vercel.app/")).toBe(
      "https://super-gongik.vercel.app/",
    );
  });

  it.each([
    ["a look-alike preview host", "https://evil-club-paradiso.vercel.app"],
    [
      "an unlisted preview of this project",
      "https://super-gongik-abc123-club-paradiso.vercel.app",
    ],
    ["a suffix attack", "https://super-gongik.vercel.app.evil.example"],
    ["a different scheme", "http://super-gongik.vercel.app"],
    ["a different port", "http://localhost:3001"],
    ["userinfo in the origin", "https://user@super-gongik.vercel.app"],
    ["an opaque origin", "null"],
    ["garbage", "not a url"],
  ])("refuses %s", (_name, origin) => {
    expect(
      trustedAuthRedirectURL(origin, readAuthRedirectOrigins(undefined)),
    ).toBeNull();
  });

  it("uses an explicit allow-list exactly, case-insensitively for the host", () => {
    const allowed = readAuthRedirectOrigins(
      "https://super-gongik.vercel.app, https://staging.supergongik.example ",
    );
    expect(allowed).toEqual([
      "https://super-gongik.vercel.app",
      "https://staging.supergongik.example",
    ]);
    expect(
      trustedAuthRedirectURL("https://STAGING.supergongik.example", allowed),
    ).toBe("https://staging.supergongik.example/");
    expect(trustedAuthRedirectURL("http://localhost:3000", allowed)).toBeNull();
  });

  it("drops invalid or wildcard entries instead of trusting them", () => {
    expect(
      readAuthRedirectOrigins(
        "https://*-club-paradiso.vercel.app, ftp://x.example, https://ok.example/path, https://ok.example",
      ),
    ).toEqual(["https://ok.example"]);
    // Only invalid entries: nothing is trusted rather than everything.
    expect(readAuthRedirectOrigins("https://*.vercel.app")).toEqual([]);
  });

  it("does not start sign-in from an untrusted origin", async () => {
    vi.stubGlobal("window", {
      location: { origin: "https://evil-club-paradiso.vercel.app" },
    });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-test-key");
    await expect(startSocialSignIn("kakao")).rejects.toMatchObject({
      kind: "UNTRUSTED_ORIGIN",
    });
    await expect(startSocialSignIn("google")).rejects.toBeInstanceOf(
      SocialSignInError,
    );
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });

  it("starts sign-in from the production origin with the default list", async () => {
    vi.stubGlobal("window", {
      location: { origin: "https://super-gongik.vercel.app" },
    });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-test-key");
    await startSocialSignIn("google");
    expect(signInWithOAuth).toHaveBeenCalledExactlyOnceWith({
      provider: "google",
      options: { redirectTo: "https://super-gongik.vercel.app/" },
    });
  });
});

describe("build-time validation of NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS", () => {
  it("accepts exact origins and rejects a wildcard or a path", async () => {
    const { validateEnvironment } = await import("../src/env");
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS:
          "https://super-gongik.vercel.app,http://localhost:3000",
      }),
    ).not.toThrow();
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS: "https://*-club-paradiso.vercel.app",
      }),
    ).toThrow(/exact origins/);
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS:
          "https://super-gongik.vercel.app/auth",
      }),
    ).toThrow(/exact origins/);
  });
});

describe("failed OAuth completion", () => {
  it.each([
    ["?error=access_denied&error_code=otp_expired", ""],
    [
      "?error=invalid_request&error_description=PKCE+code+verifier+not+found",
      "",
    ],
    [
      "",
      "#error=server_error&error_description=Unable+to+exchange+external+code",
    ],
  ])("recognises %s%s as an unfinished sign-in", (search, hash) => {
    expect(hasAuthReturnError({ search, hash })).toBe(true);
  });

  it("keeps unrelated parameters when clearing the error", () => {
    expect(
      withoutAuthReturnError(
        "https://super-gongik.vercel.app/?tab=profile&error=access_denied&error_description=x",
      ),
    ).toBe("/?tab=profile");
  });
});
