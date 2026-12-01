# Privacy disclosure: owner review checklist (02A-03)

`apps/web/src/app/privacy/page.tsx` (web `/privacy`, linked from iOS 내 정보 →
정보) is a **draft**. It shows a draft banner on purpose. It describes only
behaviour that was verified in the code and the hosted project on 2026-11-30.
Do not present it as the final 개인정보 처리방침 until every item below is
done.

## Must be filled in by the operator

- [ ] 개인정보 처리자 (operator) name, and 개인정보 보호책임자 name and contact.
- [ ] How users request access, correction or deletion, and the response time.
- [ ] Retention periods:
  - cloud account and synced records after the last sign-in;
  - cloud backups (the app keeps the newest 10);
  - Supabase Auth logs;
  - Vercel request logs.
- [ ] Contact channel for privacy questions.

## Needs a legal review (not an engineering decision)

- [ ] Legal basis for processing (개인정보 보호법) and whether consent wording is
      required at sign-in or at sync enablement.
- [ ] Whether 병가 records count as sensitive information (민감정보) and what
      follows from that.
- [ ] Cross-border transfer. The cases to judge:
  - Vercel hosting and CDN;
  - cdn.jsdelivr.net (OCR program and language data downloads);
  - Kakao or Google sign-in;
  - Supabase. The project region is Seoul, ap-northeast-2; check where the
    company itself processes data.
- [ ] Users under 14.
- [ ] Notification duty when the policy changes.

## Verified facts the page relies on (re-check if code changes)

| Statement                                                          | Where it comes from                                                                                                                      |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Guest data stays on the device; no request                         | `packages/app-model/src/sync/cloud-controller.ts` `start()`; `cloud-controller.test.ts` ("guest mode loads no SDK and makes no request") |
| File import is parsed on the device                                | `apps/web/src/lib/file-import-adapters.ts`                                                                                               |
| OCR downloads its program and language data from cdn.jsdelivr.net  | tesseract.js 7 defaults; `file-import-adapters.ts:501-511` (SG-SEC-03; self-hosting is a 02-B item)                                      |
| Kakao scope `profile_nickname profile_image`                       | `apps/web/src/lib/sync/social-auth.ts`, iOS `SupabaseAuth.swift`                                                                         |
| Synced data = all records incl. 병가 and notes; backups, newest 10 | `supabase/migrations/20260924000000_cloud_sync.sql`                                                                                      |
| Supabase region ap-northeast-2                                     | hosted project metadata (read-only check, 2026-11-30)                                                                                    |
| Not end-to-end encrypted                                           | `docs/CLOUD_SYNC.md` §10                                                                                                                 |
| No analytics, ad or tracking SDK                                   | dependency scan (Directive 01); iOS manifests `NSPrivacyTracking = false`                                                                |
| Three deletion paths                                               | 기기 데이터 초기화 (profile tab), 클라우드 데이터 삭제, 계정 삭제 (web since 02A-03, iOS)                                                |

## Web account deletion: deployment step (owner)

The web calls the `delete-account` Edge Function from the browser. The version
deployed on 2026-11-30 (v1) has **no CORS handling**. Until the updated
function is deployed, a browser request fails, and the web shows "삭제 요청을
보내지 못했어요. 계정은 그대로예요." Nothing is reported as deleted.

1. Deploy the function:
   `supabase functions deploy delete-account --project-ref <ref>`.
2. Set the allowed origins:
   `supabase secrets set ALLOWED_ORIGINS=https://super-gongik.vercel.app --project-ref <ref>`.
   Add a staging origin there, not in production.
3. Check that the gateway lets the CORS preflight (OPTIONS, no token) reach
   the function while `verify_jwt` is on. If it does not, deploy with
   `--no-verify-jwt`. The function checks the token itself
   (`/auth/v1/user`).
4. Verify with a disposable account: sign in on the web, delete the account,
   and confirm the user and its rows are gone (Supabase dashboard).
