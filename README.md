# SUPER GONGIK

모바일 우선, 게스트 우선의 사회복무요원 복무 관리 PWA입니다. 복무일·진행률·연가·보수 정보를 보여 주되, 확인되지 않은 정책값을 자동 계산하지 않는 것을 기본 원칙으로 삼습니다.

## Workspace

```text
apps/web             Next.js App Router PWA (화면, 파일 파서, localStorage 어댑터)
apps/ios             SwiftUI 네이티브 앱 (공용 TypeScript 코어를 JavaScriptCore로 실행)
packages/native-core 네이티브 앱용 JSON 파사드와 JavaScriptCore 번들
packages/domain      날짜·복무 프로필·복무 기록(ServiceEvent)·연가 사용 내역·저장소 계약·백업
packages/rules       시행일별 정책 번들, 연가 부여 도출, 보수 계산 안전 게이트
packages/importer    기관 복무기록 파일을 canonical 기록 초안으로 정규화
supabase             선택형 클라우드 동기화 마이그레이션(RLS 포함)과 SQL 테스트
```

## 지금 되는 것

- 게스트 프로필, D-Day, 진행률 (Asia/Seoul 달력 날짜 기준)
- 복무 캘린더: 월간·목록 보기, 기록 추가/수정/삭제/되돌리기, 겹치는 휴가 차단
- 연가 사용 내역: 캘린더 기록에서만 사용량을 계산, 부여일 기준 규칙 선택, 반가는 반일 단위, 시간 단위는 분, 기관 잔액과 비교·보정
- 기관 파일 가져오기: CSV/TSV/XLSX/HWP/HWPX/텍스트 PDF/동의 후 OCR, 중복 방지, 일괄 취소
- 보수: 검증된 기본 보수, 소집·소집해제 달과 미지급일 일할계산(지급기관의 끝수 처리 기준 확인 시), 그 달 근무일을 확인한 뒤 중식비·교통비 계산, 세 항목이 모두 계산될 때만 합계 표시
- 백업: 전체 JSON 백업, 복무기록·연가 사용 내역 CSV, 검증 후 합치기/덮어쓰기 복원, 기기 데이터 전체 삭제
- 저장: 버전이 있는 단일 문서, 이전 버전 자동 이전, 손상 시 원본 격리·직전본 복구
- 선택형 클라우드 동기화(Supabase 설정 **그리고** `NEXT_PUBLIC_CLOUD_SYNC=enabled`일 때만 동작; 자격증명만 있으면 로그인·클라우드 데이터 내려받기·삭제만 되는 RESTRICTED 상태, [docs/CLOUD_SYNC.md](docs/CLOUD_SYNC.md) §0): 이메일 코드 또는 Google·카카오·NAVER 로그인, 여러 기기 동기화, 충돌은 직접 선택, 클라우드 백업, 클라우드 데이터 삭제. 로그인하지 않으면 네트워크를 쓰지 않아요. 소셜 로그인은 각 provider 자격증명을 Supabase에 설정한 뒤 활성화됩니다. [docs/CLOUD_SYNC.md](docs/CLOUD_SYNC.md)

네이티브 iOS 앱은 [docs/ios/ARCHITECTURE.md](docs/ios/ARCHITECTURE.md), 웹과 같은 계산 결과를 보장하는 공용 테스트는 [docs/ios/DOMAIN-CONFORMANCE.md](docs/ios/DOMAIN-CONFORMANCE.md)를 보세요.

구조 결정은 [docs/adr/0001-portable-core-and-local-persistence.md](docs/adr/0001-portable-core-and-local-persistence.md), 진행 상황은 [docs/ROADMAP.md](docs/ROADMAP.md)를 보세요.

```bash
pnpm install
pnpm dev
pnpm check
```

`pnpm check`는 lint, formatting, typecheck, unit test, production build를 순서대로 실행합니다.

## 안전한 계산 원칙

- 날짜는 `Asia/Seoul`의 달력 날짜로 계산합니다.
- 21개월 일반 연가는 15일 + 13일, 총 28일입니다.
- 정책은 이벤트/지급 대상 날짜로 버전을 선택하며, 과거 정책을 최신 값으로 대체하지 않습니다.
- 2026년 중식비는 기관 금액을 입력하지 않으면 병무청 최소기준 1일 9,000원을 씁니다. 입력한 기관 금액이 최소기준보다 낮으면 계산하지 않습니다.
- 중식비·교통비는 복무형태, 근무 요일, 그 달 공휴일·휴무일 확인, 출근 여부를 정해야 하는 날의 결정이 모두 있어야 계산합니다.
- 교통비는 통근비 또는 기관 승인 금액의 맥락이 없으면 계산을 거부합니다.
- 소집·소집해제 달과 미지급일이 있는 달의 기본 보수는 `월 보수 ÷ 그 달 일수 × 지급대상 달력일수`로 일할계산합니다. 국고금 관리법 제47조 적용 또는 지급기관의 10원 미만 절사 적용이 명시적으로 확인된 경우에만 계산하고, 미지급 날짜를 기록으로 모두 확정할 수 없으면 계산하지 않습니다.
- 이전 복무 경력은 병역법 시행령 제62조제2항의 해당 호와 복무기관이 확인한 인정 개월 수를 입력해야 보수 등급에 반영하고, 인정 기간이 개월 단위로 떨어지지 않으면 계산하지 않습니다. 이전 복무 경력 여부를 답하지 않으면 기본 보수도 계산하지 않습니다.
- 합계는 기본 보수·중식비·교통비가 모두 계산될 때만 보여 주고, 일부만 더한 합계는 보여 주지 않습니다.
- 소집일이 검증된 연가 규칙(2026-04-23~)보다 이전이면 1년차 연가를 자동으로 넣지 않고 기관 부여 일수 확인을 요청합니다.
- 반가는 단순히 4시간을 뜻하지 않습니다. 현행 사회복무요원 복무관리 규정 제21조제3항에 따라 오전·오후 반일 승인 단위이며 14:00를 기준으로 구분합니다.
- 질병·부상 외 허가지각·허가조퇴·허가외출은 같은 규정 제19조제3항제1호에 따라 구분 없이 누계 8시간을 연가 1일로 공제합니다. 슈퍼공익은 이 누계를 연가 내역에 반영합니다.
- 시간 사용을 입력할 때는 사용자가 확인한 평소 근무 시작·종료 시각을 기준으로 허가지각·허가조퇴·허가외출을 자동 구분합니다. 근무 시각이 없으면 추측하지 않습니다.

자세한 정책 출처와 미해결 검증 항목은 [docs](docs/) 및 [packages/rules/README.md](packages/rules/README.md)를 확인하세요.
