# SUPER GONGIK Service Record Import Engine

## Goal

Allow users to import institution-provided service/attendance records and reconstruct leave usage without manually re-entering every event.

The importer is not allowed to silently convert uncertain administrative data into canonical service records. The workflow is:

```text
file -> parse -> map columns -> normalize -> classify -> validate
     -> preview -> user confirmation -> service_event commit
```

## Principles

1. Local-first parsing where browser capabilities allow it.
2. Deterministic parsing before AI.
3. AI, if added later, is a fallback classifier only for unresolved labels or structures.
4. No guessed policy values. A `반가` label (or `0.5일` of annual leave) becomes the rule-backed HALF_DAY unit — two halves equal one day — and is never converted to 240 minutes. Bare numbers such as `4` are only read when the header states the unit (`(분)`, `(시간)`, `일수`). Mixed rows such as `1일 4시간` are refused and must be split.
5. Imported events use the canonical `ServiceEvent` model. `candidateToImportDraft` produces the draft; the domain command `commitImport` writes it, using the same `planImportRows` decision (new / duplicate import / duplicate content / conflict) that the preview shows.
6. Every imported event carries batch and source metadata for audit and rollback.
7. Duplicate imports are detected with deterministic event fingerprints and, when available, the source file SHA-256.
8. Aggregate leave balances are stored as snapshots/reconciliation evidence, never expanded into fake events merely because a balance table also contains a date column.
9. Source-native row numbers are preserved whenever the file format exposes them. Title rows, blank spacer rows, and headers below row 1 must not shift audit metadata.
10. Multiple plausible XLSX worksheets are never auto-selected. Hidden helper sheets are ignored and visible candidates require an explicit user choice.

## Package

`packages/importer`

The package is intentionally dependency-light and independent of React/UI code.

### Current core

- delimited-text/CSV parser with preamble header discovery and duplicate-header preservation
- structural table-shape recognition for personal event tables versus aggregate balance snapshots
- source-row provenance when adapters expose native row numbers
- Korean/English header synonym mapping
- date parsing
- explicit hour/minute parsing
- common service-event label classification
- confidence and warning model
- SHA-256 event fingerprint
- import preview model
- duplicate-safe commit plan
- import-batch rollback selection
- generic `ImportFileAdapter` contract

### Adapters

Adapters return the same normalized table contract:

```ts
interface TabularAdapterResult {
  format: "CSV" | "XLSX" | "PDF_TEXT" | "PDF_OCR" | "UNKNOWN";
  headers: string[];
  rows: Record<string, unknown>[];
}
```

Planned adapters:

- CSV / TSV: local browser parse
- XLSX: local workbook parser, hidden-sheet exclusion, explicit multi-sheet selection, native row provenance
- HWP/HWPX: local table extraction with the same personal-table shape gate
- text PDF: local positioned-text table extraction with the same shape gate
- scanned PDF: explicit OCR path, with a privacy notice before any server-assisted processing

Input handling shared by the adapters:

- CSV/TSV bytes are decoded strictly: a BOM decides (UTF-8, UTF-16LE/BE), otherwise valid UTF-8, otherwise valid CP949/EUC-KR (WHATWG `euc-kr`). Bytes valid in neither are refused with a message instead of being decoded with replacement characters. A runtime whose `euc-kr` decoder lacks the CP949 extension (Node's ICU) refuses such files rather than corrupting them. The native client decodes UTF-8 or CP949 itself before calling the shared parser.
- Dates are civil dates: `2026-03-05`, `2026.3.5`, `2026. 3. 5.`, `2026/03/05(목)`, `2026년 3월 5일`, `20260305`, each optionally followed by a wall-clock time. Times with a zone or offset, two-digit years and bare numbers (spreadsheet serials without a date format) are not guessed. Impossible dates (`2026-02-30`) are reported as such.
- XLSX formula cells use only the value the spreadsheet app cached; formulas are never evaluated.
- Web: files over 10MB are refused (the native picker has the same limit), and XLSX/HWPX archives whose central directory declares more than 10,000 entries or 256MB uncompressed are refused before inflation.

## Column mapping

Examples of supported source labels:

- `사용일자`, `날짜`, `복무일` -> `date`
- `복무상황`, `근태`, `휴가종류` -> `eventType`
- `사용시간`, `차감시간`, `휴가시간` -> `duration`
- `비고`, `사유`, `메모` -> `note`
- `총부여`, `사용일수`, `잔여일수` -> leave snapshot fields

Mappings are confidence-scored and must be shown in import preview UI when uncertain.

## Classification

Initial deterministic mappings include:

- 연가 / 연차 / 반가 -> `ANNUAL_LEAVE`
- 병가 -> `SICK_LEAVE`
- 공가 -> `OFFICIAL_LEAVE`
- 특별휴가 / 특휴 -> `SPECIAL_LEAVE`
- 청원휴가 / 경조휴가 -> `COMPASSIONATE_LEAVE`
- 외출 -> `OUTING`
- 지각 -> `LATE_ARRIVAL`
- 조퇴 -> `EARLY_LEAVE`
- 복무기본교육 / 직무교육 -> `EDUCATION`
- 훈련소 / 군사교육소집 -> `TRAINING`

Unknown labels remain unresolved. They are not coerced to a nearby category.

Every event row carries a classification level (`EXACT`, `NORMALIZED`, `HALF_DAY_RECOGNIZED`, `AMBIGUOUS`, `CONFLICTING`, `UNKNOWN`, `USER_CONFIRMED`) and the original cell text. Only the first three are pre-selected:

- Short fragments (`휴가`, `연`, `가`, `병`) are never matched against longer labels; they stay `UNKNOWN`.
- A cell that merely contains one known label (`개인 연가`) is `AMBIGUOUS`: the type is proposed but the row is not pre-selected. A cell naming several types (`연가/병가`) is `CONFLICTING` and gets no type.
- Half-day annual-leave notations (`반가`, `반차`, `반일연가`, `연가(반일)`, `반일연차`, each optionally with `오전`/`오후`) become the HALF_DAY unit. A bare `반일`, `오전연가`, or a half-day mark on a type without a half-day unit (`병가(반일)`) is blocked; the latter is never committed as a whole day without minutes.
- A half-day label whose duration column says something else (`반가` + `1일` or `4시간`) is `CONFLICTING`.
- Choosing a type in the preview marks the row `USER_CONFIRMED`.

## Import metadata

Confirmed events should copy the commit-plan metadata into `service_event.metadata`:

```json
{
  "importBatchId": "...",
  "importSourceFormat": "CSV",
  "importSourceFileName": "복무기록.csv",
  "importFingerprint": "sha256...",
  "importConfidence": 1,
  "importSourceRowIndex": 12
}
```

This makes duplicate detection, audit display, and batch rollback possible without adding import-only columns to the canonical event table.

## Aggregate snapshots and reconciliation

A document may contain only:

```text
연가 총 28일 / 사용 8일 / 잔여 20일
```

That is evidence of a balance at a point in time, not evidence for eight specific dated leave events.

SUPER GONGIK must preserve it as a leave snapshot/reconciliation record and compare it against the event-derived ledger. If the two disagree, the UI should show the difference and request user reconciliation rather than silently rewriting history.

Day-based snapshot quantities must not be converted to minutes until the applicable unit/workday policy is known.

## Duplicate policy

Two safeguards are planned:

1. source-file SHA-256: detects the same file being imported again;
2. normalized event SHA-256: detects the same event arriving from another export/file.

The user should see how many rows are new, duplicated, and unresolved before committing.

## Rollback

A confirmed import is one batch. Undoing it soft-deletes only live `service_event` records whose metadata matches that `importBatchId`. It must not delete manually created events or events from other imports.

## Privacy

Source files can contain institution names, attendance data, names, medical references, and other personal information.

- Do not upload raw files by default.
- Parse locally whenever feasible.
- Do not persist raw source files unless a future opt-in feature explicitly requires it.
- OCR/server-assisted analysis requires a clear disclosure before transmission.
- Do not collect resident-registration numbers or detailed diagnoses.

## Status

Implemented: file picker and preview, column-mapping override, per-row type/date/minute corrections, CSV/TSV/XLSX/HWP/HWPX/text-PDF adapters, opt-in in-browser OCR, fingerprint and content duplicate protection (including against manual records), same-file warning, batch rollback, snapshot persistence and reconciliation.

Hardening now also covers title/preamble rows, duplicate headers, native XLSX/CSV row provenance, hidden workbook sheets, explicit selection when multiple visible worksheets look importable, dated balance tables, ambiguous snapshot quantities, and compensation-affecting attendance labels such as 복무중단·복무이탈·연가초과 결근.

The repository's adversarial fixtures are synthetic/anonymized layouts modeled after administrative exports. They are not claimed to be real institution-origin files without provenance.

A row that states only a start date and `N일` keeps `dayCount = N`; its end date is derived by skipping weekends and the preview says so.

Remaining:

1. Collect provenance-backed anonymized real institution exports as adapter fixtures.
2. Add same-sheet multi-table selection if real exports demonstrate that pattern.
3. Optional fallback AI classification for unresolved rows only.
