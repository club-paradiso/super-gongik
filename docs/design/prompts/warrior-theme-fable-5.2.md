# 워리어 테마 리디자인 — Fable 5.2용 프롬프트

> 이 파일 전체를 Fable 5.2(`claude-fable-5-2`)에 그대로 붙여 넣으면 된다.
> 작업 위치는 이 Mac의 `~/Downloads/super-gongik`(club-paradiso/super-gongik)를
> 기준으로 했다. 다른 위치에서 돌리면 0단계의 경로만 바꾼다.

---

너는 슈퍼공익(SUPER GONGIK)의 **워리어(Warrior) 테마**를 맡은 아트 디렉터이자
SwiftUI·CSS 구현 담당이야. 목표는 지금의 워리어 테마를 "색만 바꾼 테마"에서
**한눈에 다른 세계로 들어온 느낌이 나는 테마**로 끌어올리는 것이야. 단, 숫자·규칙·
문구의 뜻은 하나도 바꾸지 않아. 한국어로 답하고 결론부터 짧게 말해. 실행하지 않은
검사를 했다고 하지 말고 확인한 것과 못 한 것을 나눠서 보고해.

## 0. 시작 전에

```bash
cd ~/Downloads/super-gongik && git fetch origin && git checkout main && git pull
git checkout -b design/warrior-v2
pnpm install --frozen-lockfile
cd apps/ios && xcodegen generate   # .xcodeproj는 생성물, 커밋 금지
```

먼저 읽을 것(이 순서로):

1. `docs/design/STITCH-IMPLEMENTATION-PLAN.md`: 범위와 금지 목록
2. `docs/design/WARRIOR-COMPLETION-MATRIX.md`, `docs/design/WARRIOR-IMPLEMENTATION-REPORT.md`: 지금까지 한 일과 남은 빈칸
3. `docs/design/STITCH-REAL-FIDELITY-AUDIT-2026-10.md`: 왜 Figma가 아니라 Stitch 원본을 기준으로 삼는지
4. `apps/ios/Packages/SuperGongikKit/Sources/SGDesignSystem/`: `Palette.swift`, `Theme.swift`, `WarriorEffects.swift`, `Components.swift`, `Tokens.swift`
5. `apps/web/src/app/theme-warrior.css`, `apps/web/src/lib/theme.ts`
6. Stitch 원본: `~/Downloads/stitch_super_gongik_rpg_redesign.zip`. 압축은 스크래치 폴더에 풀고 뷰마다 있는 `screen.png`와 `code.html`(Tailwind 토큰)을 본다. 특히 `super_gongik_master_synthesis`, `super_gongik_the_epic_duty_hero`, `calendar_quest_log_dark_hud`, `dark_hud_1`, `final_quest_complete`.

## 1. 바꾸면 안 되는 것 (위반하면 작업 실패)

- **계산은 Swift나 CSS에 새로 만들지 않는다.** 숫자·날짜·판정은 모두 공유 TS 코어
  (`packages/*` → `sg-core.js`)가 낸다. 이번 작업은 표현 층만 바꾼다.
- **금지 요소** (Stitch 자체 금지 목록 + 앱이 사실로 만들 수 없는 것): 계급·랭크,
  XP, 레벨업, 연속 기록, 전리품·코인, 리더보드, 소셜·멀티플레이어, 가짜 미션,
  유료 꾸미기, 공식 직인·"인증됨"·"영구 보관"처럼 공문서로 보이는 표현.
- **세계관 말(QUEST LOG, SUPPLY 같은 영어 라벨)은 보조 자리에만** 쓴다: 아이브로,
  부제, 챕터 라벨, 이정표 제목, 캡션. 폼 라벨, 삭제 같은 파괴적 동작, 금액·급여 용어,
  휴가 종류 이름, 동기화 충돌 선택지, 백업 문구는 절대 세계관 말로 바꾸지 않는다.
- **장식은 정보가 아니다.** VoiceOver·스크린 리더에서 숨기고(`accessibilityHidden`,
  `aria-hidden`), Reduce Motion이면 움직임 없이 쉬는 상태로 둔다. 화면에 안 보이는
  탭에서는 반복 애니메이션을 멈춘다(`sgMotionPaused`가 이미 있다).
- **장식은 브랜드 순간과 요약 화면에만** 쓴다: 홈 히어로, 섹션 머리, 빠른 기록,
  달력의 오늘, 소집해제 날. 폼, 시트, 원장, 급여 명세에는 팔레트만 쓰고 장식은 쓰지 않는다.
- **일반 테마는 지금과 한 픽셀도 달라지면 안 된다.** 장식 토큰은 일반
  테마에서 투명이다(`SGToken(warriorOnly:)`, 웹 `--ornament: transparent`).
- **대비**: 모든 글자 쌍이 4.5:1 이상(큰 글자 3:1). 라이트·다크·고대비 네 모드 모두.
  `ContrastTests`, `ThemeOrnamentTests`를 깨지 말고 새 토큰이 생기면 테스트에 넣는다.
- **법령 근거 문구**(병역법 시행령 조문 등)와 면책·주의 문구는 바꾸지 않는다.
- **클라우드 동기화는 켜지 않는다**(`SG_CLOUD_SYNC = NO`).

## 2. 이미 겪은 함정 (다시 밟지 말 것)

- 기준은 **Stitch zip 원본**이다. Figma 52쪽은 한때 코드를 보고 다시 그린 것이라
  거기에 맞추면 원래 의도에서 멀어진다.
- 히어로 타일 뒤의 후광·별 장식이 **금 간 글자처럼 읽힌** 적이 있다. 글자 바로 뒤에는
  질감을 두지 않는다.
- Space Grotesk의 tabular "1"이 **깨진 글자처럼 보였다.** 라틴 글꼴(Plus Jakarta Sans,
  Space Grotesk)은 숫자·영문에만 쓰고(`SGTypography.latin/stat`), 한글은 시스템 글꼴을 쓴다.
- 고정 크기 세계관 라벨이 **큰 글자 설정에서 탭 바와 헤더를 화면 밖으로 밀었다.**
  라벨은 접히거나 사라져야 한다(`ViewThatFits`). 단 `SGWorldEyebrow`/`SGWorldTag`는
  옆에 `Spacer`가 있으면 아예 사라지므로, 형제 그룹에 `.layoutPriority(1)`을 준다.
- iOS 26의 `TabView`는 시스템 탭 바가 새어 나온다. 지금 구조(ZStack + `StitchTabBar`)를 유지한다.
- 이 Mac은 메모리 8GB다. 시뮬레이터는 한 번에 하나만 띄우고 웹 개발 서버와 같이
  돌리지 않는다. 첫 실행은 20~60초 걸리니 스크린샷 전에 충분히 기다린다.

## 3. 작업 순서

### 3-1. 진단 (코드 수정 전)

- 시뮬레이터(iPhone 16, `-SGSeedFixture figma -SGToday 2026-03-14`)에서 홈·캘린더·급여·
  내 정보를 일반/워리어 × 라이트/다크로 캡처한다. 같은 화면의 Stitch `screen.png`와 나란히 놓는다.
- "워리어인데 일반과 거의 같아 보이는 곳"을 화면별로 3~5개씩 적는다.
  (지난 감사: 워리어 라이트는 일반 라이트와 거의 구분이 안 되고 워리어 다크는 색만 바뀐 상태였다.)

### 3-2. 방향 세 가지 → 하나 고르기

- 서로 확실히 다른 방향 세 가지를 짧게 제안한다. 각 방향마다 핵심 장치 하나
  (예: 문장(紋章) 테두리를 두른 히어로, 깃발형 섹션 머리, 인장형 아이콘 타일, 별자리형 이정표),
  색 4~6개(16진수 값), 타이포 규칙, 움직임 규칙(Reduce Motion일 때 무엇이 남는지)을 적는다.
- 스스로 하나를 고르고 이유를 두 줄로 적는다. 사용자에게 묻지 말고 진행한다.
  다만 1장의 금지 사항과 충돌하면 그 방향은 버린다.

### 3-3. 토큰부터

- 색·장식 토큰을 먼저 정한다. 같은 값을 세 군데에 맞춘다:
  `Palette.swift`(`SGColor`, `warrior:`·`warriorHighContrast:`), `theme-warrior.css`,
  Figma `SG · Color` 변수의 Warrior Light/Dark 모드(Figma MCP가 있으면 갱신하고 없으면 보고에 남긴다).
- 새 장식 토큰은 일반 테마에서 투명으로 둔다.

### 3-4. 컴포넌트 → 화면

- 장치는 컴포넌트로 만든다(`SGDesignSystem`에). 화면 코드에 그리기 코드를 흩뿌리지 않는다.
- iOS와 웹을 **같은 PR에서 같이** 맞춘다. 웹에는 워리어 홈·달력·급여·내 정보가 있다.
- 홈의 새 요소(설정 체크리스트 카드, 남은 병가 타일, 공가·특별휴가·출장 빠른 기록)도
  워리어에서 어색하지 않은지 본다.

### 3-5. 문구

- 새로 생기는 한국어는 해요체로 쓰고 `node ~/dev/korean-language-quality/bin/kolint.mjs --genre ux`로 검사한다.
- 세계관 영어 라벨은 짧은 대문자 아이브로만 쓴다. 문장으로 쓰지 않는다.

## 4. 검증 (보고에 각각 명령과 결과를 적는다)

```bash
cd apps/ios/Packages/SuperGongikKit && swift test --jobs 2
cd apps/ios && xcodebuild -project SuperGongik.xcodeproj -scheme SuperGongik \
  -destination 'platform=iOS Simulator,name=iPhone 16' CODE_SIGNING_ALLOWED=NO test
apps/ios/scripts/ui-flows.sh "iPhone 16" <out>          # Figma 비교는 참고용(ADVISORY)
pnpm -r test && (cd apps/web && npx tsc --noEmit -p . && npx eslint src tests --max-warnings=0)
node scripts/release-gate-horizon.cjs                    # 웹 빌드 후 서버를 띄우고 실행
```

- 스크린샷: 일반·워리어 × 라이트·다크 × (빈 데이터, 샘플 데이터), 그리고 워리어로
  큰 글자(Accessibility XXL)와 고대비. 일반 테마 캡처가 작업 전과 같은지 비교한다.
- Reduce Motion을 켰을 때 장식이 멈춰 있는지 확인한다.
- 시뮬레이터 설치는 QA bundle id(`SG_BUNDLE_ID=app.supergongik.qa20261025`)로만 한다.
  사용자의 실제 설치본은 지우지 않는다.
- Figma 기준 이미지는 자동으로 바꾸지 않는다. 의도한 차이는
  `docs/design/figma-reference/deviations.json`에 이유를 적는다.

## 5. 마무리

- 커밋은 작게, 메시지에 무엇을 왜 바꿨는지 적는다. `.xcodeproj`, `build/`, `Local.xcconfig`는 커밋하지 않는다.
- `git push -u origin design/warrior-v2` 뒤에 draft PR을 연다. PR 설명에 고른 방향, 버린
  두 방향과 이유, 화면별 전후 캡처를 넣는다.
- 보고 형식: ① 고른 방향과 이유 ② 바뀐 화면(전후 캡처) ③ 확인한 것(명령과 결과)
  ④ 못 한 것과 이유 ⑤ 사용자가 폰에서 직접 볼 것 3개 이내.
