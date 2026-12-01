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

## E-08 WebKit (CI `webkit` 잡, PR #116)

| 커밋                              | Chromium 콜드스타트 | Chromium 업데이트                                         | WebKit 콜드스타트                                                                        | WebKit 업데이트 |
| --------------------------------- | ------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------- |
| `dab23e4`                         | PASS                | FAIL (닫힘 직후 버튼 상태를 한 번만 측정 — 게이트 타이밍) | FAIL `precache not ready`                                                                | PASS            |
| `24eb609` (ignoreVary, 대기 보정) | PASS                | PASS                                                      | FAIL `{"ready":false,"assets":0}`                                                        | PASS            |
| `283916b` (진단)                  | PASS                | PASS                                                      | FAIL `{"stored":0,"install":"precached","caches":["sg-precache-…","sg-runtime-assets"]}` | PASS            |

`283916b` 진단: 설치는 끝났고 캐시도 있지만 항목 0개. 다음 커밋은 순차 쓰기 + 설치 전 읽기 검증(`5a7a885`), 페이지 쪽 Cache Storage 보고(`6e8d6a1`).

## E-09 성능 (`apps/web/tests/perf`, `npx vitest bench --run tests/perf`)

같은 합성 데이터(연가·병가·지각·조퇴·외출 혼합, 300건 실제 명령으로 생성 후 스키마 검증 복제), 이 컨테이너(데스크톱급 CPU). 평균(ms):

| 레코드 | 투영(전) | 투영(후) | 로드(JSON+스키마) | 저장(stringify) | 기록 1건 추가 |
| ------ | -------- | -------- | ----------------- | --------------- | ------------- |
| 0      | 0.010    | 0.010    | 0.008             | 0.002           | 0.008         |
| 100    | 0.69     | 0.11     | 0.54              | 0.07            | 0.034         |
| 1,000  | 51.9     | 1.86     | 4.96              | 0.96            | 0.27          |
| 5,000  | 1,264    | 32.8     | 26.4              | 4.8             | 1.43          |

구성 분해(1,000건, 전): 연가 원장 56.7ms, 나머지(진행률·부여·보수·근무일)는 μs 단위. 동치 테스트 `packages/domain/tests/leave-overlaps.test.ts`(무작위 10세트 + 3,000건), 변이 2종(정렬 제거, 종료 조건 변경) 모두 검출. 실기기 측정은 하지 않았다.

## E-10 CSP (`scripts/release-gate-csp.cjs`, 로컬 Chromium)

헤더: `default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; … connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self' blob:; … frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`. 첫 실행 위반 1건(zod 4 JIT 탐지 `Function("")`) → `z.config({ jitless: true })` 후 0건. 파서 결과: CSV·XLSX 미리보기, HWPX·HWP·PDF(공개 기관 문서) "개인 복무기록 표를 찾지 못함"(규정 문서를 기록으로 만들지 않음). OCR은 미실행.

## E-11 정책 (`packages/rules/tests/not-autocalculable.test.ts`)

수정 전 코드로 실행: 10개 중 8개 실패(2027 계산 금지 번들의 표식 금액 7,777,777원이 기본 보수로 계산됨). 수정 후 10개 통과. 2027 기준 재확인(korean-law MCP `get_annexes`, 공무원보수규정 별표 13, 기준일 2027-01-01): MST 288433, "<개정 2026. 1. 2.>", 병장 1,500,000원 — 2027 개정 공포 없음 → `PUBLICATION_UNVERIFIED` 유지.

## E-12 접근성 (`scripts/release-gate-a11y.cjs`, axe-core 4.13.0, 로컬 Chromium)

태그 wcag2a·2aa·21a·21aa·22aa. 온보딩·홈·캘린더·기록 편집·급여·내 정보·/privacy × 라이트·다크 = 14개 감사, 위반 0. 편집 시트를 열자마자 측정하면 대비 위반 6건(페이드 인 중 혼합색) → 전환 종료 후 0건. 자동 감사는 WCAG 적합성 주장이 아니다.

## E-13 WebKit 원인 확정 (로컬 Playwright 1.55 WebKit, 환경 `super-gongik`에서 설치)

Cache Storage 왕복(앱과 무관, 같은 출처 페이지에서 `caches.open → put → match`):

| 컨텍스트                    | 127.0.0.1          | localhost          |
| --------------------------- | ------------------ | ------------------ |
| `browser.newContext()`      | `ok` (항목 1)      | `ok` (항목 1)      |
| `launchPersistentContext()` | `missing` (항목 0) | `missing` (항목 0) |

추가 관찰: WebKit에서 `context.setOffline(true)` 상태의 탐색은 워커가 답할 수 있어도 "WebKit encountered an internal error"로 실패. 에뮬레이션 없이 프록시 차단만 하면 워커가 앱을 제공. `page.reload()`는 워커를 우회(네트워크로 감). 프록시가 연결을 받은 뒤 끊는 방식에서는 5회 중 2~3회 워커가 응답 불능(SG_STATUS 무응답, 페이지는 로딩 화면). 포트를 닫아 연결 거부로 바꾼 뒤:

```
run 1..5  webkit offline-cold-start PASS | webkit update PASS
run 1..2  chromium offline-cold-start PASS | chromium update PASS
```

LIB-PWA-09 확인: Chromium 첫 방문에서 워커 장악 전 받은 파일 + 글꼴 89개가 보존됨(`files kept`). 그 전 WebKit 실행에서는 오프라인 첫 화면에서 글꼴 조각 2개가 로드 실패로 보고됐다.

## E-14 운영 스모크 (읽기 전용, 2026-11-30, 환경 `super-gongik`)

`https://super-gongik.vercel.app`: `/` 200 text/html, `/privacy` 200, `/manifest.webmanifest` 200, `/sw.js` 200 (2,114 B = main의 기존 정적 워커와 같은 크기), `/icon-192.png` 200. 헤더: HSTS `max-age=63072000; includeSubDomains; preload`(Vercel), nosniff, X-Frame-Options DENY, Referrer-Policy. CSP 없음(이 작업 병합 전 버전). 운영 배포 커밋: GitHub 배포 기록상 `1556715` Production success. Vercel API는 보유 토큰이 이 팀 프로젝트 권한 없음(403)으로 직접 확인 불가. 앱 부팅·핵심 흐름의 운영 확인은 병합 배포 후 다시 한다.

## E-15 main 기준선 CI

실행 46415798456 (main `15567150`, push): Verify workspace, Database policies and Supabase transport, Release gate · WebKit mobile, iOS conformance/persistence/app build, iOS app tests and screenshot QA, iOS UI flows × 3 (iPhone 16 / 16e / 16 Pro) — **8개 모두 success**. 02-B 통합본의 CI 검증 완료.

## E-16 의존성 감사 (`pnpm audit --prod`, 2026-11-30)

전: 28건 — critical 3 (next: RCE in next/og ImageResponse, RCE in Image Optimization, RCE in `use cache`), high 9 (next SSRF·DoS, zod 메모리 고갈, brace-expansion, sharp, source-map-js), moderate 14, low 2.

조치: next 16.3.3 → 16.4.6, eslint-config-next 16.4.6, zod 4.5.4 → 4.6.7(앱 번들의 zod는 단일 인스턴스 4.6.7; 4.5.4는 개발용 eslint 플러그인 경로만). 3주 이상 지난 릴리스로 선택.

후: 9건 — critical 0. 남은 항목과 도달성:

| 패키지                               | 경로                                | 판단                                                                                   |
| ------------------------------------ | ----------------------------------- | -------------------------------------------------------------------------------------- |
| brace-expansion (high×4, moderate×2) | exceljs → archiver → glob/minimatch | xlsx **쓰기**(압축 시 파일 glob)용. 앱은 브라우저에서 xlsx를 읽기만 함 → 도달하지 않음 |
| uuid (moderate)                      | exceljs → uuid                      | buf 인자를 넘기는 v3/v5/v6 호출 없음                                                   |
| source-map-js (high)                 | next → postcss                      | 빌드 도구                                                                              |
| fast-xml-parser (low)                | @ssabrojs/hwpxjs                    | 악성 HWPX의 CPU 지연. 사용자 자신의 탭에서만 발생, 데이터 영향 없음                    |

업그레이드 후 확인: lint·format·typecheck·test(952 통과)·build 0, `sg-core.js` 재생성(zod 변경 반영), 계약 픽스처 불변(33), 게이트 전부 통과 — WebKit·Chromium 오프라인/업데이트, CSP 위반 0, 접근성 14/14, 레이아웃 5폭, HORIZON(WebKit 로컬).

## E-17 PR #117 독립 재검증, #118 급여 CSV, 운영 배포 2차 실패 (2026-11-30, 세션 `session_01NhCrP8v27vrrEeydF8MKZr`)

**#117 head `e063cfa` 로컬 재검증**: `pnpm install --frozen-lockfile`, lint·format·typecheck 0, test 0 (domain 343, importer 119, rules 185, native-core 55, web 250 통과 + 8 skip), build 0, `build:ios` 드리프트 0.

**#118 head `3a4951e`**: 로컬 lint·format·typecheck·test·build 0 (web 256 통과 + 8 skip, 신규 `apps/web/tests/compensation-csv.test.ts` 6개), `build:ios` 드리프트 0. Chromium 로컬: 접근성 게이트 14/14 위반 0, CSP 게이트 위반 0, 실제 클릭 → `super-gongik-pay-YYYYMMDD.csv` 다운로드·내용 확인(최소 프로필에서는 금액 전부 빈칸 + 사유). CI 10/10 success(iOS 5개 포함).

**병합**: #118을 `sha=3a4951e`로 merge → main `ca67284`. #118이 #117의 `e063cfa`를 포함하므로 GitHub가 #117도 merged 처리.

**운영 배포**: `ca67284` Production 상태 `failure`(`dpl_3v4bYzA5ButDrqNvvydMZvvV5h1e`). 같은 커밋에서 `vercel build --prod`(vercel@latest, framework nextjs, Node 22) 를 `apps/web` 링크와 저장소 루트 링크(rootDirectory `apps/web`) 두 가지로 실행 → 둘 다 "Build completed successfully", `/sw.js` 정적 산출. Vercel 커넥터: 팀 조회 가능, 프로젝트 `prj_7Q2dtgdlCcZxFZG2KHfMUGnDv2lE`·배포는 404, 배포 목록 403.

**운영 스모크 (읽기 전용)**: `/`·`/sw.js`·`/privacy`·`/manifest.webmanifest` 200. `/sw.js` 첫 줄 `const CACHE_NAME = "super-gongik-shell-v6";`(구 워커), CSP 헤더 없음, HSTS 있음 → 운영은 `1556715` 그대로.

## E-18 운영 배포 실패 원인 확정과 수정 (LIB-PWA-10, 2026-12-01)

**로그(소유자 제공, `dpl_469sxXDoeoL5dX3HhJcrq9gebT3d`)**: `Error occurred prerendering page "/sw.js"` → `Error: service worker: the build has no client chunks` (`src/pwa/build-assets.ts:33`) → `Command "pnpm run build" exited with code 1`. Vercel 빌드는 정적 페이지 생성에 워커 1개를 쓴다.

**재현**: `__NEXT_TEST_MODE=1 IS_TURBOPACK_TEST=1 __NEXT_SUPPORTS_IMMUTABLE_ASSETS=1 NEXT_DEPLOYMENT_ID=… next build`(Next 16.4.6의 `finalizeConfig`가 어댑터 `modifyConfig`와 같은 설정을 켜는 테스트 경로) → 같은 오류·같은 줄. 청크는 `.next/static/immutable/chunks/`, URL은 `/_next/static/immutable/chunks/…`. 단순 `VERCEL=1`·배포 ID·CPU 1개 제한으로는 재현되지 않았다.

**수정 후**: 같은 명령 빌드 성공, `/sw.js` 본문에 `/_next/static/immutable/chunks/` 28개. 그 빌드를 `next start` + `sw-version-proxy`로 띄워 `release-gate-offline.cjs` 실행: Chromium `offline-cold-start` PASS, `update` PASS(WebKit은 이 환경에 브라우저 없음, CI가 실행). 일반 배치: lint·format·typecheck 0, test 0(web 262 + 8 skip, 신규 6), build 0, `build:ios` 드리프트 0. 신규 테스트 6개 중 4개는 수정 전 코드에서 실패.

## E-19 운영 배포 성공과 운영 확인 (2026-12-01)

#120 CI(Verify, Database, WebKit mobile) success, iOS 잡은 경로 게이트로 생략. merge `c153136` → GitHub 배포 상태 Production `success`.

읽기 전용 스모크(`https://super-gongik.vercel.app`): `/`, `/privacy`, `/manifest.webmanifest`, `/sw.js`, `/icon-maskable-512.png` 200. `/sw.js` 첫 줄 `const VERSION = "c4056a10e6a71af8";`, 자산 목록은 `/_next/static/immutable/chunks/…`(청크 200). 응답 헤더에 CSP·Permissions-Policy·COOP 있음. 홈 HTML이 참조하는 정적 파일 30개 모두 `immutable/` 경로.

실제 Chromium(390×844)으로 운영 접속: 온보딩 표시, 서비스워커 활성 `SG_STATUS = {version: "c4056a10e6a71af8", ready: true, assets: 23, fallbacks: []}`, CSP 위반 0, 페이지 오류 0. 실기기(iPhone·Android) 확인은 여전히 OWNER-02.

## E-20 LIB-ARCH-01 공용 모델 패키지 분리 (2026-12-01)

**범위**: native-core가 `@/` 별칭으로 가져오던 `apps/web/src/lib`의 13개 모듈(이들끼리만 서로 참조, 다른 웹 모듈 의존 없음)을 `git mv`로 `packages/app-model/src`에 옮겼다. 웹·native-core의 import 46곳을 `@super-gongik/app-model/<모듈>`로 바꾸고 native-core의 `@` 별칭(tsconfig paths, vitest, rolldown)을 제거했다. 로직 변경 없음.

**번들 동일성**: `build:ios` 재생성 후 `sg-core.js`에서 `//#region` 경로 주석을 뺀 코드 차이 **0줄**. 처음엔 1줄(`kind;` 클래스 필드)이 생겼는데, 원인은 모듈이 웹 tsconfig(ES2017)에서 기본 tsconfig(ES2022)로 옮겨져 `useDefineForClassFields` 기본값이 바뀐 것. 패키지 tsconfig에 `useDefineForClassFields: false`를 두어 이전 컴파일 의미를 유지했다. 계약 픽스처 재생성: `live-progress.json`의 설명 문자열(경로) 1줄만 변경.

**검사**: lint·format·typecheck·test·build 0. domain 343, importer 119, rules 185, native-core 57(경계 테스트 2개 추가), web 262 통과 + 8 skip. 경계 테스트는 `@/lib/home-model` import를 심으면 실패함을 확인. Chromium 로컬 게이트: 접근성 위반 0, CSP 위반 0, 오프라인 콜드 스타트·업데이트 PASS. Swift·시뮬레이터 검증은 CI iOS 잡(`sg-core.js` 변경으로 실행됨).

**부수 변화**: `pnpm install`이 eslint 플러그인 경로의 중복 zod 4.5.4를 4.6.7로 합쳤다(개발 도구 경로, 앱 번들 영향 없음).

## E-21 병가의 복무기간 영향·추가 연가, 시행령 재확인, #19 시도 (2026-12-01)

**법령 재확인**(국가법령정보 조회, 2026-12-01): 병역법 시행령 제59조 현행 본문. 개정 이력에 2026.9.29가 추가됐으나, 2026-09-28 시행본과 비교하면 바뀐 곳은 제1항제4호가목 "검찰" → "공소청" 한 곳뿐. 연가 31일, 병가 제2항(공무 외 병가 통틀어 30일 초과분 복무기간 불산입), 제5항(결근·복무이탈 등 위반 없고 소집일~소집해제 30일 전 병가 0일 → 5일, 2일 이내 → 2일 연가 허가 가능)은 그대로. 계산에 영향 없음.

**구현**: `packages/rules/src/sick-leave-effects.ts`. 공무 외 병가를 구간 [최소, 최대]로 센다(종일=일수, 반일·시간=0~~1일, 종류 미정=0~~해당 일수, 창 경계를 넘는 기록=0~일수). 구간 전체가 같은 결론일 때만 판정하고 아니면 확인할 기록을 알린다. 제5항 1호는 "병가를 받지 않은 경우"이므로 확정된 공무 외 병가가 하나라도 있으면(반일 포함) 5일 단계를 배제. 연가초과 결근·복무이탈 기록이 있으면 대상 아님. 소집해제일·연가 잔여는 바꾸지 않는다(복무기간은 병무청 확정, 추가 연가는 기관장 허가). 웹 휴가 내역에 카드 추가.

**검사**: rules 테스트 14개 추가(199 통과, 번들 상수 교차 확인 포함), 전체 lint·format·typecheck·test·build 0, `sg-core.js` 변화 없음(트리 셰이킹). Chromium으로 휴가 내역 카드 렌더 확인, 접근성 게이트 14/14.

**#19 (MMA HWPX 서버 바이트 대조)**: 환경 허용 목록에 `open.mma.go.kr`를 추가(사용자 승인)했으나 서버가 TLS 단계에서 연결을 끊음(`Connection reset by peer`, 3회). 해외 접속 차단으로 추정(미확인). 이 클라우드 환경에서는 불가, 한국 망에서 소유자가 실행해야 함.
