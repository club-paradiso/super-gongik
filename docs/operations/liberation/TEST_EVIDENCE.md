# Test evidence

실행한 것만 적는다. "계획"은 여기 쓰지 않는다. 환경: Linux 컨테이너, Node 22.23.5, pnpm 11.22.0, Playwright 1.63.0 (Chromium만 설치됨), 2026-11-30.

## E-00 Phase 0 기준선 (main `15567150`, 변경 전)

| 명령                                                                | 결과                                                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `pnpm install --frozen-lockfile`                                    | 성공                                                                                       |
| `pnpm lint`                                                         | 0                                                                                          |
| `pnpm format:check`                                                 | 0                                                                                          |
| `pnpm typecheck`                                                    | 0                                                                                          |
| `pnpm test`                                                         | domain 331, importer 119, rules 175, native-core 55, web 214 통과 + 8 skip (합계 894 통과) |
| `pnpm build`                                                        | 0 (Next.js 16.3.3 Turbopack, 정적 라우트 4개)                                              |
| `pnpm --filter @super-gongik/native-core build:ios` 후 `git status` | 변경 없음 → `sg-core.js` 드리프트 없음                                                     |

web의 skip 8개는 `supabase-transport.integration.test.ts`(PostgREST 바이너리 필요, CI `database` 잡에서 실행).

## E-01 CI 상태 (2026-11-30 12:2x UTC 조회)

- main `1556715` 실행 46415798456: `pending`, 잡 0개.
- 같은 `ci-main` 그룹의 이전 main 실행 46374983779: ubuntu 잡 3개 성공, iOS 잡 4개 `queued`/진행.
- 병합 완료된 02-B 브랜치 실행 14개 + `sync-lineage` 1개가 `queued`/`in_progress`(macOS 잡 대기).
- 브랜치 보호 없음(`branches/main/protection` 404), 공개 레포.

## E-02 LIB-PWA-01 재현 (수정 전 워커)

스크립트: 세션 스크래치패드 `repro-baseline.cjs` (Chromium persistent context, 프록시 경유).

1. 온라인 첫 방문 → 온보딩 완료 → 서비스워커 캐시 내용: `/`, 매니페스트, 아이콘 4개, 글꼴 1개. **JS/CSS 청크 0개.**
2. 브라우저 종료 → 프록시 `down`(연결 차단) + 컨텍스트 offline → 재실행.
3. 결과: `.hero` 미표시. 실패 요청 11건(`/_next/static/chunks/*.css|js`). 화면: 스타일 없는 "기기에 저장된 기록을 불러오는 중…" 정지.

대조 관찰: 프록시 차단 없이 Playwright `offline`만 켜면 같은 결함 워커가 **통과**함 → LIB-PWA-06.

## E-03 단위 테스트 (수정 후)

`apps/web/tests/service-worker.test.ts` 16개, `pwa-update.test.ts` 9개, `pwa-install.test.ts` 4개 → 29개 통과. 전체 web: 27 파일, 239 통과 + 8 skip.

검증 내용: 원자적 사전 캐시(파일 하나 500 → 설치 실패·캐시 잔존 없음), 리다이렉트 응답 거부, 다른 배포 HTML 거부, 첫 설치만 즉시 활성, 이전 버전 파일 재사용(다운로드 0), 현재+직전 버전만 유지, 런타임 캐시 정리, 네트워크 0에서 `/`·`/?code=`·`/privacy`·청크 제공, 새 배포 HTML보다 같은 빌드 HTML 우선, `?dpl=` 무시 매칭, 오류 응답 미저장, 교차 출처·POST·Range·RSC 미개입, 미지 페이지 오프라인 안내(503). 업데이트: 탭 전 무동작, 편집 중 적용 거부, 첫 설치 무새로고침, 다른 탭 전환 시 편집 중이면 대기, 15분 간격 확인.

## E-04 브라우저 게이트 (수정 후, Chromium, 로컬)

`scripts/release-gate-offline.cjs` + `scripts/sw-version-proxy.cjs`, 실제 연결 차단.

```
PASS    chromium offline-cold-start
          - online first visit (worker 96fe4801b2f22e66, 22 assets)
          - offline cold start shows the saved profile
          - record created offline survives an offline reload
          - record survives a second offline cold start
          - record still present after the network returns
PASS    chromium update
          - new version waits while an editor is open
          - accepted update reloads into the new version (96fe4801b2f22e66 → 96fe4801b2f22e66-next1)
```

기존 게이트 회귀: `release-gate-webkit.cjs`를 `RELEASE_GATE_BROWSER=chromium`으로 실행 → 5개 뷰포트(320~430) 통과. `release-gate-horizon.cjs`는 WebKit 전용이라 로컬 실행 불가(E-07) → CI.

## E-05 설치

`pwa-install.test.ts`: iPhone Safari·iPadOS 데스크톱 모드·iOS Chrome·카카오톡 인앱·Android Chrome(프롬프트 유무)·설치 모드 판별. 매니페스트 `id: "/"` (기존 브라우저 기본값과 동일). maskable 아이콘 512px: 원형 80% 세이프존 미리보기 확인.

## E-06 아키텍처 관찰

`grep -rhoE 'from "@/lib/[^"]+"' packages/native-core/src | sort -u | wc -l` → 13 (4개 파일).

## E-07 환경 제약

`playwright install webkit` → `cdn.playwright.dev`, `playwright.download.prss.microsoft.com` 403(네트워크 정책). WebKit 결과는 CI `webkit` 잡에서만 얻는다.
