# OPERATION LIBERATION — 최종 엔지니어링·릴리스 준비 보고서

작성: 2026-11-30. 근거는 같은 폴더의 `TEST_EVIDENCE.md`(E-번호), `FINDINGS_REGISTER.md`, `DECISIONS.md`(D-번호), `PR_REGISTER.md`. 실행하지 않은 검증은 "미실행"으로 적었다.

## A. 요약

- **시작 상태**: main `1556715`. 열린 PR 0개. 02-B 통합본은 CI 실행이 잡 0개로 멈춰 있어 미검증. 서비스워커는 앱 코드를 캐시하지 않아, 실제로 연결이 끊긴 상태의 콜드 스타트에서 앱이 멈췄다(재현함).
- **한 일**
  - 서비스워커 재설계: 원자적 사전 캐시, 같은 빌드끼리 짝, 사용자 승인형 업데이트, 편집 중 보호.
  - 설치 안내와 매니페스트 정리.
  - 실제 연결 차단 오프라인 게이트: WebKit·Chromium.
  - WebKit 테스트 도구 한계 4가지 규명.
  - O(n²) 연가 겹침 검사 제거: 1,000건 기준 약 28배.
  - CSP 등 보안 헤더 적용과 위반 0 확인.
  - 계산 금지 정책 번들이 선택되던 잠재 결함 차단.
  - axe 접근성 게이트.
  - CI 경로 게이트: 웹 전용 변경은 macOS 잡 생략.
  - 베타 패키지·롤백·인계 문서와 실행 원장.
- **가장 큰 개선**: 오프라인 콜드 스타트가 실제로 동작한다(LIB-PWA-01). 업데이트가 기록과 작성 중 입력을 지킨다(LIB-PWA-02/03). 확인 안 된 보수 기준으로는 구조적으로 계산이 불가능해졌다(LIB-POL-01).
- **최종 분류**
  - 클로즈드 베타: **OWNER DEVICE VERIFICATION REQUIRED**
  - 공개 릴리스: **INTERNAL TEST ONLY**
- **남은 차단 요소**
  1. 운영 배포 연속 실패(`9e9b6b4`, `ca67284`): next 업그레이드 후에도 실패해 "취약 버전 거부" 가설은 기각. 로컬 `vercel build`는 성공. 원인 로그는 소유자만 볼 수 있다(OWNER-06, E-17). 운영은 `1556715`(next 16.3.3)에 머문다.
  2. 실기기 확인 미실행(OWNER-02).
  3. 개인정보 안내 초안(OWNER-03).

## B. 기준선 복구 (Phase 0)

- 시작 main `15567150`. 로컬 lint·format·typecheck·test·build가 모두 0이었다(894 통과, 8 skip)(E-00). `sg-core.js` 드리프트는 없었다.
- **02-B 통합 확인**: 각 개선이 main에 있다. 예: #110(복원 되돌리기)은 단독 병합 없이 #112로 들어갔고, `restore-point.tsx`의 `undoLastRestore`가 존재한다.
- **CI**: 병합이 끝난 브랜치들의 실행 15개가 macOS 러너를 점유해 main 검증이 지연됐다(LIB-CI-01). 취소 요청은 권한상 거부됐다. 대기열이 풀린 뒤 main `1556715`은 8개 잡이 전부 성공했다(E-15). 재발 방지로 경로 게이트를 넣었다(D-04).
- **감사 증거 아카이브**(DIRECTIVE 01.5): 파일시스템·git 이력·Releases 어디에도 없다. 영구 회귀 테스트로 대체했다.

## C. PWA 엔지니어링 (Phase 1)

| 항목                 | 결과                                                                                                                                                                                |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 설치 정체성          | `id: "/"`(기존 기본값과 동일), `scope`, maskable 아이콘                                                                                                                             |
| iPhone 설치 안내     | Safari 공유→홈 화면에 추가 단계, 인앱 브라우저 안내, 브라우저↔설치 앱 간 백업 이동 안내. 홈의 안내는 휴대폰·미설치에만, 닫으면 다시 안 뜸                                           |
| Android              | `beforeinstallprompt` 캡처 → "앱으로 설치" 버튼                                                                                                                                     |
| 서비스워커           | 빌드 시 생성(`VERSION`·자산 목록), 두 페이지+참조 파일 원자적 사전 캐시, 설치 전 읽기 검증, cache-first 셸, `ignoreVary`, 교차 출처·POST·Range·인증 미개입, 기록(localStorage) 무관 |
| 업데이트             | 대기 → 배너 → 탭 → 1회 새로고침. 편집 중이면 버튼 비활성. 첫 설치는 새로고침 없음                                                                                                   |
| 첫 방문 전 받은 파일 | 페이지가 보고 → 워커가 보존, 글꼴은 백그라운드 확보(Save-Data면 생략, D-08)                                                                                                         |
| 오류 상태            | 앱 코드 로드 실패 시 10초 뒤 CSS만으로 안내, 미지 경로 오프라인 안내 페이지                                                                                                         |
| 저장소               | 02-B 안전장치 유지. localStorage 유지(교체할 근거 측정 없음)                                                                                                                        |
| 성능                 | E-09. 투영 계산 100/1,000/5,000건: 0.69/51.9/1,264 ms → 0.11/1.86/32.8 ms(컨테이너 CPU). 실기기 측정 미실행                                                                         |
| 아키텍처             | `native-core`가 `apps/web/src/lib` 13개 모듈을 가져오는 역방향 의존 현존(LIB-ARCH-01, OPEN, 인계 문서에 분리 계획)                                                                  |

**브라우저 검증** (E-04, E-13, CI 46484345301):

- 오프라인 콜드 스타트: 오프라인 기록 → 오프라인 새로고침 → 재진입 → 온라인 복귀까지 검증했다.
- 업데이트: 편집 중 차단을 포함해 검증했다.
- Chromium은 PASS(로컬·CI), WebKit은 PASS(로컬 5/5, CI).
- WebKit은 Playwright 한계 때문에 "브라우저 재시작" 대신 "같은 세션 재진입"으로 검증했다(D-09).
- **실기기 iPhone·Android는 미실행**(체크리스트만 준비).

## D. 제품 경험 (Phase 2)

- 접근성: axe WCAG 2.0/2.1/2.2 A·AA로 7개 화면 × 라이트·다크를 감사해 위반 0이었다(E-12). CI에 게이트를 추가했다. 자동 감사이므로 WCAG 적합성 주장은 아니다.
- 시각 점검(아이폰 13 에뮬레이션 스크린샷): 홈·캘린더·편집·급여·설치 안내를 확인했다. 설치 단계 번호 누락(Tailwind preflight)을 수정했다.
- 정보 구조·대시보드·온보딩·캘린더·연가·급여 화면의 재설계는 하지 않았다. 기존 구조가 지시서 요구(추정/확정 구분, 미확인 값의 0원 처리 금지, 근무일 확인 후 계산)를 이미 충족하는 것을 코드와 README로 확인했고, 근거 없는 재설계는 지시서가 금지한다. 실제 사용자 테스트는 없다.

## E. 정책 지능 (Phase 3)

- **LIB-POL-01**: `DO_NOT_AUTOCALCULATE`·`REQUIRES_*` 번들이 선택되던 결함을 수정했다. 수정 전에는 10개 중 8개 테스트가 실패했다(E-11).
- **2027 보수**: 공무원보수규정 별표 13(기준일 2027-01-01)은 여전히 "<개정 2026. 1. 2.>"이다. 2027 개정 공포가 없으므로 `PUBLICATION_UNVERIFIED`를 유지하고 계산을 거부한다. 병무청 2027 지급 기준 게시판은 이 환경에서 접근할 수 없었다.
- 소집해제일 월말 처리, 1년차 연가 등 기존 미해결 항목(이슈 #19 포함)은 새 공식 근거를 찾지 못했다. 기존 fail-closed 동작과 사용자 확인값 우선을 유지했다.
- 기관 레지스트리 수치는 재측정하지 않았다(기존 문서 `INSTITUTION_RULES_COVERAGE.md` 기준).

## F. 보안·개인정보 (Phase 4)

- **의존성 취약점**(LIB-SEC-02): `pnpm audit` 28건(치명 3: Next.js RCE). next 16.4.6, zod 4.6.7로 올려 치명 0, 남은 9건은 도달성 없음 또는 낮음(E-16). 업그레이드 뒤 모든 게이트를 다시 통과했다.
- **CSP**: 실제 연결처만 허용한다(자기 자신, 설정된 Supabase, OCR용 jsdelivr). `object`·`frame`·`media`는 `none`, `frame-ancestors 'none'`. CSV·XLSX·HWPX·HWP·PDF 파서 5종에서 위반 0을 확인했다(E-10). Permissions-Policy와 COOP도 적용했다. OCR은 CSP 아래에서 실행해 보지 못했다(외부 CDN 필요).
- **클라우드**: 기본 비활성. 운영 `NEXT_PUBLIC_CLOUD_SYNC`는 바꾸지 않았다. 이슈 #29는 그대로 열려 있다.
- **서비스워커**: 인증 콜백·Supabase·교차 출처 응답을 저장하지 않는다(단위 테스트).
- **베타 버그 양식**: 개인정보 미기재 확인을 필수로 했다.
- **개인정보 안내**: 운영자 신원, 보관 기간, 국외 이전 판단은 소유자·법률 검토 몫이다(OWNER-03).

## G. 성능

- 기준선과 개선 결과는 C의 표를 본다.
- 측정 환경: Linux 컨테이너, `vitest bench`, 합성 기록(실제 명령으로 300건 생성한 뒤 스키마 검증을 거쳐 복제).
- 남은 일: 실기기 측정(OWNER-02 체크리스트 항목에 포함 가능).

## H. QA·CI

- **로컬**(PR 2 헤드): lint·format·typecheck·test·build 모두 0. 952 통과, 8 skip(PostgREST 통합, CI `database` 잡에서 실행). 기준선 대비 새 테스트는 58개다.
- **새 게이트**: `release-gate-offline.cjs`(+`sw-version-proxy.cjs`), `release-gate-csp.cjs`, `release-gate-a11y.cjs`, 성능 벤치 `apps/web/tests/perf`.
- **CI 변경**
  - 경로 게이트: 네이티브 소비 파일이 바뀔 때만 macOS 5잡 실행.
  - WebKit 잡에 오프라인·CSP·접근성 게이트 추가.
  - 모든 대기에 제한 시간.
- **번들 드리프트**: `sg-core.js` 재생성 후 커밋. 계약 픽스처를 재생성해도 차이가 없다.
- **iOS**: main `1556715` 5잡 성공. #116은 네이티브 변경이 없어 D-07로 병합했다. PR 2는 `sg-core.js`가 바뀌므로 iOS 통과가 필수다.

## I. 인프라

- **GitHub**: #116 병합(`9e9b6b4`). #117·#118(월별 급여 CSV) 병합(`ca67284`). 상세는 `PR_REGISTER.md`.
- **Vercel**
  - `9e9b6b4` Production 배포 **실패**(GitHub 배포 상태). 운영은 `1556715`를 유지한다.
  - 같은 커밋으로 `next build`와 `vercel build --prod`를 로컬에서 돌리면 둘 다 성공해 재현되지 않는다.
  - 로그는 소유자만 볼 수 있다(OWNER-06).
  - 프리뷰 배포가 "Ignored Build Step"으로 꺼져 있어, 병합 전에 Vercel 빌드를 확인할 수 없는 구조다.
- **운영 스모크**(읽기 전용, E-14): `/`, `/privacy`, 매니페스트, `/sw.js`, 아이콘이 모두 200이고 HSTS가 있다. 새 코드는 미배포 상태다.
- **Supabase**: 접근·변경하지 않았다. 미적용 마이그레이션 여부는 확인하지 않았다.
- **작업 환경**: 운영 주소·Vercel API·Playwright 다운로드 호스트를 허용한 개인 환경 `super-gongik`을 만들었다(사용자 승인). 설정 스크립트(`pnpm install`)는 새 세션에서만 실행되므로 아직 실증되지 않았다.

## J. PR 목록

`PR_REGISTER.md`에 번호, URL, 범위, head·base, CI 증거, 병합 커밋, 한계를 적었다.

## K. 클로즈드 베타 패키지

다음 문서를 준비했다:

- `CLOSED_BETA_PACKAGE.md`: 설치, 설정, 저장, 오프라인, 업데이트, 한계, 시나리오, 릴리스 노트.
- `.github/ISSUE_TEMPLATE/beta-bug.yml`
- `PHYSICAL_DEVICE_CHECKLIST.md`
- `ROLLBACK_AND_RECOVERY.md`

모집과 공지는 하지 않았다.

## L. 릴리스 게이트

`RELEASE_GATES.md`.

- 통과: RG-01, RG-02, RG-05~07, RG-11, RG-12, RG-13(의존성 치명 취약점 3건 발견·해소(LIB-SEC-02), CSP 적용. 전수 보안 감사는 아님).
- 부분: RG-03, RG-04(자동 테스트 통과, 공식 근거 재검증은 범위 내에서만), RG-09(자동 게이트 통과, 실기기 미실행).
- 실패·미실행: RG-08(실기기), RG-10(개인정보 확정), RG-14(운영 배포).

## M. 소유자 조치

`OWNER_ACTIONS.md`.

1. **OWNER-06**: 운영 배포 실패 로그 확인(최우선).
2. **OWNER-02**: 실기기 체크리스트 실행.
3. **OWNER-03**: 개인정보 안내 확정.
4. **OWNER-07**: Vercel 토큰 교체(선택).
5. **OWNER-04/05**: 클라우드·베타 모집 결정.

## N. 네이티브 인계

`NATIVE_HANDOFF.md`. 네이티브 배포는 계속 보류한다(TestFlight·App Store 제출 없음, 멤버십 구매 없음). 공용 코어 변경 2건(성능, 정책)은 결과가 동일함을 확인했다.

## 최종 검증 원장

| 항목                               | 값                                                                                              |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| Initial main commit                | `15567150d7e0bf5973a2a95da86b2140c6303163`                                                      |
| Final main commit                  | `9e9b6b4` (#116 병합). #117 병합 시 `PR_REGISTER.md` 갱신                                       |
| Original audit evidence recovered  | 아니요(아카이브 부재 확인)                                                                      |
| Historical defects revalidated     | 아카이브 부재로 원본 재현 스위트 미실행. 현재 회귀 테스트로 대체                                |
| Integration regressions discovered | 0 (02-B 기능 존재·테스트 통과. CI 정체는 회귀가 아니라 대기열 문제)                             |
| Integration regressions fixed      | 해당 없음                                                                                       |
| Findings resolved                  | 12. LIB-PWA-01~09, LIB-PERF-01, LIB-SEC-01, LIB-POL-01. LIB-CI-01은 해소(FIXED)                 |
| Findings partially resolved        | 0                                                                                               |
| Findings blocked                   | LIB-ENV-01은 환경 허용 후 해소. 운영 배포 실패(OWNER-06)                                        |
| Findings deferred                  | LIB-ARCH-01                                                                                     |
| Working branches created           | `claude/liberation-final-pwa-ml6ec9`(재사용), `fix/liberation-final/pwa-hardening`(백업)        |
| Commits created                    | 20 (병합 커밋 제외)                                                                             |
| Pull requests created              | #116, #117, 문서 PR 1건(예정)                                                                   |
| Pull requests merged               | #116                                                                                            |
| Pull requests remaining open       | `PR_REGISTER.md` 참조                                                                           |
| Merge conflicts resolved           | 0                                                                                               |
| Existing tests passed              | 894 (기준선 전부)                                                                               |
| New regression tests passed        | 58                                                                                              |
| Tests failed                       | 0                                                                                               |
| Tests skipped                      | 8 (PostgREST 통합, CI에서 실행)                                                                 |
| Tests externally blocked           | 실기기, OCR(외부 CDN)                                                                           |
| WebKit verification                | 로컬 Playwright 1.55: 오프라인·업데이트 5/5, 레이아웃 4/4. CI #116 PASS                         |
| Chromium verification              | 로컬·CI PASS (오프라인·업데이트·CSP·접근성·레이아웃)                                            |
| Physical iPhone verification       | 미실행                                                                                          |
| Physical Android verification      | 미실행                                                                                          |
| Native compatibility verification  | TS 쪽: native-core 55 통과, 픽스처 불변. Swift: main `1556715` CI 성공. #117은 iOS 잡 결과 필요 |
| Native bundle drift                | 없음 (재생성 후 커밋)                                                                           |
| Database verification              | CI `database` 잡 성공(#116, main)                                                               |
| Production deployment status       | `9e9b6b4` 배포 실패. 운영은 `1556715` 유지                                                      |
| Production deployed commit         | `1556715` (GitHub 배포 기록 + `/sw.js` 크기 일치)                                               |
| Production smoke test status       | 읽기 전용 스모크 통과(구 버전). 새 버전 미배포                                                  |
| Production data modified           | 아니요                                                                                          |
| Production infrastructure modified | 아니요                                                                                          |
| Production cloud activation state  | 비활성(변경 없음)                                                                               |
| 2027 policy status                 | `PUBLICATION_UNVERIFIED`, 계산 거부 유지                                                        |
| Privacy approval status            | 초안(OWNER-03)                                                                                  |
| Closed beta status                 | OWNER DEVICE VERIFICATION REQUIRED (+ 운영 배포 실패 해소 필요)                                 |
| Public release readiness           | INTERNAL TEST ONLY                                                                              |
| Native distribution status         | 보류(변경 없음)                                                                                 |
| Remaining owner actions            | OWNER-06, 02, 03, 07, 04, 05                                                                    |
| Exact continuation instructions    | `EXECUTION_STATUS.md` "이어서 할 정확한 다음 행동"                                              |
