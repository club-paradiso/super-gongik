import { SERVICE_EVENT_TYPE_LABELS } from "@super-gongik/domain";

import type {
  EventTypeClassificationLevel,
  ImportWarning,
  ImportableServiceEventType,
} from "./types";

const EVENT_TYPE_SYNONYMS: Array<{
  type: ImportableServiceEventType;
  labels: string[];
}> = [
  {
    type: "ANNUAL_LEAVE",
    labels: ["연가", "연차", "annualleave"],
  },
  {
    type: "SICK_LEAVE",
    labels: [
      "병가",
      "질병휴가",
      "병가조퇴",
      "병가지각",
      "병가외출",
      "sickleave",
    ],
  },
  {
    type: "OFFICIAL_LEAVE",
    labels: ["공가", "공가(시간)", "officialleave"],
  },
  {
    type: "SPECIAL_LEAVE",
    labels: ["특별휴가", "특휴", "포상휴가", "specialleave"],
  },
  {
    type: "COMPASSIONATE_LEAVE",
    labels: ["청원휴가", "경조휴가", "가족돌봄휴가", "compassionateleave"],
  },
  {
    type: "OUTING",
    labels: ["외출", "개인외출", "허가외출", "outing"],
  },
  {
    type: "LATE_ARRIVAL",
    labels: ["지각", "허가지각", "late", "latearrival"],
  },
  {
    type: "EARLY_LEAVE",
    labels: ["조퇴", "허가조퇴", "earlyleave"],
  },
  {
    type: "EDUCATION",
    labels: ["교육", "복무기본교육", "직무교육", "education"],
  },
  {
    type: "TRAINING",
    labels: ["훈련", "훈련소", "군사교육", "군사교육소집", "training"],
  },
  {
    type: "SERVICE_SUSPENSION",
    labels: ["복무중단", "분할복무", "servicesuspension"],
  },
  {
    type: "SERVICE_ABSENCE",
    labels: ["복무이탈", "무단결근", "serviceabsence"],
  },
  {
    type: "EXCESS_ANNUAL_ABSENCE",
    labels: ["연가초과결근", "연가초과", "excessannualabsence"],
  },
];

/**
 * Half-day annual-leave notations (after normalization, without 오전/오후).
 * The domain records only annual leave in the HALF_DAY unit (반일연가 2회 =
 * 연가 1일, split at 14:00), so every notation here is annual leave.
 */
const HALF_DAY_ANNUAL_CORES = new Set([
  "반가",
  "반차",
  "반일연가",
  "연가반일",
  "반일연차",
  "연차반일",
]);

const HALF_DAY_MARKERS = ["반일", "반차", "반가"] as const;

/** Width, case, whitespace (incl. NBSP / zero-width) and punctuation. */
function normalizeLabel(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(
      /[\s\u200b-\u200d\u2060\ufeff_\-./()[\]{}:,~\u00b7\u318d\u119e\u30fb\u2027]+/g,
      "",
    );
}

const LABELS = EVENT_TYPE_SYNONYMS.flatMap((candidate) =>
  candidate.labels.map((label) => ({
    type: candidate.type,
    label,
    normalized: normalizeLabel(label),
  })),
);

function exactLabel(normalized: string) {
  return LABELS.find((label) => label.normalized === normalized) ?? null;
}

export interface EventTypeClassification {
  eventType: ImportableServiceEventType | null;
  level: EventTypeClassificationLevel;
  confidence: number;
  warnings: ImportWarning[];
  halfDayHint: boolean;
  halfDayPart: "AM" | "PM" | null;
}

/** Levels whose rows may be pre-selected for commit without the user. */
export const AUTO_SELECTABLE_CLASSIFICATIONS: readonly EventTypeClassificationLevel[] =
  ["EXACT", "NORMALIZED", "HALF_DAY_RECOGNIZED"];

export function isAutoSelectableClassification(
  level: EventTypeClassificationLevel,
): boolean {
  return AUTO_SELECTABLE_CLASSIFICATIONS.includes(level);
}

const CONFIDENCE: Record<EventTypeClassificationLevel, number> = {
  EXACT: 1,
  NORMALIZED: 1,
  HALF_DAY_RECOGNIZED: 1,
  USER_CONFIRMED: 1,
  AMBIGUOUS: 0.5,
  CONFLICTING: 0.3,
  UNKNOWN: 0.35,
};

function result(
  level: EventTypeClassificationLevel,
  eventType: ImportableServiceEventType | null,
  options: {
    warnings?: ImportWarning[];
    halfDayHint?: boolean;
    halfDayPart?: "AM" | "PM" | null;
  } = {},
): EventTypeClassification {
  return {
    eventType,
    level,
    confidence: CONFIDENCE[level],
    warnings: options.warnings ?? [],
    halfDayHint: options.halfDayHint ?? false,
    halfDayPart: options.halfDayHint ? (options.halfDayPart ?? null) : null,
  };
}

const typeLabel = (type: ImportableServiceEventType) =>
  SERVICE_EVENT_TYPE_LABELS[type];

/**
 * Classify an event-type cell. Only a known label (as written or after
 * normalization) or a known half-day annual-leave notation is trusted.
 * Anything else is at most a blocked proposal: short fragments such as
 * `휴가`, `연`, `가`, `병` are never matched against longer labels.
 */
export function classifyEventType(value: unknown): EventTypeClassification {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    return {
      ...result("UNKNOWN", null, {
        warnings: [
          {
            code: "MISSING_EVENT_TYPE",
            message: "휴가 종류가 비어 있어요.",
          },
        ],
      }),
      confidence: 0,
    };
  }

  const source = normalizeLabel(raw);
  const hasAm = source.includes("오전");
  const hasPm = source.includes("오후");
  const halfDayPart = hasAm && !hasPm ? "AM" : hasPm && !hasAm ? "PM" : null;
  const core = source.replace(/오전|오후/g, "");

  if (hasAm && hasPm) {
    return result("CONFLICTING", null, {
      warnings: [
        {
          code: "CONFLICTING_EVENT_TYPE",
          message: `오전과 오후가 함께 적혀 있어요('${raw}'). 원문을 확인해 주세요.`,
        },
      ],
    });
  }

  // Half-day annual leave: 반가, 반일연가, 연가(반일), 오후반차 …
  if (HALF_DAY_ANNUAL_CORES.has(core)) {
    return result("HALF_DAY_RECOGNIZED", "ANNUAL_LEAVE", {
      halfDayHint: true,
      halfDayPart,
    });
  }

  if (core === "반일") {
    return result("AMBIGUOUS", "ANNUAL_LEAVE", {
      halfDayHint: true,
      halfDayPart,
      warnings: [
        {
          code: "AMBIGUOUS_EVENT_TYPE",
          message:
            "'반일'만 적혀 있어 어떤 휴가의 반일인지 알 수 없어요. 반일 연가가 맞는지 확인해 주세요.",
        },
      ],
    });
  }

  const marker = HALF_DAY_MARKERS.find((item) => core.includes(item));
  if (marker) {
    const rest = exactLabel(core.split(marker).join(""));
    if (rest?.type === "ANNUAL_LEAVE") {
      return result("HALF_DAY_RECOGNIZED", "ANNUAL_LEAVE", {
        halfDayHint: true,
        halfDayPart,
      });
    }
    if (rest) return halfDayWithoutUnit(rest.type);
  }

  // A known label plus only 오전/오후 (e.g. "오전연가", "오후 병가").
  if (core !== source) {
    const label = exactLabel(core);
    if (label?.type === "ANNUAL_LEAVE") {
      return result("AMBIGUOUS", "ANNUAL_LEAVE", {
        halfDayHint: true,
        halfDayPart,
        warnings: [
          {
            code: "AMBIGUOUS_EVENT_TYPE",
            message:
              "오전·오후 표시는 있지만 반일 표기가 없어요. 반일 연가가 맞는지 확인해 주세요.",
          },
        ],
      });
    }
    if (label) return halfDayWithoutUnit(label.type);
  }

  const exact = LABELS.find((label) => label.label === raw);
  if (exact) return result("EXACT", exact.type);
  const normalized = exactLabel(source);
  if (normalized) return result("NORMALIZED", normalized.type);

  // The cell contains known labels with other text around them. Keep only
  // the longest matches ("연가초과" wins over the "연가" inside it).
  const contained = LABELS.filter(
    (label) =>
      label.normalized.length >= 2 && source.includes(label.normalized),
  );
  const maximal = contained.filter(
    (label) =>
      !contained.some(
        (other) =>
          other.normalized.length > label.normalized.length &&
          other.normalized.includes(label.normalized),
      ),
  );
  const types = [...new Set(maximal.map((label) => label.type))];

  if (types.length === 1) {
    return result("AMBIGUOUS", types[0]!, {
      warnings: [
        {
          code: "AMBIGUOUS_EVENT_TYPE",
          message: `정확한 종류 표기가 아니에요('${raw}'). ${typeLabel(types[0]!)}일 수 있으니 확인한 뒤 선택해 주세요.`,
        },
      ],
    });
  }
  if (types.length > 1) {
    return result("CONFLICTING", null, {
      warnings: [
        {
          code: "CONFLICTING_EVENT_TYPE",
          message: `여러 종류가 함께 적혀 있어요(${types.map(typeLabel).join("·")}). 하나를 골라 주세요.`,
        },
      ],
    });
  }

  return result("UNKNOWN", null, {
    warnings: [
      {
        code: "UNRECOGNIZED_EVENT_TYPE",
        message: `'${raw}'가 어떤 휴가인지 알 수 없어요. 종류를 골라 주세요.`,
      },
    ],
  });
}

/** A half-day mark on a type the domain cannot record in half days. */
function halfDayWithoutUnit(
  type: ImportableServiceEventType,
): EventTypeClassification {
  return result("AMBIGUOUS", type, {
    warnings: [
      {
        code: "AMBIGUOUS_HALF_DAY",
        message: `${typeLabel(type)}에는 반일 단위가 없어요. 사용 시간을 분으로 입력하거나 종류를 확인해 주세요.`,
      },
    ],
  });
}
