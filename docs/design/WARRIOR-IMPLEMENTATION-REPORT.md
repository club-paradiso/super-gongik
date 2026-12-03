# Warrior theme — implementation report

- Date: 2026-10-13 · branch `feat/warrior-theme-completion` (from `main` @ `6247351`)
- Figma: [SUPER GONGIK · MASTER](https://www.figma.com/design/hy0KYmsJxVzj2JwJtbfIpS)
- Related: [WARRIOR-COMPLETION-MATRIX.md](./WARRIOR-COMPLETION-MATRIX.md) (audit, matrix, direction), [FIGMA-SOURCE-OF-TRUTH.md](./FIGMA-SOURCE-OF-TRUTH.md), [SCREEN-MAP.md](./SCREEN-MAP.md), [DESIGN-SYSTEM-MAPPING.md](./DESIGN-SYSTEM-MAPPING.md)

This is presentation work. No file in `packages/domain`, `packages/rules`, `packages/importer` or `packages/native-core` changed, and no number, rule, schema or persisted document changed. The theme stays a per-device (iOS) or per-browser (web) preference outside the synced document.

## 1. What changed and why

Before: Warrior was a palette swap on iOS (Warrior Light was hard to tell from standard light), had 7 of 16 states in Figma, and did not exist on the web.

| Area           | Before                                           | After                                                                                                                                                                                 |
| -------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity       | Palette only; light nearly identical to standard | Vellum canvas + lavender hairlines (light), midnight + gold (dark); crest-framed hero with halo arcs; banner section heads; sigil icon tiles; gilded today ring; quarter markers      |
| Figma coverage | 7 Warrior frames, placeholder icons              | 21 Warrior screen states + 8 Warrior secondary flows + 2 state boards; 7 new Standard secondary flows; 35 icon components; theme-driven components                                    |
| iOS            | `SGTheme` palette, eyebrows                      | + ornament tokens (`SGToken(warriorOnly:)`), `SGTheme.showsOrnaments`, `SGHeroCrest`, ornaments inside `SGSectionHeader`/`SGIconTile`/`SGDateTile`/`SGProgressBar`/`SGHeroBackground` |
| Web            | No theme                                         | `data-theme` (boot script, no flash), picker in 내 정보 › 화면 설정, `theme-warrior.css`, `WorldEyebrow`                                                                              |

## 2. Figma (node links)

All links are `https://www.figma.com/design/hy0KYmsJxVzj2JwJtbfIpS?node-id=<id with - for :>`.

| What                          | Where                                                                                                                                          |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Variables                     | `SG · Color` + 4 ornament variables; Warrior Light canvas refined; new collection `SG · Theme` (Standard/Warrior)                              |
| Components changed            | page 51: `SGSectionHeader` `103:92`, `SGIconTile` `104:8` (Symbol swap), `SGDateTile` `104:16`, `SGProgressBar` `104:5`, `SGHeroCard` `105:73` |
| Icons                         | page 51 frame "Icons · SF Symbol stand-ins" (35 `Icon / <symbol>`)                                                                             |
| Component review (3 themes)   | page 51 `120:3712`                                                                                                                             |
| Warrior screens               | page 52 row "Warrior 테마" — node list in [SCREEN-MAP.md](./SCREEN-MAP.md)                                                                     |
| Secondary flows (both themes) | page 52 보조 화면 rows (`125:2039` … `125:2454`, Warrior `125:7666` … `125:8079`)                                                              |
| Warrior state boards          | page 53 `125:8178`, `125:8241`                                                                                                                 |
| Spec & QA record              | page 55 `125:8485`                                                                                                                             |
| Superseded Warrior row        | page 99, label `125:8484`                                                                                                                      |

Design QA (page 55): two pre-existing clipped rows fixed in both themes (휴가 needs-confirmation, 온보딩); remaining unbound fills are system controls only; no text under 11 pt; every frame sets its modes.

## 3. Implementation mapping

| Ornament         | Figma                                   | iOS                                     | Web                                                      |
| ---------------- | --------------------------------------- | --------------------------------------- | -------------------------------------------------------- |
| Hero crest frame | `SGHeroCard` Warrior `Crest frame`      | `SGHeroCrest` overlay in `HeroCard`     | `.hero::after`                                           |
| Hero halo arcs   | `Halo 1/2 (Warrior)`                    | `SGHeroBackground` (Warrior)            | `.hero::before` (border + outline)                       |
| Progress markers | `SGProgressBar` `Marker 25/50/75%`      | `SGProgressBar(markers:)`               | `.hero-bar::after`                                       |
| Section banner   | `SGSectionHeader` `Banner (Warrior)`    | `SGSectionHeader` when `showsOrnaments` | `h2::before` on home cards, quick actions, profile heads |
| Sigil ring       | `SGIconTile` stroke `ornament/soft`     | `SGIconTile` overlay                    | `.quick-actions__icon` inset shadow                      |
| Today ring       | `SGDateTile Today=true` stroke          | `SGDateTile` overlay                    | `.month-cell.is-today .month-cell__day`                  |
| World-language   | `Show eyebrow` + `theme/world-language` | `SGWorldEyebrow`                        | `WorldEyebrow` + `.world-eyebrow`                        |

## 4. Intentional differences

| Difference                                                                        | Why                                                                                 |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| iOS tab bar is the system Liquid Glass bar; Figma `AppTabBar` is a flat reference | System-owned (unchanged from 2026-10-07)                                            |
| Web has 4 tabs (홈/캘린더/급여/내 정보), iOS 5                                    | Existing information architecture per platform; a theme never changes navigation    |
| Web stat-card eyebrows hide when the card is narrower than 220 px                 | The Korean label must stay on one line (iOS uses layout priority for the same rule) |
| Web ledger heads have no banner bar                                               | They already lead with an accent icon; a bar would be a second marker               |
| Web money tab has no SUPPLY LEDGER eyebrow                                        | The web money list has no section title to carry it                                 |
| Widgets draw the progress bar without markers                                     | Legibility at widget sizes                                                          |
| Figma icons are lucide stand-ins                                                  | Figma has no SF Symbols; names match the symbol the app renders                     |
| Figma text uses Noto Sans KR                                                      | Pretendard is not installed in the Figma environment (unchanged)                    |

## 5. Verification

Run on this branch, macOS with Xcode 26.3 and the iOS 26.3 Simulator.

| Check                                                                                                                    | Result                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint` · `pnpm format:check` · `pnpm typecheck`                                                                     | pass                                                                                                                                                                                                                                          |
| `pnpm test`                                                                                                              | pass — domain 233, rules 119, importer 20, native-core 42, web 90 (+7 skipped integration). New: `apps/web/tests/theme.test.ts` (4)                                                                                                           |
| `pnpm build` (Next 16)                                                                                                   | pass                                                                                                                                                                                                                                          |
| `swift test` (`SuperGongikKit`)                                                                                          | pass — 51 tests in 12 suites, incl. `ContrastTests` with the new Warrior Light values and new `ThemeOrnamentTests`                                                                                                                            |
| `xcodebuild … build` (Debug, iOS Simulator)                                                                              | pass, no warnings from the changed files                                                                                                                                                                                                      |
| `xcodebuild … test` (app unit tests, iPhone 16 simulator)                                                                | pass — 12 tests in 4 suites (incl. theme preference persistence), `** TEST SUCCEEDED **`                                                                                                                                                      |
| Native screenshots, iPhone 16 (393 pt): every tab in Standard/Warrior × light/dark, Accessibility XXL, Increase Contrast | 24 + 8 recaptures reviewed; 2 defects found and fixed (XXL eyebrow clipped to "J"; month-grid today ring missing on iOS). Samples in `qa-2026/warrior/`                                                                                       |
| Web in a browser (Next dev): 320, 393, 1280 px; light/dark; theme switch and reload                                      | Warrior palette, ornaments and eyebrows render; switching applies at once and persists; Standard shows no eyebrows; no horizontal overflow at 320 px. 2 defects fixed (stat-card label wrapped by its eyebrow; double marker on ledger heads) |
| Korean UX lint (`kolint --genre ux`) on new UI strings                                                                   | 0 findings                                                                                                                                                                                                                                    |
| Figma design QA sweep (page 55)                                                                                          | see §2                                                                                                                                                                                                                                        |

Not run locally: the iPhone SE (375 pt) and iPhone 16 Plus (430 pt) rows of `apps/ios/scripts/screenshot-qa.sh`. The machine ran out of disk while creating the extra simulators; the CI job "iOS · app tests and simulator screenshot QA" runs the full 27-case matrix on the PR.

Evidence (`docs/design/qa-2026/warrior/`): `figma-warrior-light-today-before.png` / `-after.png`, `ios-*` (simulator), `web-*` (browser).

## 6. Remaining limitations

- No physical-device verification; simulator only.
- Code Connect mappings were not added (the file's plan does not allow them, unchanged from 2026-10-07).
- The journey trail from Stitch stays out: the quarter markers carry the idea without adding information Standard lacks.
- Issue #29 and the auth/sync work are out of scope.

## Warrior v2 · 야간 문장판 (2026-12-02, branch `design/warrior-v2`)

The brief ([prompts](./prompts/)) asked for a Warrior theme that reads as another
world at a glance. The diagnosis on `main` @ `84f3bd1` (iPhone 16, Figma
fixture, 2026-03-14) confirmed the 2026-10 audit: Warrior Light differed from
Standard Light by a gold hairline, a world tag and a slightly larger D-day;
Warrior Dark was the same layout recoloured. Every card kept the Standard
silhouette, so the eye read the same screen.

Presentation only, as before: no file under `packages/` changed, no number,
rule, wording of a Korean label, legal citation or disclaimer changed, and no
new Korean string was added.

### Three directions, one chosen

| Direction                                | Device                                                                                                                                      | Colours                                                                                         | Type                                                             | Motion (and what stays with Reduce Motion)                              | Decision                                                                                                                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A · 야간 문장판 (night crest plates)** | Summary cards become plates with two cut corners and gilded cut strokes; night-sky plates in both appearances; pennant heads, shield sigils | `#13173D` `#1B204E` plate, `#FDCF7C` gold, `#B48A36` bronze, `#F4F1FB` vellum, `#4F48A3` indigo | Unchanged: Hangul in Pretendard, Latin faces for digits and tags | None added. Everything is a static shape, so all of it stays            | **Chosen.** Shape is what the earlier colour-only passes lacked, it is Stitch's dark HUD carried into Light, and it needs no motion and no texture behind text                            |
| B · 양피지 지도 (parchment atlas)        | Warm parchment canvas, ink hairlines, compass ticks on card edges                                                                           | `#F5EEDD` `#FFFBF1` `#DDCFAE` `#3A338A` `#8A5200`                                               | Same                                                             | None                                                                    | Rejected: leaves Stitch's lavender/navy palette (the stated reference), and a warm canvas sits too close to the warning tint (`#FFF2DC`), weakening a state colour                        |
| C · 네온 HUD                             | Scanlines, glowing brackets, mono labels on every card                                                                                      | `#090C1C` `#34D399` `#8D86F2` `#FDCF7C` `#FDA870`                                               | Space Grotesk for more labels                                    | Pulses and sweeps on most cards; with Reduce Motion little would remain | Rejected: the identity would live in motion and glow, texture would sit behind text (the "cracked text" trap), Space Grotesk digits were a known defect, and Light mode cannot carry neon |

### What was built

| Device              | iOS (`SGDesignSystem/Crest.swift`)                             | Web (`theme-warrior.css`)                                    | Where                                                                                                                                   |
| ------------------- | -------------------------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Crest plate, night  | `sgPlate(cornerRadius:)`, `SGCard(plate: .night)`              | `--crest-clip`, `--crest-stroke`, night token scope          | 홈 오늘 기록하기 · 복무 현황 tiles · 실질 복무일수; 캘린더 month switcher · summary · grid; web stat cards · quick actions · month card |
| Crest plate, vellum | `sgPlate(tone: .vellum)`, `SGCard(plate: .vellum)`             | same clip on `.home-card`, `.home-setup`                     | 홈 설정 체크리스트, agenda rows                                                                                                         |
| Crest on a sky card | `sgHeroPlate(cornerRadius:)`                                   | `--plate-fill` keeps the sky                                 | 급여 summary, 내 복무 card, 한눈에 보기 strip, journey note, onboarding hero; web pay summary, character card                           |
| Cut tile            | `SGTheme.tileShape(cornerRadius:)`                             | `clip-path` on today and the active tab icon                 | today / selected day, tab bar plate, quick-record buttons                                                                               |
| Pennant head        | `SGBannerHeader`, `SGPennantShape`                             | pennant `::before` (was a 3 px bar)                          | 홈 section heads; web summary heads                                                                                                     |
| Ribbon tag          | `SGWorldTag` on `SGRibbonShape`                                | —                                                            | every world tag (Warrior only)                                                                                                          |
| Shield sigil        | `SGSigil`, `SGShieldShape`                                     | `.quick-actions__icon` clip                                  | 복무 현황 tile icons; web quick actions                                                                                                 |
| Tokens              | `SGColor.crestEdge`, `crestEdgeSoft` (`SGToken(warriorOnly:)`) | `--crest-edge`, `--crest-edge-soft` (`transparent` in :root) | same values on both platforms: bronze `#B48A36` (45 % for the hairline) on vellum, gold `#FDCF7C` at 90 % / 32 % on a night plate       |

A night plate sets its content to the dark palette, so every token inside it
resolves to the Warrior Dark value that `ContrastTests` already checks; the
plate's fill is exactly `surfaceRaised → surface` of Warrior Dark. Forms,
sheets, the leave ledger and the pay statement keep the plain palette.

Also fixed while there: the hero crest was a full rounded rectangle whose top
corners crossed the hero's pills (it is square at the top now), the halo arcs
that ran behind the 급여 badge are gone, and the REMAINING DUTY DAYS eyebrow
has a navy edge so it stays readable over the artwork.

Not changed: the Standard theme. Every new component draws the rounded
surface the screen drew before when the theme is Standard, and the web rules
are all under `[data-theme="warrior"]`.

### Verification (this Mac, Xcode 26.3, iOS 26.3 Simulator, iPhone 16)

| Check                                                                                                             | Result                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `swift test --jobs 2` (`SuperGongikKit`)                                                                          | pass — 85 tests in 18 suites, incl. the two new ones (crest corners ≥ 3:1 on vellum and on a night plate; plate geometry and Standard tile = rounded rectangle)                                           |
| `xcodebuild … -scheme SuperGongik … test` (iPhone 16 simulator)                                                   | pass — 37 tests in 13 suites, `** TEST SUCCEEDED **`                                                                                                                                                      |
| `pnpm -r test`                                                                                                    | pass — domain 345, importer 119, rules 199, native-core 64, web 271 (+8 skipped)                                                                                                                          |
| `npx tsc --noEmit -p .` · `npx eslint src tests --max-warnings=0` (apps/web) · `pnpm format:check`                | pass                                                                                                                                                                                                      |
| `next build`, `next start`, `node scripts/release-gate-horizon.cjs` (playwright 1.55.0 as in CI)                  | pass — 320–1280 px, light/dark, reduced motion, token contrast. The gate runs the Standard theme only                                                                                                     |
| Standard unchanged: 홈·급여·내 정보 light and dark, 캘린더 dark, before (`84f3bd1`) vs after, same build settings | identical except the header's and the hero pill's pulsing dot (a running animation): no other pixel differs by more than 6/255. 캘린더 Standard Light had no usable "before" capture and was not compared |
| Warrior screenshots: light/dark × 홈 (three scroll positions) · 캘린더 · 급여 · 내 정보; onboarding (empty store) | reviewed; samples in `qa-2026/warrior-v2/`                                                                                                                                                                |
| Accessibility XXL (Warrior Light 홈, 급여)                                                                        | plates grow with the text, nothing clipped; 캘린더 at XXL was captured mid-launch and not reviewed                                                                                                        |
| Increase Contrast (Warrior Light/Dark 홈, Dark 캘린더)                                                            | cut strokes and hairline at full strength, text unchanged                                                                                                                                                 |
| Reduce Motion (Warrior Dark 홈)                                                                                   | two captures 3 s apart are pixel-identical; with it off the hero differs (stars, drift) — the new shapes add no motion either way                                                                         |
| Web Warrior (webkit, 393 px, light/dark × 홈·캘린더·급여·내 정보)                                                 | plates, pennants, shield and cut tiles render; pay statement stays plain                                                                                                                                  |
| Korean UX lint                                                                                                    | not run: no Korean string was added or changed                                                                                                                                                            |
| Figma `SG · Color`                                                                                                | `ornament/crest-edge` (`260:2`), `ornament/crest-edge-soft` (`260:3`) added: transparent in Light/Dark, the values above in Warrior Light/Dark. Page 52 frames are not redrawn (see `deviations.json`)    |

`apps/ios/scripts/ui-flows.sh "iPhone 16"`: **PASS** on 2026-12-03 —
executed 14, passed 14, failed 0 (66 captures), run after merging `main`
(`163bb79`) with one simulator booted. The first attempt on 2026-12-02 did
not complete: with three simulators booted on this 8 GB Mac (load average 39) it timed out with "main thread busy for 30.0s". On CI the same day
`testExtraQuickRecordsOpenTheirType` failed on iPhone 16; that was a bug on
`main` (공가 opened as 연가), fixed by #134 and merged here. The advisory
Figma comparison was not reviewed.

Evidence: `qa-2026/warrior-v2/ios-*.jpg` (Standard Light before · Warrior
Light before · Warrior Light after · Warrior Dark after; the Standard 캘린더
panel is a launch frame), `ios-xxl-contrast.jpg`, `web-*.jpg`.

Not verified: a physical device; iPhone SE and 16 Plus widths; VoiceOver by
ear (the shapes are `accessibilityHidden` and add no element); the web at
desktop width in Warrior; the discharge-day and completed home states.

### Second pass (2026-12-03, owner review on the phone)

The owner found the layout rough: "buttons cover the screen". Reviewed on the
simulator at the phone's width (393 pt) against the iOS guidance of the
`impeccable` skill (one clear action per view, controls never crowding
content, consistent containers):

| Found                                                                                                                         | Change                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 홈: the nine quick-record buttons filled the lower half of the first screen; nothing else of the day was visible              | One row that scrolls sideways (fourth button cut by the edge); the checklist and agenda now start on the first screen. Both themes |
| 홈 (Warrior): a dark tray directly under the dark hero merged with it, and the light tab bar cut through the dark button wall | The tray is a vellum plate, as in Stitch's light tray under the hero                                                               |
| 캘린더: three add controls on one screen (header +, 이 날에 기록 추가, a filled 기록 추가 beside 다가오는 일정)               | The third one is gone. Both themes                                                                                                 |
| 캘린더 (Warrior): rounded cards (day panel, upcoming rows) between crest plates                                               | They are vellum crest plates; the section head matches 홈                                                                          |

No string was added; 기록 추가 beside 다가오는 일정 was removed.

Verified: `xcodebuild … -scheme SuperGongik … test` 37 of 37; `ui-flows.sh
"iPhone 16"` 13 of 14, the one failure being
`testQuickRecordPersistsAcrossRelaunch` ("the editor did not close after
saving"), which then passed 3 of 3 with `-test-iterations 3` on the same
build — a timing flake, not the tray (the test that taps the off-screen 공가
button in the scrolling row passed). Screens checked on the simulator in
Warrior Light and Dark; evidence `qa-2026/warrior-v2/ios-home-second-pass.jpg`
(before · after light · after dark). Standard was not re-captured for this
pass, and the web has no nine-button tray, so it is unchanged.

### Third pass (2026-12-03): 급여 and 내 정보

| Found                                                                                                           | Change                                                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 급여: four full-width buttons of equal weight in a row (근무일 확인, two inputs, 복무 설정 전체 열기)           | The inputs are list rows with a chevron inside the card; 근무일 확인 stays the one button. Both themes |
| 급여: the first component tile stood taller than the others, and 상병 상당 appeared twice                       | Equal heights; the rank shows once, on the line under the tiles. Both themes                           |
| 급여 · 내 정보 (Warrior): stars landed on the 기본 보수만 badge and card labels                                 | `SGHeroBackground(stars:)` is off by default; onboarding and the lock screen ask for stars             |
| 내 정보: a full section gap between the title and the card; the page sat further in than the other tabs         | One section; the side gutter matches. Both themes                                                      |
| 내 정보 (Warrior): CHARACTER shown twice; the card half cut, half round because the grouped list clips its rows | One label; the card is a rounded card with a gilded edge                                               |

No string was added. Verified: `swift test` 85 of 85, app tests 37 of 37;
evidence `qa-2026/warrior-v2/ios-pay-profile-third-pass.jpg`.
`ui-flows.sh "iPhone 16"`: 12 of 14 on this Mac. `testDuplicateAnnualLeaveIsRefused`
then passed 2 of 2 on rerun; `testCaptureFigmaScreens` passed 1 of 2, failing
with a different XCUITest timeout each time ("evaluating UI query",
"synthesizing event") — host timeouts on this machine, left to CI.
