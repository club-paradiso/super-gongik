import { buildServiceProfile, createEmptyUserData } from "@super-gongik/domain";
import {
  buildImportPreview,
  createImportBatchDescriptor,
  parseDelimitedText,
} from "@super-gongik/importer";
import { describe, expect, it } from "vitest";

import {
  adjustCandidate,
  buildImportCommit,
  defaultAcceptedRows,
  describeImportSummary,
  rowStatuses,
} from "@super-gongik/app-model/import-model";

// The import panel's rules moved out of the component so the native client
// imports the same way. These pin the behaviour that moved.

const profile = buildServiceProfile(
  {
    callUpDate: "2026-05-04",
    expectedDischargeDate: "2028-02-03",
    serviceCategory: null,
    workplaceType: null,
    defaultCommuteCost: null,
    defaultMealAllowanceOverride: null,
    timezone: "Asia/Seoul",
  },
  { id: "p", localProfileId: "p", timestamp: "2026-05-04T00:00:00.000Z" },
);

async function preview(text: string) {
  const tabular = parseDelimitedText(text);
  const batch = createImportBatchDescriptor({
    fileName: "records.csv",
    sourceFormat: tabular.format,
    id: "batch-1",
    createdAt: "2026-10-04T00:00:00.000Z",
  });
  return buildImportPreview(tabular, batch);
}

describe("import model", () => {
  it("pre-selects only new, understood rows and commits them", async () => {
    const data = { ...createEmptyUserData("d"), profile };
    const result = await preview(
      "사용일자,복무상황,사용시간,비고\n2026-07-01,연가,8시간,여름\n2026-07-02,알수없음,8시간,",
    );
    const statuses = rowStatuses(data, result);
    const accepted = defaultAcceptedRows(result, statuses);
    expect(accepted.size).toBe(1);
    const { input, rejected } = await buildImportCommit(
      result,
      {},
      accepted,
      new Set(),
    );
    expect(input.drafts).toHaveLength(1);
    expect(input.drafts[0]!.draft.eventType).toBe("ANNUAL_LEAVE");
    expect(rejected).toEqual([]);
  });

  it("never pre-selects ambiguous or half-day-misread labels (SG-IMP-01/02)", async () => {
    const data = { ...createEmptyUserData("d"), profile };
    const result = await preview(
      [
        "사용일자,복무상황,비고",
        "2026-07-01,휴가,",
        "2026-07-02,연,",
        "2026-07-03,가,",
        "2026-07-06,병,",
        "2026-07-07,개인 연가,",
        "2026-07-08,병가(반일),",
        "2026-07-09,연가,",
        "2026-07-10,연가(반일),",
      ].join("\n"),
    );
    const statuses = rowStatuses(data, result);
    const accepted = defaultAcceptedRows(result, statuses);
    // Only the exact 연가 row and the recognized half day are pre-selected.
    expect([...accepted].sort((a, b) => a - b)).toEqual([8, 9]);
    const { input } = await buildImportCommit(result, {}, accepted, new Set());
    expect(input.drafts.map((draft) => draft.draft.timing)).toEqual([
      { kind: "ALL_DAY", dayCount: 1 },
      { kind: "HALF_DAY", half: null },
    ]);
  });

  it("lets the user resolve an ambiguous row by choosing its type", async () => {
    const result = await preview("사용일자,복무상황\n2026-07-01,휴가");
    const row = result.events[0]!;
    expect(row.eventType).toBeNull();
    expect(row.sourceEventTypeLabel).toBe("휴가");

    const adjusted = await adjustCandidate(row, { eventType: "SPECIAL_LEAVE" });
    expect(adjusted.classification).toBe("USER_CONFIRMED");
    expect(adjusted.warnings.map((warning) => warning.code)).not.toContain(
      "UNRECOGNIZED_EVENT_TYPE",
    );
    const { input, rejected } = await buildImportCommit(
      result,
      { [row.sourceRowIndex]: { eventType: "SPECIAL_LEAVE" } },
      new Set([row.sourceRowIndex]),
      new Set(),
    );
    expect(rejected).toEqual([]);
    expect(input.drafts[0]?.draft).toMatchObject({
      eventType: "SPECIAL_LEAVE",
      timing: { kind: "ALL_DAY", dayCount: 1 },
    });
  });

  it("does not turn a half day into a whole day when the user picks a type without a half-day unit", async () => {
    const result = await preview("사용일자,복무상황\n2026-07-01,반일");
    const row = result.events[0]!;
    const { input, rejected } = await buildImportCommit(
      result,
      { [row.sourceRowIndex]: { eventType: "SICK_LEAVE" } },
      new Set([row.sourceRowIndex]),
      new Set(),
    );
    expect(input.drafts).toEqual([]);
    expect(rejected[0]?.reason).toMatch(/반일/);

    // Stating the minutes resolves it.
    const resolved = await buildImportCommit(
      result,
      {
        [row.sourceRowIndex]: {
          eventType: "SICK_LEAVE",
          durationMinutes: "240",
        },
      },
      new Set([row.sourceRowIndex]),
      new Set(),
    );
    expect(resolved.input.drafts[0]?.draft.timing).toEqual({
      kind: "PARTIAL",
      durationMinutes: 240,
      startTime: null,
      endTime: null,
    });
  });

  it("describes a commit summary", () => {
    expect(
      describeImportSummary(
        { added: 3, skippedDuplicates: 1, rejected: 0, snapshots: 1 },
        2,
      ),
    ).toBe(
      "복무기록 3건, 기관 잔액 1건을 저장했어요. 중복 1건은 건너뛰었어요. 확인이 필요한 2건은 저장하지 않았어요.",
    );
  });
});
