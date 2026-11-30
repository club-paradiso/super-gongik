# Auth redirect allow-list (SG-AUTH-01)

Status: **owner action required**. The app-side check (below) ships in code. The
hosted Supabase setting can only be changed by the owner and has not been
changed.

## The weakness

Issue #29 (comment of 2026-09-25) records these Supabase Auth redirect URLs on
the single project that production also uses:

- `http://localhost:3000/**`
- `https://*-club-paradiso.vercel.app/**`

In Supabase redirect patterns, `*` matches any run of characters except `.`
and `/`. So `https://<anything>-club-paradiso.vercel.app/` is accepted as a
return address.

| Question                                      | Answer                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is the wildcard still configured?             | **Unverified.** The tools available to the audit cannot read hosted Auth URL settings. The last record is the issue #29 comment.                                                                                                                                                                                                                                                              |
| Can someone outside the team get such a host? | **Unverified.** It depends on whether another Vercel account can claim or alias a `*-club-paradiso.vercel.app` name.                                                                                                                                                                                                                                                                          |
| Was the attack reproduced?                    | **No.** No authorize request was sent to the hosted project.                                                                                                                                                                                                                                                                                                                                  |
| What would it allow if exploitable?           | An attacker starts `/auth/v1/authorize?provider=kakao&redirect_to=https://evil-club-paradiso.vercel.app/` with their own PKCE challenge. If the victim is already signed in to Kakao or Google, the round trip is silent and the code reaches the attacker's page. PKCE does not help because the attacker started the flow. The result is access to the victim's synced records and backups. |

## What the app does now

`apps/web/src/lib/sync/social-auth.ts` only sends a return address that the
build trusts:

- `NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS` lists exact origins, comma-separated.
- If it is unset, only `https://super-gongik.vercel.app` and
  `http://localhost:3000` are trusted.
- Wildcards, paths, credentials and non-https origins are dropped, and the
  build refuses them (`apps/web/src/env.ts`).
- On any other origin, social sign-in does not start. The user sees "이 주소에서는
  로그인할 수 없어요. 슈퍼공익 공식 주소에서 다시 시도해 주세요."
- The email link uses no return address at all on an untrusted origin, so
  Supabase falls back to the Site URL. The numeric code still works.

This protects against **this app** being served from an unexpected host. It
cannot stop an attacker who builds the authorize URL by hand. Only the hosted
allow-list can do that.

Behaviour change: a Vercel preview deployment can no longer start sign-in
unless its exact origin is in `NEXT_PUBLIC_AUTH_REDIRECT_ORIGINS` for that
preview. Previews should use a separate staging Supabase project (see below).

## Owner actions (not applied)

### 1. Supabase project (production): Authentication → URL Configuration

- **Site URL:** `https://super-gongik.vercel.app` (unchanged).
- **Redirect URLs.** The target list is:
  - `https://super-gongik.vercel.app/**`
  - `app.supergongik.ios://auth-callback` (native iOS, `docs/ios/AUTH.md`)
- **Remove:** `https://*-club-paradiso.vercel.app/**`.
- **Remove (recommended):** `http://localhost:3000/**`. Local development
  should use the staging project.
- **Affected providers:** Kakao, Google (and NAVER or email if enabled later).
  The production web origin and iOS keep working.
- **Preview builds:** point Vercel **Preview** `NEXT_PUBLIC_SUPABASE_URL` and
  `NEXT_PUBLIC_SUPABASE_ANON_KEY` at a separate staging project, whose
  allow-list may contain preview origins. Alternatively, put previews on an
  owned custom domain and list those exact origins.

### 2. Verification (disposable accounts only)

1. Sign in with Kakao on `https://super-gongik.vercel.app`: it must return
   signed in.
2. Open
   `https://<ref>.supabase.co/auth/v1/authorize?provider=google&redirect_to=https://example-club-paradiso.vercel.app/`.
   Supabase must redirect to the Site URL, not to that host.
3. Sign in on iOS (Kakao). The callback must reach the app.

### 3. Rollback

Re-add the removed entry in the same dashboard screen. No code change or
deployment is needed. The app-side check stays.

### 4. Keep it reviewable

Record the final allow-list here (no secrets). Consider `supabase/config.toml`
plus a read-only drift check once a staging project exists (SG-SEC-06).
