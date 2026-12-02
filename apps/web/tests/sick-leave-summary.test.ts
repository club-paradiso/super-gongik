import type { DateOnly, ServiceEvent } from "@super-gongik/domain";
import { evaluateSickLeaveEffects } from "@super-gongik/rules";
import { describe, expect, it } from "vitest";

import { sickLeaveSummary } from "@super-gongik/app-model/sick-leave-summary";

const profile = {
  callUpDate: "2025-03-18" as DateOnly,
  expectedDischargeDate: "2027-01-14" as DateOnly,
};
const today = "2026-03-14" as DateOnly;

function sick(
  id: string,
  startDate: string,
  dayCount: number,
  category: "ORDINARY" | "PUBLIC_DUTY" | "UNKNOWN",
): ServiceEvent {
  const at = "2026-01-01T00:00:00.000Z";
  return {
    id,
    serviceProfileId: "p",
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
    revision: 1,
    deviceId: "d",
    eventType: "SICK_LEAVE",
    startDate: startDate as DateOnly,
    endDate: startDate as DateOnly,
    timing: { kind: "ALL_DAY", dayCount },
    title: null,
    note: null,
    status: "CONFIRMED",
    source: { kind: "MANUAL" },
    sickLeaveCategory: category,
  } as ServiceEvent;
}

function summary(events: ServiceEvent[]) {
  return sickLeaveSummary(evaluateSickLeaveEffects({ profile, events, today }));
}

describe("sickLeaveSummary (남은 병가, 시행령 제59조②)", () => {
  it("starts at the full 30-day threshold", () => {
    const result = summary([]);
    expect(result.remaining).toEqual({ min: 30, max: 30 });
    expect(result.remainingLabel).toBe("30일");
    expect(result.uncertain).toBe(false);
  });

  it("subtracts confirmed non-duty sick days and ignores 공무상 병가", () => {
    const result = summary([
      sick("a", "2025-06-02", 3, "ORDINARY"),
      sick("b", "2025-07-01", 5, "PUBLIC_DUTY"),
    ]);
    expect(result.remainingLabel).toBe("27일");
    expect(result.usedLabel).toBe("공무 외 병가 3일 / 30일");
  });

  it("shows a range when a record's category is not set", () => {
    const result = summary([sick("a", "2025-06-02", 4, "UNKNOWN")]);
    expect(result.remaining).toEqual({ min: 26, max: 30 });
    expect(result.remainingLabel).toBe("26~30일");
    expect(result.uncertain).toBe(true);
  });

  it("never goes below zero", () => {
    const result = summary([sick("a", "2025-06-02", 35, "ORDINARY")]);
    expect(result.remaining).toEqual({ min: 0, max: 0 });
    expect(result.serviceText).toContain("30일을 넘은 5일");
  });
});
