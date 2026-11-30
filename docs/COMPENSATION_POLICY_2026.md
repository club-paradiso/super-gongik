# 2026 Compensation Policy Closure (Issue #6)

Status as of 2026-09-24. This document classifies every compensation component
by what the primary sources establish. It also records exactly what the app
calculates and what it refuses to calculate.

## Sources

All sources are stored under `docs/sources/2026/`. `SHA256SUMS` lists every
file. `packages/rules/compensation/2026.json` pins the hashes, and
`packages/rules/tests/compensation-closure.test.ts` re-hashes every file.

| Source                                          | Authority / type    | Identifier                                   | Published  | Effective  | File                                                   |
| ----------------------------------------------- | ------------------- | -------------------------------------------- | ---------- | ---------- | ------------------------------------------------------ |
| 병역법 시행령 제62조                            | 대통령령            | 법령ID 003626, MST 288957                    | 2026-08-25 | 2026-08-28 | `byeongyeokbeop-siheangryeong-62.txt`                  |
| 공무원보수규정 제4조제6호·제22조·별표 13 비고 6 | 대통령령            | MST 288433; 별표 13 개정 2026.1.2. 제36013호 | 2026-07-30 | 2026-08-01 | `gongmuwon-bosu-gyujeong.txt`                          |
| 공무원보수규정 부칙 <제36013호> 제2조           | 대통령령            | MST 282469                                   | 2026-01-02 | 2026-01-02 | same file                                              |
| 사회복무요원 복무관리 규정 제18조·제41조        | 병무청훈령 제2206호 | 행정규칙일련번호 2100000284594               | 2026-04-23 | 2026-04-23 | `bokmugwalli-gyujeong-41.txt`                          |
| 국고금 관리법 제47조                            | 법률                | MST 276079                                   | 2025-10-01 | 2026-01-02 | `gukgogeum-gwallibeop-47.txt`                          |
| 2026년도 사회복무요원 보수 등 지급 기준         | 병무청 사회복무국   | 원본 파일명 `…(누리집 게시).hwpx`            | 2026-01-05 | 2026       | `mma-2026-bosu-jigeup-gijun.hwpx` (+ `.extracted.txt`) |

### Retrieval paths

- **The four statute and regulation texts** were retrieved on 2026-09-24
  through the 법제처 open API.
- **The MMA HWPX** (30,207 bytes, SHA-256
  `f4bff691605807f8b20ac2c7034b0dbb052f899a2417236424cdf0faf1bfb158`) was
  supplied by the user on 2026-09-24.
  - The user's external check reports that the official MMA page shows the
    same title, posting date and attachment name, and a size of about 30 KB.
  - The stored bytes are **not server-verified**.
  - A direct request to the official attachment endpoint
    `boardFileDown.do?gesipan_id=16&gsgeul_no=1517395&ilryeon_no=1` was
    blocked from the build environment (`CONNECT tunnel failed, response 403`
    / `EGRESS_BLOCKED`). This environment could therefore not confirm that the
    bytes are identical to the copy the server delivers.
  - The document's own metadata records `ModifiedDate 2026-01-05T04:19:02Z`.
  - The text was extracted deterministically from `Contents/section0.xml`.
    The document has no footnotes, endnotes, memos, headers or footers.

## What the MMA 2026 standard says (complete content)

1. **Base-pay table:** 이등병 소집월~~2개월 750,000; 일등병 3~~8개월 900,000;
   상등병 9~14개월 1,200,000; 병장 15개월 이상 1,500,000.
2. **Transport:** "1일 교통비: 대중교통(시내버스) 왕복이용요금(현금기준)". When a
   transfer, a long subway trip or similar adds cost, the transit-card amount
   is paid as 실비.
3. **Meal:** "1일 중식비: 9,000원(최소기준)". Each institution may pay more
   within its budget.

The standard does **not** address proration, rounding, non-payable-day arithmetic,
which days qualify for per-day allowances, or night duty. Calendar-day proration
semantics are instead supported by the governing pay definition plus official
implementation guidance; see `docs/PRORATION_EVIDENCE_2026.md`.

## Classification

| Component               | Class                                   | Treatment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base pay, full month    | CONFIRMED_BY_MULTIPLE_PRIMARY_SOURCES   | 시행령 제62조①, 규정 제41조①, 별표 13 비고 6 and the MMA table agree. The call-up month counts as month 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Prior-service credit    | CONFIRMED_BY_STATUTE_OR_REGULATION_ONLY | 제62조② lists 7 cases. The user states which 호 applies and enters the credited whole months confirmed by the institution. Unknown → NEEDS_INPUT. A period that is not whole months → GATED. The app never derives the period itself.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| First / discharge month | VERIFIED_CONTEXTUAL_EXECUTION           | 제41조⑤ supplies the structure; 공무원보수규정 제4조제6호 fixes the denominator as the calendar days in the month; official MMA/2026 implementation guidance says the calculation includes holidays. The final KRW amount is calculated only when an explicitly supported payer rounding policy is confirmed; otherwise it stays GATED.                                                                                                                                                                                                                                                                                                                                          |
| Non-payable days        | VERIFIED_CONTEXTUAL_EXECUTION           | 제41조⑥ lists the categories, and official MMA guidance pairs non-payable days with the same calendar-day daily-pay concept. Exact dated non-payable days plus an explicitly supported rounding policy unlock the calculation; a legacy yes/no flag alone never creates a deduction.                                                                                                                                                                                                                                                                                                                                                                                             |
| Meal allowance          | CONFIRMED_BY_MMA_ATTACHMENT             | 9,000 KRW/day is the 2026 **minimum** and is applied automatically. An institution amount the user enters is used only if it is ≥ 9,000; a lower amount is refused as conflicting with the source. `rateSource` distinguishes OFFICIAL_MINIMUM from USER_INPUT.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Transport               | CONFIRMED_BY_MULTIPLE_PRIMARY_SOURCES   | 제41조④ and the MMA standard define the basis: 시내버스 왕복 현금요금, or the transit-card 실비 when there is extra cost. The amount depends on the route, so the user enters it and it is labelled USER_INPUT.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Eligible days           | 병무청 공통 규정 (decision 2026-10-23)  | Working days are counted from the service period, the confirmed weekdays and the holidays confirmed by the user each month. **A full day of leave (연가·병가·공가·특별휴가·청원휴가) is FULL_DAY_LEAVE and a full day of 복무중단·복무이탈·연가초과 결근 is FULL_DAY_ABSENCE; neither earns 중식비·교통비** (병무청: "휴가, 결근 등 비근무일 미지급"). The user can still record a per-day decision for an institution that pays differently. Half-day and minute leave, outing, late arrival, early leave, education and training still need the user's decision; an undecided day blocks the day counts and the total. Night rotation and residential service are UNSUPPORTED. |
| Monthly total           | executable only when complete           | The sum of base pay, meal and transport, produced only when all three are CALCULATED. It excludes 출장 여비 and deductions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

No conflicts were found between the sources.

### Leave-type evidence (meal and transport)

| Leave type          | Meal     | Transport | Evidence                                                                                                |
| ------------------- | -------- | --------- | ------------------------------------------------------------------------------------------------------- |
| ANNUAL_LEAVE        | NOT_PAID | NOT_PAID  | 병무청 「보수 및 권익보장」: "교통비,급식비 실제 근무일에 대해 실비 지급 휴가, 결근 등 비근무일 미지급" |
| SICK_LEAVE          | NOT_PAID | NOT_PAID  | same                                                                                                    |
| OFFICIAL_LEAVE      | NOT_PAID | NOT_PAID  | same                                                                                                    |
| SPECIAL_LEAVE       | NOT_PAID | NOT_PAID  | same                                                                                                    |
| COMPASSIONATE_LEAVE | NOT_PAID | NOT_PAID  | same                                                                                                    |

**Decision (2026-10-23).** The 병무청's own explanatory page
(mma.go.kr, `docs/sources/institutions/mma-pay-page/`) states the rule above.
It is an official explanatory page rather than a 훈령, and 제41조④ itself says
only "실비". The product owner decided to apply it as the nationwide 병무청 공통
규정: institutions without public evidence of a different practice are treated
under it, and differing institution rules are corrected by the user's per-day
decision or through user reports. 경기도교육청 (2025 매뉴얼), 인천광역시교육청
(2026 지침) and 서울특별시교육청 (2026 매뉴얼) state the same rule
(`packages/rules/institutions/registry.json`).

Sources searched through the 법제처 API: 사회복무요원 복무관리 규정 (중식비·교통비
appear only in 제41조), 선거관리위원회 사회복무요원 복무관리규정 (repeats the
실비 rule) and 관세청 사회복무요원 복무관리 훈령 (no meal clause). None states a
per-leave-type rule.

## Product rules

- **Rule selection:** by the evaluated date. A month whose rule differs
  between its first and last day is refused.
- **Month confirmations:** each stores `basisFingerprint`, which covers the
  service period, the work pattern and weekdays, and the month's live records.
  It is computed by the domain command from the stored data. If the
  fingerprint changes, the month must be confirmed again. Changing a meal rate
  or a fare does not invalidate a confirmation.
- **Snapshots:** each stores the full evaluation JSON, including every source
  with its file SHA-256 and the `rateSource` of each amount. Deleting one
  leaves a tombstone, and merges never delete a live snapshot.

## Final rule-gap disposition

- **Resolved:** the divisor is the number of calendar days in the month; the
  call-up/discharge dates are included; official implementation guidance
  explicitly says holidays are included. The product no longer describes
  `근무일수` semantics as unknown.
- **Not a single nationwide rule:** final rounding/end-digit treatment depends
  on the paying body's accounting regime. For National Treasury expenditure,
  국고금 관리법 제47조 discards amounts below KRW 10. For local governments and
  certain public bodies the statute says the rule _may_ be applied, so SUPER
  GONGIK must not impose that treatment universally.
- **Conditional execution:** partial-month and non-payable-day final amounts
  are executable when the non-payable dates are either institution-confirmed
  or deterministically derived from canonical service records, and the
  rounding policy is either `NATIONAL_TREASURY_ARTICLE_47` or
  `INSTITUTION_CONFIRMED_TRUNCATE_SUB_10`. Unknown or different institution
  rules remain GATED; the app never borrows the Treasury rule as a fallback.
- **Record-derived non-payable dates:** `SERVICE_SUSPENSION`,
  `SERVICE_ABSENCE` and `EXCESS_ANNUAL_ABSENCE` feed base-pay deductions only
  when their charged dates are provable. Ordinary sick leave is counted toward
  the cumulative 30-day threshold only when the record is explicitly classified
  `ORDINARY`; `PUBLIC_DUTY` sick leave is excluded. Unknown classification,
  partial sick leave, stale attendance evidence or an ambiguous range keeps the
  deduction gated. A negative annual-leave balance is never treated by itself
  as proof of an excess-leave absence.
- **Provenance follow-up:** the stored MMA HWPX remains user-supplied with a
  recorded SHA-256; its title/date/filename/size match the official page, but
  direct server-byte comparison remains a provenance hardening task.
- 2027 and later years remain UNSUPPORTED until their own verified bundles exist.

## Year transition (2026 → 2027)

Checked 2026-11-30 (OPERATION LIBERATION 02-A, finding SG-POL-02):

- 공무원보수규정 [별표 13] 비고 6 was read from the official law database: 병 이등병 750,000 / 일등병 900,000 / 상등병 1,200,000 / 병장 1,500,000 (개정 2026. 1. 2.). This independently confirms the 2026 bundle's base-pay table.
- Queried with base date 2027-01-01, the annex is still the 2026. 1. 2. version. That does **not** make it the 2027 amount: the 2026 amounts were amended on 2026-01-02 and applied from 2026-01-01 (부칙 제2조), so a 2027 amendment can still arrive and apply retroactively.
- The MMA "2027년도 사회복무요원 보수 등 지급 기준" (meal minimum, transport basis) could not be retrieved from this environment.

So the 2027 status is recorded as `PUBLICATION_UNVERIFIED` in `packages/rules/compensation/publication-status.json`, with the evidence above. That file never supplies amounts. It only selects the explanation the app shows:

| Status                           | When                                                | Message (Korean, shown on 급여 and 홈)                                       |
| -------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------- |
| `PUBLICATION_UNVERIFIED`         | default for a year after the newest verified bundle | "2027년 보수 지급 기준을 아직 확인하지 못해 이 달 급여는 계산하지 않아요. …" |
| `NOT_YET_PUBLISHED`              | only with evidence that the standard is not out     | "2027년 보수 지급 기준이 확정되지 않아 이 달 급여는 계산할 수 없어요."       |
| `PUBLISHED_VERIFICATION_PENDING` | published, bundle not verified yet                  | "…앱에 반영하는 중이에요…"                                                   |
| `RETRIEVAL_BLOCKED`              | official text could not be read                     | "…원문을 확인하지 못해…"                                                     |

`evaluateMonthlyCompensation` returns this as `availability` (with `OUTSIDE_SERVICE_PERIOD`, `RULE_CHANGES_WITHIN_MONTH`, `BEFORE_VERIFIED_RULES` and `AVAILABLE` for the other cases). The 홈 pay card shows "2027년 보수 기준 확인 중" instead of asking the user for input they cannot give. No 2026 amount is ever reused for 2027.

To activate 2027: add `packages/rules/compensation/2027.json` with the official 별표 13 amendment and the MMA 2027 standard (sources, retrieval date, SHA-256), register it in `src/bundles.ts`, extend `tests/compensation-year-transition.test.ts` with independently derived 2027 amounts, regenerate `contracts/fixtures` (`pnpm --filter @super-gongik/native-core fixtures`) and `sg-core.js` (`build:ios`), and remove or update the 2027 entry in `publication-status.json`.
