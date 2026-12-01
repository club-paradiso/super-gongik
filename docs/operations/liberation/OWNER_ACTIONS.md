# Owner actions

소유자만 할 수 있는 일. 엔지니어링 결정은 여기 넣지 않는다.

## OWNER-01 · 낡은 CI 실행 취소 — 해소됨 (조치 불필요)

2026-11-30 후반, 대기열이 자연히 풀려 main `1556715`의 CI가 전부 성공했다(E-15). 아래는 기록용.

- **이유**: 이미 병합된 02-B 브랜치들의 CI 실행 15개가 macOS 러너를 점유해, main `1556715`의 검증 실행이 잡 하나 없이 `pending`. 02-B 통합본은 아직 CI로 검증되지 않았다. 작업 세션의 취소 요청은 권한 분류기가 거부했다.
- **방법**: GitHub → Actions → CI → 상태 `Queued`/`In progress` 필터 → 브랜치가 `fix/liberation-02b/*`인 실행을 모두 Cancel. main의 07:36 실행(46374983779)도 최신 main 실행이 대신하므로 취소 가능.
- **확인**: main 최신 커밋 실행의 잡들이 `in_progress`로 바뀜.
- **안 하면**: main 검증이 수 시간 지연. 이후 PR의 macOS 잡도 그 뒤로 밀림. (경로 게이트 도입 후에는 웹 전용 PR이 macOS 잡을 새로 만들지 않는다.)

## OWNER-06 · 운영 배포 실패 원인 확인 — 완료 (2026-12-01, #120 배포 성공)

- **결과 (2026-12-01)**: 소유자가 준 Build Logs로 원인 확정: `/sw.js` 프리렌더 중 `service worker: the build has no client chunks`. Vercel 어댑터의 immutable 자산 배치 때문(LIB-PWA-10). #120(`c153136`) Production 배포 성공·운영 스모크 통과로 닫음(E-19). 아래는 당시 기록.

- **상황**: #116 병합 커밋 `9e9b6b4`의 Vercel Production 배포가 실패했다(GitHub 배포 상태 `failure`, 18:36:02 pending → 18:36:36 failure, 배포 ID `dpl_cmSQKYfM1C1TZ6eJrq5H5ZZaDX6P`). 운영은 이전 배포(`1556715`)를 계속 제공한다(기록 영향 없음). 이 작업 환경은 로그를 볼 수 없다: Vercel 커넥터는 이 팀 프로젝트를 찾지 못하고(404), 환경의 `VERCEL_TOKEN`은 무효(`invalidToken: true`)다.
- **재현 시도**: 같은 커밋에서 `next build`(VERCEL=1 등)와 Vercel 빌더 자체(`vercel build --prod`, 배포 없음)를 로컬로 돌렸고 둘 다 성공했다. `/sw.js` 프리렌더·헤더 라우트도 정상 산출. 즉 코드만으로는 재현되지 않는다. 운영 환경변수 또는 Vercel 쪽 조건(플랜 한도 등)일 수 있다.
- **방법**: Vercel 대시보드 → club-paradiso/super-gongik → Deployments → 실패한 배포 → Build Logs. 또는 `npx vercel inspect dpl_3v4bYzA5ButDrqNvvydMZvvV5h1e --logs --scope club-paradiso`(최신 실패). 마지막 오류 20줄을 전달하면 바로 수정한다.
- **확인**: 수정 후 운영 `/sw.js` 첫 줄이 `const VERSION = "…"`(새 워커)로 바뀌고 `icon-maskable-512.png`가 200.
- **2차 실패 (2026-11-30 21:5x UTC)**: #117·#118 병합 커밋 `ca67284`(next 16.4.6)도 실패했다(배포 ID `dpl_3v4bYzA5ButDrqNvvydMZvvV5h1e`). 따라서 "Vercel이 취약한 next 16.3.3을 거부했다"는 가설은 **기각**. 같은 커밋에서 `vercel build --prod`를 `apps/web`·저장소 루트 두 위치에서 돌렸고 둘 다 성공(E-17). 코드로는 재현되지 않는다. 남은 후보(미검증): 프로젝트 설정(Node 버전·루트 디렉터리·빌드 명령)과 로컬 가정의 차이, 운영 환경변수, 플랜 한도(이 저장소만 오늘 Production 배포 23건, 팀 전체 수는 확인 불가).
- **보안 영향**: 운영은 여전히 `1556715`(next 16.3.3)다. #117이 고친 치명 권고 3건(next/og, Image Optimization, `use cache`)이 운영에 남아 있다. 앱이 이 기능을 쓰는지에 따른 실제 도달 가능성은 검증하지 않았다. 배포 복구가 보안상으로도 최우선인 이유.
- **안 하면**: PWA 개선(오프라인·업데이트·설치 안내), 보안 업그레이드·CSP, 급여 CSV가 사용자에게 가지 않는다. 공개 릴리스 차단(RG-14).

## OWNER-07 · 환경의 `VERCEL_TOKEN` 교체 (낮음)

Default 환경에 저장된 `VERCEL_TOKEN`은 무효다. 운영 배포 상태를 에이전트가 직접 보게 하려면 club-paradiso 팀 읽기 권한이 있는 토큰을 새 환경 `super-gongik`의 보안 설정에 넣는다(채팅에 붙여 넣지 말 것).

## OWNER-02 · 실제 iPhone·Android 기기 확인 (높음, 베타 전 필수)

- **이유**: Playwright WebKit은 iOS Safari가 아니다. 홈 화면 앱 실행, 비행기 모드 콜드 스타트, 키보드·세이프 에어리어, 저장소 분리는 실기기에서만 확인된다.
- **방법**: `PHYSICAL_DEVICE_CHECKLIST.md`를 순서대로 실행하고 결과 칸을 채운다. 합성 데이터만 쓴다.
- **안 하면**: 공개 릴리스 분류 불가(게이트 RG-08).

## OWNER-03 · 개인정보 처리 안내 확정 (높음, 공개 전 필수)

- **이유**: `/privacy`는 초안. 운영자 신원, 연락처, 보관 기간, 처리 위탁(Supabase·Vercel·OCR CDN) 기재는 소유자 결정 사항이다. 엔지니어링이 대신 정할 수 없다.
- **방법**: `docs/PRIVACY_POLICY_REVIEW.md`의 미정 항목에 값을 정해 전달.
- **안 하면**: 공개 릴리스 차단(RG-10).

## OWNER-04 · 클라우드 동기화 재활성화 여부 (보류, 베타 범위 밖)

- 현재 `NEXT_PUBLIC_CLOUD_SYNC` 미설정 = 비활성. 활성화는 이슈 #29 수용 기준(호스팅 RLS·2/3기기·실기기) 충족 후 소유자 승인 사항. 로컬 전용 베타에는 필요 없다.

## OWNER-05 · 베타 참가자 모집·공지 (베타 단계 진입 시)

- 엔지니어링은 `CLOSED_BETA_PACKAGE.md`까지만 준비한다. 초대·공지는 소유자.
