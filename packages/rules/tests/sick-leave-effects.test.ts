// 병역법 시행령 제59조제2항(공무 외 병가 30일 초과분은 복무기간 불산입)과
// 제5항(병가 0일·2일 이내 시 추가 연가 5일·2일 허가 가능). Text re-read
// 2026-12-01; see src/sick-leave-effects.ts.
import { readFileSync } from "node:fs";

import type { DateOnly, ServiceEvent } from "@super-gongik/domain";
import { describe, expect, it } from "vitest";

import {
  LOW_SICK_LEAVE_BONUS_TIERS,
  LOW_SICK_LEAVE_BONUS_WINDOW_DAYS_BEFORE_DISCHARGE,
  NON_DUTY_SICK_LEAVE_SERVICE_THRESHOLD_DAYS,
  evaluateSickLeaveEffects,
} from "../src";

const T0 = "2026-01-01T00:00:00.000Z";
const PROFILE = {
  callUpDate: "2026-01-05" as DateOnly,
  expectedDischargeDate: "2027-10-04" as DateOnly,
};
const TODAY = "2026-12-01" as DateOnly;

let seq = 0;
function event(
  eventType: ServiceEvent["eventType"],
  startDate: string,
  endDate: string,
  timing: ServiceEvent["timing"],
  extra: Partial<ServiceEvent> = {},
): ServiceEvent {
  seq += 1;
  return {
    id: `e-${seq}`,
    serviceProfileId: "p",
    createdAt: T0,
    updatedAt: T0,
    deletedAt: null,
    revision: 1,
    deviceId: "d",
    eventType,
    startDate: startDate as DateOnly,
    endDate: endDate as DateOnly,
    timing,
    title: null,
    note: null,
    status: "CONFIRMED",
    source: { kind: "MANUAL" },
    ...extra,
  };
}

const days = (n: number) => ({ kind: "ALL_DAY" as const, dayCount: n });
const half = { kind: "HALF_DAY" as const, half: "AM" as const };
function sick(
  start: string,
  end: string,
  timing: ServiceEvent["timing"],
  category: "ORDINARY" | "PUBLIC_DUTY" | "UNKNOWN" | null = "ORDINARY",
) {
  return event("SICK_LEAVE", start, end, timing, {
    sickLeaveCategory: category,
  });
}

function run(events: ServiceEvent[], today = TODAY) {
  return evaluateSickLeaveEffects({ profile: PROFILE, events, today });
}

describe("service period (제59조제2항)", () => {
  it("counts nothing over 30 days of non-duty sick leave", () => {
    const result = run([sick("2026-03-02", "2026-04-10", days(30))]);
    expect(result.servicePeriod).toEqual({
      status: "WITHIN",
      total: { min: 30, max: 30 },
    });
  });

  it("reports the exact excess when every record is settled", () => {
    const result = run([
      sick("2026-03-02", "2026-04-10", days(30)),
      sick("2026-06-01", "2026-06-05", days(4)),
    ]);
    expect(result.servicePeriod).toEqual({
      status: "EXCEEDED",
      total: { min: 34, max: 34 },
      notCountedDays: 4,
    });
  });

  it("ignores duty-related sick leave and deleted records", () => {
    const deleted = sick("2026-08-03", "2026-08-07", days(5));
    deleted.deletedAt = T0;
    const result = run([
      sick("2026-03-02", "2026-04-10", days(30)),
      sick("2026-06-01", "2026-06-05", days(5), "PUBLIC_DUTY"),
      deleted,
    ]);
    expect(result.servicePeriod.status).toBe("WITHIN");
  });

  it("gives a range, not a guess, when a category is unset or a record is part-day", () => {
    const unset = sick("2026-06-01", "2026-06-05", days(5), null);
    const partDay = sick("2026-07-01", "2026-07-01", half);
    const result = run([
      sick("2026-03-02", "2026-04-10", days(30)),
      unset,
      partDay,
    ]);
    expect(result.servicePeriod).toEqual({
      status: "UNCERTAIN",
      total: { min: 30, max: 36 },
      notCountedDays: { min: 0, max: 6 },
    });
    expect(result.undeterminedEventIds).toEqual([unset.id, partDay.id].sort());
  });
});

describe("extra annual leave (제59조제5항)", () => {
  it("window ends 30 days before discharge and stays open until then", () => {
    const { bonusLeave } = run([]);
    expect(bonusLeave.windowEnd).toBe("2027-09-04");
    expect(bonusLeave.windowClosed).toBe(false);
    expect(run([], "2027-09-05" as DateOnly).bonusLeave.windowClosed).toBe(
      true,
    );
  });

  it("no non-duty sick leave: up to 5 days", () => {
    const { bonusLeave } = run([
      sick("2026-03-02", "2026-03-06", days(5), "PUBLIC_DUTY"),
    ]);
    expect(bonusLeave.status).toBe("ON_TRACK_5");
    expect(bonusLeave.extraLeaveDays).toEqual({ min: 5, max: 5 });
  });

  it("1–2 days: 2 days", () => {
    const { bonusLeave } = run([sick("2026-03-02", "2026-03-03", days(2))]);
    expect(bonusLeave.status).toBe("ON_TRACK_2");
    expect(bonusLeave.extraLeaveDays).toEqual({ min: 2, max: 2 });
  });

  it("any confirmed non-duty sick leave, even a half day, rules out 5 days", () => {
    const { bonusLeave } = run([sick("2026-03-02", "2026-03-02", half)]);
    expect(bonusLeave.status).toBe("ON_TRACK_2");
    expect(bonusLeave.extraLeaveDays).toEqual({ min: 2, max: 2 });
  });

  it("over 2 days: not eligible", () => {
    const { bonusLeave } = run([sick("2026-03-02", "2026-03-04", days(3))]);
    expect(bonusLeave.status).toBe("NOT_ELIGIBLE");
    expect(bonusLeave.extraLeaveDays).toEqual({ min: 0, max: 0 });
  });

  it("a recorded absence or desertion rules it out", () => {
    const absence = event(
      "EXCESS_ANNUAL_ABSENCE",
      "2026-05-04",
      "2026-05-04",
      days(1),
    );
    const { bonusLeave } = run([absence]);
    expect(bonusLeave.status).toBe("NOT_ELIGIBLE");
    expect(bonusLeave.dutyViolationEventIds).toEqual([absence.id]);
  });

  it("sick leave starting after the window does not count", () => {
    const { bonusLeave } = run([sick("2027-09-10", "2027-09-14", days(5))]);
    expect(bonusLeave.status).toBe("ON_TRACK_5");
  });

  it("a record crossing the window end is undetermined, not over-counted", () => {
    const crossing = sick("2027-09-02", "2027-09-08", days(5));
    const { bonusLeave, undeterminedEventIds } = run([crossing]);
    expect(bonusLeave.status).toBe("UNCERTAIN");
    expect(bonusLeave.total).toEqual({ min: 0, max: 5 });
    expect(bonusLeave.extraLeaveDays).toEqual({ min: 0, max: 2 });
    expect(undeterminedEventIds).toEqual([crossing.id]);
  });

  it("an unset category within 2 days keeps at least the 2-day tier", () => {
    const { bonusLeave } = run([
      sick("2026-03-02", "2026-03-03", days(2), null),
    ]);
    expect(bonusLeave.status).toBe("UNCERTAIN");
    expect(bonusLeave.extraLeaveDays).toEqual({ min: 2, max: 5 });
  });
});

describe("constants match the verified leave bundle", () => {
  it("2026-08-28 bundle: 30-day threshold and the 5/2-day tiers", () => {
    const bundle = JSON.parse(
      readFileSync(
        new URL("../leave/2026-08-28.json", import.meta.url),
        "utf8",
      ),
    );
    expect(
      bundle.sickLeave.nonDutyRelated.servicePeriodTreatment.upToTotalDays,
    ).toBe(NON_DUTY_SICK_LEAVE_SERVICE_THRESHOLD_DAYS);
    const tiers = bundle.annualLeave.lowSickLeaveBonus.map(
      (tier: { maxAdditionalDays: number }) => tier.maxAdditionalDays,
    );
    expect(tiers).toEqual(
      LOW_SICK_LEAVE_BONUS_TIERS.map((tier) => tier.extraLeaveDays),
    );
    expect(LOW_SICK_LEAVE_BONUS_WINDOW_DAYS_BEFORE_DISCHARGE).toBe(30);
  });
});
