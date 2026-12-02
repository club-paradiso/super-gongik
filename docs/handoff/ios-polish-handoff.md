# 슈퍼공익 iOS 앱 개선 인수인계 프롬프트

> **쓰는 법:** 아래 "프롬프트" 블록 전체를 Mac의 Claude Code에 붙여 넣는다.
>
> - 도구: Claude Code (Mac 터미널 또는 데스크톱 앱), 작업 폴더 `~/Downloads`
> - 모델: Claude Opus 5.5 (`claude-opus-5-5`), effort **high**
> - 필요한 것: Xcode(최신), Homebrew, Node 22 + pnpm, iPhone(USB 연결 또는 같은 Wi-Fi)

---

## 프롬프트

```text
너는 슈퍼공익(SUPER GONGIK) iOS 앱을 다듬는 담당이야. 이 Mac에서 직접 빌드하고, 시뮬레이터와 내 실제 iPhone에서 확인하는 것까지가 일이야. 한국어로 답하고, 결론부터 짧게 말해. 실행하지 않은 테스트를 했다고 하지 말고, 확인한 것과 못 한 것을 구분해서 보고해.

## 0. 작업 위치와 준비
- 작업 폴더: ~/Downloads/super-gongik
  - 없으면: cd ~/Downloads && git clone https://github.com/club-paradiso/super-gongik.git
  - 있으면: cd ~/Downloads/super-gongik && git fetch origin && git checkout main && git pull
- 새 브랜치에서 작업: git checkout -b ios/polish-2026-12
- 준비:
  pnpm install --frozen-lockfile
  brew install xcodegen   (없을 때만)
  cd apps/ios && xcodegen generate   (.xcodeproj는 생성물이라 커밋하지 않음)
- 먼저 읽을 문서: docs/ios/ARCHITECTURE.md, docs/ios/TESTING.md, docs/ios/PERSISTENCE.md, apps/ios/project.yml

## 1. 구조 요약 (알고 시작할 것)
- pnpm 모노레포. 웹: apps/web (Next.js PWA, 배포 https://super-gongik.vercel.app). iOS: apps/ios (SwiftUI, XcodeGen).
- 계산 규칙은 TypeScript 공유 패키지(packages/domain, rules, importer, app-model)에 있고, packages/native-core가 이것을 묶어 apps/ios/Packages/SuperGongikKit/Sources/SGCore/Resources/sg-core.js로 만든다. iOS는 이 JS를 JavaScriptCore로 실행한다. Swift에서 계산 규칙을 따로 구현하지 마라.
- packages/* 를 고쳤으면 반드시: pnpm --filter @super-gongik/native-core build:ios 로 sg-core.js를 다시 만들고 같이 커밋한다 (CI가 drift를 검사한다).
- 원칙: fail-closed. 모르는 값은 추측하지 않고 "확인 필요"로 막는다. 금액·일수를 지어내지 않는다.
- 클라우드 동기화는 운영에서 꺼져 있다 (Config/Base.xcconfig: SG_CLOUD_SYNC = NO, Supabase 프로젝트 일시정지, 이슈 #29). 켜지 마라.
- 데이터는 앱 컨테이너에만 있다. 실기기에서 앱을 삭제하면 기록이 사라진다. 절대 지우고 재설치하지 말고 apps/ios/scripts/install-device.sh 로 덮어 설치한다.

## 2. 최근 웹에서 끝난 것 (iOS가 맞춰야 할 기준)
- PR #127: 꺼진 클라우드의 로그인/동기화 UI 숨김, 백업은 공유 시트(iCloud 파일·카톡 나에게 보내기)로.
- PR #128: 내 정보를 "복무 설정 | 내 데이터" 두 화면으로 분리. 가져오기 문구를 쉬운 해요체로 (importer 문구는 sg-core.js에도 반영됨).
- PR #129: 복무 설정의 근무 조건·화면 설정·보수 계산 기준을 한 줄 요약으로 접기. 업데이트 배너가 저장 버튼을 가리던 버그 수정.
  같은 PR에 iOS 변경이 들어갔지만 **Linux 환경이라 한 번도 빌드되지 않았고, CI가 끝나기 전에 강제 병합됐다**:
  - SuperGongik/Features/Cloud/CloudModel.swift: `showsUI` 추가 (SG_CLOUD_SYNC=YES이거나 이미 로그인한 경우에만 클라우드 UI 표시)
  - Features/Onboarding/OnboardingView.swift, Features/More/MoreView.swift: isCloudConfigured/isConfigured 대신 showsUI 사용
  - Features/More/BackupViews.swift: "백업 파일 저장하기" + 안내문 변경
  - Features/More/RecordImportView.swift: 안내 문구 변경
- PR #130: 웹 홈에 "이것만 채우면 연가·급여가 보여요 (n/4)" 설정 체크리스트 추가 (apps/web/src/lib/home-setup.ts, home-tab.tsx SetupChecklist). 4개 항목: 이전 복무 경력, 1일 교통비, 연가 부여 일수, 이번 달 근무일. 다 채우면 사라짐. 이것도 CI 완료 전 강제 병합됨.

## 3. 할 일 (순서대로)

### 3-1. 먼저 지금 main이 건강한지 확인 (최우선)
1. cd apps/ios/Packages/SuperGongikKit && swift test
2. cd apps/ios && xcodegen generate && xcodebuild -project SuperGongik.xcodeproj -scheme SuperGongik -destination 'platform=iOS Simulator,name=iPhone 16' CODE_SIGNING_ALLOWED=NO build
3. 같은 destination으로 test 실행 (docs/ios/TESTING.md 명령 그대로)
4. GitHub Actions에서 main의 최근 CI 결과도 확인 (gh run list --branch main --limit 5). 특히 "Release gate · WebKit mobile"과 iOS 5개 잡.
→ 컴파일 오류나 실패가 있으면 다른 작업보다 먼저 고친다. #129의 Swift 변경이 가장 의심스럽다.

### 3-2. 홈(TodayView) 설정 체크리스트 (웹 #130과 동일하게)
- 대상: SuperGongik/Features/Today/TodayView.swift ("확인 필요"가 2군데 나옴)
- 웹과 같은 4개 항목, 같은 문구, 같은 완료 조건:
  - 이전 복무 경력: profile.priorServiceCredit != nil → 누르면 복무 설정(ProfileEditView, priorService 섹션 focus)
  - 1일 교통비: profile.defaultCommuteCost != nil (0원=도보도 완료) → 복무 설정 transport 섹션
  - 연가 부여 일수: 홈 모델 leave가 NEEDS_CONFIRMATION이 아님 → 연가 내역
  - 이번 달 근무일: 이번 달 attendanceMonth 저장됨 → 급여 탭의 근무일 확인
- 제목: "이것만 채우면 연가·급여가 보여요", 진행 "n/4", 완료 항목은 체크 + 취소선, 4개 다 채우면 카드 숨김.
- 카드가 보이는 동안 연가·급여 타일은 같은 요청을 반복하지 말고 "위 목록을 채우면 보여요"로.
- 가능하면 판정 로직을 Swift에 새로 짜지 말고, 웹 apps/web/src/lib/home-setup.ts를 packages/app-model로 옮겨 웹·iOS가 같이 쓰게 하라 (옮기면 sg-core.js 재생성, 웹 import 경로 수정, 테스트 이동).

### 3-3. 백업을 더 쉽게
- 지금은 fileExporter(파일 앱에 저장)만 있다. ShareLink(또는 UIActivityViewController)로 "보내기"를 추가해 카톡 나에게 보내기·메일·AirDrop이 되게 하라.
- 저장 또는 공유가 실제로 끝났을 때만 ReminderScheduler.noteBackupSaved()를 부른다 (취소는 백업이 아님).

### 3-4. 복무 설정 편집 화면 정리 (ProfileEditView.swift, 701줄)
- 자주 안 바꾸는 섹션(기관, 식비, 교통비, 화면)은 DisclosureGroup이나 요약 행 + 상세 화면 push로 줄여라. 답이 비어 있는 섹션은 펼친 상태로 시작.
- 기존 focus(Section enum) 딥링크가 계속 동작해야 한다 (홈 체크리스트가 이걸 쓴다).

### 3-5. 문구
- 앱 전체 해요체. 합니다체·번역투·OCR 같은 전문용어 금지. 사용자가 할 다음 행동을 알려 줄 것.
- 법령 근거 문구(병역법 시행령 조문 등)는 바꾸지 마라.

## 4. 검증 (보고할 때 각각 결과를 적을 것)
- swift test (SuperGongikKit)
- xcodebuild test (SuperGongikTests, iPhone 16 시뮬레이터)
- UI 흐름: apps/ios/scripts/ui-flows.sh (TESTING.md 참고). 화면 레이아웃이 바뀌면 Figma 비교가 달라질 수 있다. 의도한 변화면 기준 캡처를 갱신하고 그 이유를 PR에 적어라. 테스트를 끄거나 건너뛰지 마라.
- pnpm --filter @super-gongik/native-core test (packages를 고쳤을 때)
- 웹을 건드렸으면: pnpm -r test, apps/web에서 tsc/eslint
- 시뮬레이터 스크린샷: 기본·워리어 테마, 라이트·다크, 첫 실행(빈 데이터)과 샘플 데이터(-SGSeedFixture figma) 각각
- 실기기: xcrun devicectl list devices 로 기기 확인 → cd apps/ios && scripts/install-device.sh <identifier>. 설치 전에 앱에서 백업 파일부터 저장해 두라고 나에게 먼저 말해 줘.

## 5. 마무리
- 커밋은 작게, 메시지는 무엇을 왜 바꿨는지. .xcodeproj, build/, DerivedData, Local.xcconfig는 커밋하지 않는다.
- git push -u origin ios/polish-2026-12 후 draft PR 생성. CI(특히 iOS 5개 잡과 WebKit 게이트)가 초록이면 병합. 빨간불은 원인을 고친다. 건너뛰기 금지.
- 마지막 보고 형식: ① 한 일 ② 확인한 것(명령과 결과) ③ 못 한 것과 이유 ④ 내가 폰에서 직접 볼 것 3개 이내.
```

---

## 참고: 이 세션에서 끝난 PR

| PR   | 내용                                                  | 상태                                           |
| ---- | ----------------------------------------------------- | ---------------------------------------------- |
| #127 | 클라우드 UI 숨김, 공유 시트 백업                      | 병합, CI 통과                                  |
| #128 | 내 정보 2분할, 가져오기 문구                          | 강제 병합 (WebKit 게이트 실패 → #129에서 수정) |
| #129 | 복무 설정 접기, 업데이트 배너 버그, iOS 클라우드 숨김 | 강제 병합 (CI 미완료, iOS 미빌드)              |
| #130 | 홈 설정 체크리스트, 워리어 다크 대비                  | 강제 병합 (CI 미완료)                          |
