import type {
  ImportSourceFormat,
  ServiceEventType,
} from "@super-gongik/domain";

export type { ImportSourceFormat };

export type CanonicalColumn =
  | "date"
  | "eventType"
  | "duration"
  | "startTime"
  | "endTime"
  | "note"
  | "granted"
  | "used"
  | "remaining"
  | "asOfDate";

export type TabularCell = string | number | boolean | Date | null | undefined;
export type TabularRow = Record<string, TabularCell>;

/** Imports target the canonical domain vocabulary; there is no second list. */
export type ImportableServiceEventType = ServiceEventType;

export interface ColumnMapping {
  sourceHeader: string;
  target: CanonicalColumn;
  confidence: number;
}

export type TabularTableKind = "EVENTS" | "SNAPSHOT" | "UNRECOGNIZED";

export interface TableShapeAssessment {
  kind: TabularTableKind;
  score: number;
  mappings: ColumnMapping[];
}

export type ImportWarningCode =
  | "MISSING_DATE"
  | "MISSING_EVENT_TYPE"
  | "MISSING_DURATION"
  | "UNRECOGNIZED_DATE"
  | "INVALID_DATE"
  | "UNRECOGNIZED_EVENT_TYPE"
  | "AMBIGUOUS_EVENT_TYPE"
  | "CONFLICTING_EVENT_TYPE"
  | "HALF_DAY_DURATION_CONFLICT"
  | "UNRECOGNIZED_DURATION"
  | "AMBIGUOUS_HALF_DAY"
  | "AMBIGUOUS_DAY_FRACTION"
  | "AMBIGUOUS_NUMERIC_DURATION"
  | "AMBIGUOUS_SNAPSHOT_QUANTITY"
  | "EMPTY_SNAPSHOT"
  | "MIXED_DAY_AND_TIME"
  | "HALF_DAY_UNIT"
  | "LOW_CONFIDENCE";

export interface ImportWarning {
  code: ImportWarningCode;
  message: string;
}

/**
 * How a row's event type (and half-day mark) was recognized.
 *
 * - EXACT: the cell is a known label as written.
 * - NORMALIZED: a known label once width, case, spacing and punctuation are
 *   normalized (e.g. "연 가", "Annual Leave", "공가 (시간)").
 * - HALF_DAY_RECOGNIZED: a known half-day annual-leave notation ("반가",
 *   "반일연가", "연가(반일)", "오후반차" …), recorded as the HALF_DAY unit.
 * - AMBIGUOUS: only a proposal (the cell merely contains a known label, or
 *   carries a half-day mark the domain cannot record for that type).
 * - CONFLICTING: the cell names several types, or a half-day label disagrees
 *   with the duration column.
 * - UNKNOWN: nothing recognized, including fragments such as "휴가" or "연".
 * - USER_CONFIRMED: the user chose the type in the preview.
 *
 * Only EXACT, NORMALIZED and HALF_DAY_RECOGNIZED rows may be pre-selected.
 */
export type EventTypeClassificationLevel =
  | "EXACT"
  | "NORMALIZED"
  | "HALF_DAY_RECOGNIZED"
  | "AMBIGUOUS"
  | "CONFLICTING"
  | "UNKNOWN"
  | "USER_CONFIRMED";

export interface ServiceEventCandidate {
  sourceRowIndex: number;
  eventType: ImportableServiceEventType | null;
  /** How `eventType` was recognized; see `EventTypeClassificationLevel`. */
  classification: EventTypeClassificationLevel;
  /** The event-type cell as written in the source, shown in the preview. */
  sourceEventTypeLabel: string | null;
  date: string | null;
  allDay: boolean;
  durationDays: number | null;
  durationMinutes: number | null;
  startTime: string | null;
  endTime: string | null;
  /** Source says "반가" without an explicit duration: a rule-backed half day. */
  halfDay: boolean;
  halfDayPart: "AM" | "PM" | null;
  note: string | null;
  confidence: number;
  warnings: ImportWarning[];
  fingerprint: string | null;
  raw: TabularRow;
}

export interface LeaveSnapshotCandidate {
  sourceRowIndex: number;
  leaveType: ImportableServiceEventType | null;
  asOfDate: string | null;
  grantedDays: number | null;
  grantedMinutes: number | null;
  usedDays: number | null;
  usedMinutes: number | null;
  remainingDays: number | null;
  remainingMinutes: number | null;
  confidence: number;
  warnings: ImportWarning[];
  raw: TabularRow;
}

export interface ImportBatchDescriptor {
  id: string;
  fileName: string;
  sourceFormat: ImportSourceFormat;
  fileSha256: string | null;
  createdAt: string;
}

export interface ImportPreview {
  batch: ImportBatchDescriptor;
  mappings: ColumnMapping[];
  events: ServiceEventCandidate[];
  snapshots: LeaveSnapshotCandidate[];
  unresolvedRowIndexes: number[];
}

export interface TabularAdapterResult {
  format: ImportSourceFormat;
  headers: string[];
  rows: TabularRow[];
  /**
   * Source-native 1-based row indexes when the adapter can preserve them.
   * This keeps preview/audit metadata aligned with title rows and blank rows.
   */
  rowSourceIndexes?: number[];
  sourceLabel?: string | null;
}

export interface ImportFileAdapter<TInput = unknown> {
  canHandle(input: TInput): boolean;
  parse(input: TInput): Promise<TabularAdapterResult>;
}
