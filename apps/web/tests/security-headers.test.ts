import { describe, expect, it } from "vitest";

import {
  buildContentSecurityPolicy,
  securityHeaders,
  supabaseOrigin,
} from "@/security-headers";

function directives(policy: string) {
  return new Map(
    policy.split("; ").map((part) => {
      const [name, ...values] = part.split(" ");
      return [name!, values];
    }),
  );
}

describe("content security policy", () => {
  it("local-only build: no backend origin at all", () => {
    const csp = directives(buildContentSecurityPolicy({}));
    expect(csp.get("connect-src")).toEqual([
      "'self'",
      "https://cdn.jsdelivr.net",
    ]);
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'self'"]);
    expect(csp.get("form-action")).toEqual(["'self'"]);
    expect(csp.get("script-src")).not.toContain("'unsafe-eval'");
  });

  it("cloud build: only the configured Supabase origin", () => {
    const csp = directives(
      buildContentSecurityPolicy({
        supabaseUrl: "https://abcd.supabase.co/rest/v1",
      }),
    );
    expect(csp.get("connect-src")).toContain("https://abcd.supabase.co");
    expect(csp.get("connect-src")!.join(" ")).not.toMatch(/\*/);
  });

  it("development only: eval for React Refresh and the HMR socket", () => {
    const csp = directives(buildContentSecurityPolicy({ development: true }));
    expect(csp.get("script-src")).toContain("'unsafe-eval'");
    expect(csp.get("connect-src")).toContain("ws:");
  });

  it("rejects unusable Supabase URLs instead of widening the policy", () => {
    expect(supabaseOrigin("javascript:alert(1)")).toBeNull();
    expect(supabaseOrigin("not a url")).toBeNull();
    expect(supabaseOrigin(undefined)).toBeNull();
  });

  it("sends the hardening headers on every route", () => {
    const keys = securityHeaders({}).map((header) => header.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "Content-Security-Policy",
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Cross-Origin-Opener-Policy",
      ]),
    );
  });
});
