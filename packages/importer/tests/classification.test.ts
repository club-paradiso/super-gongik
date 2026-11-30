import { describe, expect, it } from "vitest";

import {
  BLOCKING_WARNING_CODES,
  buildImportDrafts,
  buildImportPreview,
  classifyEventType,
  createImportBatchDescriptor,
  mapColumns,
  normalizeEventRow,
  parseDelimitedText,
  type ImportPreview,
} from "../src";

// SG-IMP-01 / SG-IMP-02: event-type classification must never turn a short,
// partial or half-day label into a confident whole-day record.

const batch = createImportBatchDescriptor({
  id: "classification",
  fileName: "classification.csv",
  sourceFormat: "CSV",
  createdAt: "2026-11-30T00:00:00.000Z",
});

async function previewOf(labels: string[], extraColumn?: string[]) {
  const header = extraColumn ? "날짜,종류,사용시간" : "날짜,종류";
  const lines = labels.map((label, index) => {
    const day = String(index + 2).padStart(2, "0");
    const base = `2026-03-${day},${label}`;
    return extraColumn ? `${base},${extraColumn[index] ?? ""}` : base;
  });
  return buildImportPreview(
    parseDelimitedText([header, ...lines].join("\n")),
    batch,
  );
}

function rowFor(preview: ImportPreview, label: string) {
  const event = preview.events.find((item) => item.raw["종류"] === label);
  if (!event) throw new Error(`no row for ${label}`);
  return event;
}

function isBlocked(preview: ImportPreview, label: string) {
  const event = rowFor(preview, label);
  return preview.unresolvedRowIndexes.includes(event.sourceRowIndex);
}

describe("SG-IMP-01 short or partial labels are never guessed", () => {
  it.each(["휴가", "연", "가", "병", "공", "외", "반"])(
    "'%s' is not classified as any leave type",
    (label) => {
      const result = classifyEventType(label);
      expect(result.eventType).toBeNull();
      expect(result.level).toBe("UNKNOWN");
      expect(result.warnings.map((warning) => warning.code)).toContain(
        "UNRECOGNIZED_EVENT_TYPE",
      );
    },
  );

  it("does not pre-select 휴가 / 연 / 가 / 병 rows for commit", async () => {
    const labels = ["휴가", "연", "가", "병"];
    const preview = await previewOf(labels);
    for (const label of labels) {
      expect(rowFor(preview, label).eventType).toBeNull();
      expect(isBlocked(preview, label)).toBe(true);
    }
    // Even if every row were accepted, none can become a record.
    const { drafts, rejected } = buildImportDrafts(
      preview,
      new Set(preview.events.map((event) => event.sourceRowIndex)),
    );
    expect(drafts).toEqual([]);
    expect(rejected).toHaveLength(labels.length);
  });

  it("proposes a type for a label that merely contains a known label, but blocks it", async () => {
    const result = classifyEventType("개인 연가");
    expect(result).toMatchObject({
      eventType: "ANNUAL_LEAVE",
      level: "AMBIGUOUS",
    });
    expect(result.warnings.map((warning) => warning.code)).toContain(
      "AMBIGUOUS_EVENT_TYPE",
    );
    expect(BLOCKING_WARNING_CODES).toContain("AMBIGUOUS_EVENT_TYPE");

    const preview = await previewOf(["개인 연가"]);
    expect(rowFor(preview, "개인 연가").classification).toBe("AMBIGUOUS");
    expect(isBlocked(preview, "개인 연가")).toBe(true);
  });

  it("refuses to pick one type when a label names several", async () => {
    for (const label of [
      "연가/병가",
      "병가 또는 공가",
      "외출·조퇴",
      "외출ㆍ조퇴",
    ]) {
      const result = classifyEventType(label);
      expect(result.eventType).toBeNull();
      expect(result.level).toBe("CONFLICTING");
      expect(result.warnings.map((warning) => warning.code)).toContain(
        "CONFLICTING_EVENT_TYPE",
      );
    }
    const preview = await previewOf(['"연가/병가"']);
    expect(preview.events[0]?.eventType).toBeNull();
    expect(preview.unresolvedRowIndexes).toEqual([2]);
  });

  it("keeps the original label on the candidate for the preview", async () => {
    const preview = await previewOf(["휴가", "연가"]);
    expect(rowFor(preview, "휴가").sourceEventTypeLabel).toBe("휴가");
    expect(rowFor(preview, "연가").sourceEventTypeLabel).toBe("연가");
  });
});

describe("SG-IMP-02 half-day notations", () => {
  it.each([
    ["반가", null],
    ["오전반가", "AM"],
    ["오후반가", "PM"],
    ["반차", null],
    ["오전반차", "AM"],
    ["오후 반차", "PM"],
    ["반일연가", null],
    ["오전 반일연가", "AM"],
    ["연가(반일)", null],
    ["연가 (오후 반일)", "PM"],
    ["반일연차", null],
    ["연가（반일）", null],
  ] as const)("'%s' is a half-day annual leave (%s)", async (label, half) => {
    const result = classifyEventType(label);
    expect(result).toMatchObject({
      eventType: "ANNUAL_LEAVE",
      level: "HALF_DAY_RECOGNIZED",
      halfDayHint: true,
      halfDayPart: half,
    });

    const row = { 날짜: "2026-03-05", 구분: label };
    const candidate = normalizeEventRow(row, 2, mapColumns(Object.keys(row)));
    expect(candidate.halfDay).toBe(true);
    expect(candidate.allDay).toBe(false);
    expect(candidate.durationDays).toBeNull();
    expect(candidate.durationMinutes).toBeNull();
  });

  it("commits 연가(반일) and 반일연가 as HALF_DAY, never as a whole day", async () => {
    const preview = await previewOf(["연가(반일)", "반일연가"]);
    const { drafts, rejected } = buildImportDrafts(
      preview,
      new Set(preview.events.map((event) => event.sourceRowIndex)),
    );
    expect(rejected).toEqual([]);
    expect(drafts.map((draft) => draft.draft.timing)).toEqual([
      { kind: "HALF_DAY", half: null },
      { kind: "HALF_DAY", half: null },
    ]);
    expect(
      drafts.every((draft) => draft.draft.eventType === "ANNUAL_LEAVE"),
    ).toBe(true);
    expect(preview.unresolvedRowIndexes).toEqual([]);
  });

  it("commits 오후반차 as an afternoon half day", async () => {
    const preview = await previewOf(["오후반차"]);
    expect(preview.unresolvedRowIndexes).toEqual([]);
    const { drafts } = buildImportDrafts(preview, new Set([2]));
    expect(drafts[0]?.draft).toMatchObject({
      eventType: "ANNUAL_LEAVE",
      timing: { kind: "HALF_DAY", half: "PM" },
    });
  });

  it("blocks a bare 반일 because the leave type is unknown", async () => {
    const result = classifyEventType("반일");
    expect(result.level).toBe("AMBIGUOUS");
    expect(result.warnings.map((warning) => warning.code)).toContain(
      "AMBIGUOUS_EVENT_TYPE",
    );
    const preview = await previewOf(["반일"]);
    expect(preview.unresolvedRowIndexes).toEqual([2]);
  });

  it("blocks half-day marks on leave types that have no half-day unit", async () => {
    for (const label of ["병가(반일)", "반일병가", "오전 병가", "공가 반일"]) {
      const result = classifyEventType(label);
      expect(result.level).toBe("AMBIGUOUS");
      expect(result.halfDayHint).toBe(false);
      expect(result.warnings.map((warning) => warning.code)).toContain(
        "AMBIGUOUS_HALF_DAY",
      );
    }
    const preview = await previewOf(["병가(반일)"]);
    expect(preview.unresolvedRowIndexes).toEqual([2]);
    // Opting in without a duration must not become a whole sick day.
    const { drafts, rejected } = buildImportDrafts(preview, new Set([2]));
    expect(drafts).toEqual([]);
    expect(rejected[0]?.reason).toMatch(/반일/);
  });

  it("blocks 오전연가 instead of recording a whole day", async () => {
    const result = classifyEventType("오전연가");
    expect(result).toMatchObject({
      eventType: "ANNUAL_LEAVE",
      level: "AMBIGUOUS",
      halfDayPart: "AM",
    });
    const preview = await previewOf(["오전연가"]);
    expect(preview.unresolvedRowIndexes).toEqual([2]);
  });

  it("flags a half-day label whose duration column says otherwise", async () => {
    const preview = await previewOf(
      ["반가", "반일연가", "오후반가", "반가"],
      ["1일", "4시간", "0.5일", ""],
    );
    const codes = preview.events.map((event) =>
      event.warnings.map((warning) => warning.code),
    );
    expect(codes[0]).toContain("HALF_DAY_DURATION_CONFLICT");
    expect(codes[1]).toContain("HALF_DAY_DURATION_CONFLICT");
    expect(preview.events[0]?.classification).toBe("CONFLICTING");
    // 0.5일 agrees with 반가, and a blank duration is just the unit.
    expect(codes[2]).not.toContain("HALF_DAY_DURATION_CONFLICT");
    expect(codes[3]).not.toContain("HALF_DAY_DURATION_CONFLICT");
    expect(preview.unresolvedRowIndexes).toEqual([2, 3]);
  });
});

describe("healthy controls keep their exact classification", () => {
  it.each([
    ["연가", "ANNUAL_LEAVE"],
    ["연차", "ANNUAL_LEAVE"],
    ["병가", "SICK_LEAVE"],
    ["병가조퇴", "SICK_LEAVE"],
    ["병가지각", "SICK_LEAVE"],
    ["병가외출", "SICK_LEAVE"],
    ["질병휴가", "SICK_LEAVE"],
    ["공가", "OFFICIAL_LEAVE"],
    ["공가(시간)", "OFFICIAL_LEAVE"],
    ["특별휴가", "SPECIAL_LEAVE"],
    ["특휴", "SPECIAL_LEAVE"],
    ["포상휴가", "SPECIAL_LEAVE"],
    ["청원휴가", "COMPASSIONATE_LEAVE"],
    ["경조휴가", "COMPASSIONATE_LEAVE"],
    ["외출", "OUTING"],
    ["허가외출", "OUTING"],
    ["지각", "LATE_ARRIVAL"],
    ["조퇴", "EARLY_LEAVE"],
    ["복무기본교육", "EDUCATION"],
    ["훈련소", "TRAINING"],
    ["복무중단", "SERVICE_SUSPENSION"],
    ["복무이탈", "SERVICE_ABSENCE"],
    ["연가초과결근", "EXCESS_ANNUAL_ABSENCE"],
  ] as const)("'%s' → %s (EXACT)", (label, type) => {
    expect(classifyEventType(label)).toMatchObject({
      eventType: type,
      level: "EXACT",
      confidence: 1,
      warnings: [],
    });
  });

  it.each([
    [" 연가 ", "ANNUAL_LEAVE"],
    ["연 가", "ANNUAL_LEAVE"],
    ["연가초과 결근", "EXCESS_ANNUAL_ABSENCE"],
    ["Annual Leave", "ANNUAL_LEAVE"],
    ["ｓｉｃｋ ｌｅａｖｅ", "SICK_LEAVE"],
    ["공가 (시간)", "OFFICIAL_LEAVE"],
    ["병가\u00a0조퇴", "SICK_LEAVE"],
    ["외출\u200b", "OUTING"],
  ] as const)(
    "'%s' → %s after whitespace/width normalization",
    (label, type) => {
      const result = classifyEventType(label);
      expect(result.eventType).toBe(type);
      expect(["EXACT", "NORMALIZED"]).toContain(result.level);
      expect(result.warnings).toEqual([]);
    },
  );

  it("still pre-selects plainly labelled rows", async () => {
    const labels = ["연가", "병가", "외출", "조퇴", "지각", "공가", "특별휴가"];
    const preview = await previewOf(labels);
    expect(preview.unresolvedRowIndexes).toEqual([]);
    expect(preview.events.map((event) => event.classification)).toEqual(
      labels.map(() => "EXACT"),
    );
  });

  it("keeps unknown labels unresolved", () => {
    expect(classifyEventType("정체불명휴가").eventType).toBeNull();
    expect(classifyEventType("정상출근").eventType).toBeNull();
    expect(classifyEventType("").level).toBe("UNKNOWN");
  });
});
