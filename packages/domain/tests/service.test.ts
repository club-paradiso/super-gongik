import { describe, expect, it } from "vitest";

import {
  addCalendarMonths,
  addDays,
  assessExpectedDischargeDate,
  buildServiceProfile,
  calculateExpectedDischargeDate,
  calculateServiceMonthIndex,
  calculateServiceProgress,
  dateOnlyInTimeZone,
  differenceInCalendarDays,
  isPartialServiceMonth,
  updateServiceProfile,
  type DateOnly,
} from "../src/service";

const metadata = {
  id: "profile-1",
  localProfileId: "local-profile-1",
  timestamp: "2026-08-30T12:00:00.000Z",
};

function profile(callUpDate: string, expectedDischargeDate: string) {
  return buildServiceProfile(
    {
      callUpDate,
      expectedDischargeDate,
      serviceCategory: null,
      workplaceType: null,
      institutionName: null,
      defaultCommuteCost: null,
      defaultMealAllowanceOverride: null,
      timezone: "Asia/Seoul",
    },
    metadata,
  );
}

describe("service profile", () => {
  it("calculates the 21-month discharge date using calendar months", () => {
    expect(calculateExpectedDischargeDate("2026-01-05")).toBe("2027-10-04");
  });

  it("clamps month-end dates before subtracting the inclusive final day", () => {
    expect(addCalendarMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(calculateExpectedDischargeDate("2024-02-29")).toBe("2025-11-28");
  });
});

// SG-CALC-01 (OPERATION LIBERATION 02-A). When the end month has the call-up
// day, the period ends the day before it (병역법 시행령 제56조①: counted from
// the call-up day; 민법 제160조②), and the app agrees. When the end month has
// no such day, 민법 제160조③ (via 행정기본법 제6조①) would end the period on
// that month's last day, while the app clamps first and then subtracts a day.
// No official 병무청 rule or example settling this was found, so the app keeps
// its suggestion unchanged and flags those dates instead of asserting either
// reading as policy. The "current canonical" values below are change
// detectors, not verified policy.
describe("discharge date certainty (SG-CALC-01)", () => {
  it("marks dates whose end month has the call-up day as standard", () => {
    for (const [callUp, discharge] of [
      ["2026-01-05", "2027-10-04"],
      ["2026-03-03", "2027-12-02"],
      ["2026-05-29", "2028-02-28"], // end month 2028-02 has a 29th
      ["2026-03-31", "2027-12-30"], // end month December has a 31st
      ["2027-01-31", "2028-10-30"], // end month October has a 31st
    ] as const) {
      const assessment = assessExpectedDischargeDate(callUp);
      expect(assessment.suggested).toBe(calculateExpectedDischargeDate(callUp));
      expect(assessment, callUp).toMatchObject({
        suggested: discharge,
        certainty: "STANDARD",
        alternative: null,
        note: null,
      });
    }
  });

  it("flags every date whose end month lacks the call-up day", () => {
    const cases = [
      // [call-up, current canonical suggestion, end-of-month alternative]
      ["2026-05-31", "2028-02-28", "2028-02-29"],
      ["2026-05-30", "2028-02-28", "2028-02-29"],
      ["2025-05-31", "2027-02-27", "2027-02-28"],
      ["2025-05-30", "2027-02-27", "2027-02-28"],
      ["2025-05-29", "2027-02-27", "2027-02-28"],
      ["2026-07-31", "2028-04-29", "2028-04-30"],
      ["2026-12-31", "2028-09-29", "2028-09-30"],
    ] as const;
    for (const [callUp, suggested, alternative] of cases) {
      const assessment = assessExpectedDischargeDate(callUp as DateOnly);
      expect(assessment, callUp).toMatchObject({
        suggested,
        certainty: "MONTH_END_UNVERIFIED",
        alternative,
      });
      expect(assessment.note).toContain(suggested);
      expect(assessment.note).toContain(alternative);
      expect(assessment.note).toContain("복무기관");
    }
  });

  it("covers every call-up day of a year without throwing, flagging only clamped ends", () => {
    let date = "2026-01-01" as DateOnly;
    let flagged = 0;
    for (let i = 0; i < 365; i += 1) {
      const assessment = assessExpectedDischargeDate(date);
      const [y, m, d] = date.split("-").map(Number);
      const endMonthIndex = y * 12 + (m - 1) + 21;
      const endYear = Math.floor(endMonthIndex / 12);
      const endMonth = endMonthIndex - endYear * 12 + 1;
      const endMonthDays = new Date(
        Date.UTC(endYear, endMonth, 0),
      ).getUTCDate();
      expect(assessment.certainty, date).toBe(
        d > endMonthDays ? "MONTH_END_UNVERIFIED" : "STANDARD",
      );
      if (assessment.certainty === "MONTH_END_UNVERIFIED") flagged += 1;
      date = addDays(date, 1);
    }
    // 21 months after a 2026 call-up, only these end months are too short:
    // 05-30 and 05-31 → Feb 2028 (29 days), 07-31 → Apr 2028, 12-31 → Sep 2028.
    expect(flagged).toBe(4);
  });

  it("respects a non-default service length", () => {
    expect(assessExpectedDischargeDate("2026-01-31", 1)).toMatchObject({
      suggested: "2026-02-27",
      certainty: "MONTH_END_UNVERIFIED",
      alternative: "2026-02-28",
    });
  });

  it("rejects a call-up date after the discharge date", () => {
    expect(() => profile("2026-02-02", "2026-02-01")).toThrow(
      "소집해제 예정일은 소집일보다 빠를 수 없어요.",
    );
  });

  it("stores workday clock anchors only as a complete ordered pair", () => {
    const current = profile("2026-01-05", "2027-10-04");
    expect(() =>
      updateServiceProfile(
        current,
        { ...current, workdayStartTime: "09:00", workdayEndTime: null },
        "2026-08-31T12:00:00.000Z",
      ),
    ).toThrow("근무 시작 시각과 종료 시각을 함께 입력해 주세요.");

    expect(() =>
      updateServiceProfile(
        current,
        {
          ...current,
          workdayStartTime: "18:00",
          workdayEndTime: "09:00",
        },
        "2026-08-31T12:00:00.000Z",
      ),
    ).toThrow("근무 종료 시각은 시작 시각보다 늦어야 해요.");

    const updated = updateServiceProfile(
      current,
      {
        ...current,
        workdayStartTime: "09:00",
        workdayEndTime: "18:00",
      },
      "2026-08-31T12:00:00.000Z",
    );
    expect(updated.workdayStartTime).toBe("09:00");
    expect(updated.workdayEndTime).toBe("18:00");
  });

  it("keeps local identity and creation time when the guest profile is updated", () => {
    const current = profile("2026-01-05", "2027-10-04");
    const updated = updateServiceProfile(
      current,
      {
        ...current,
        serviceCategory: "사회복지",
      },
      "2026-08-31T12:00:00.000Z",
    );

    expect(updated.id).toBe(current.id);
    expect(updated.localProfileId).toBe(current.localProfileId);
    expect(updated.createdAt).toBe(current.createdAt);
    expect(updated.updatedAt).toBe("2026-08-31T12:00:00.000Z");
    expect(updated.serviceCategory).toBe("사회복지");
  });
});

describe("service progress", () => {
  it("returns zero elapsed time when the call-up date is today", () => {
    const result = calculateServiceProgress(
      profile("2026-08-30", "2028-05-29"),
      "2026-08-30",
    );

    expect(result.state).toBe("IN_SERVICE");
    expect(result.elapsedDays).toBe(0);
    expect(result.completionPercentage).toBe(0);
  });

  it("returns D-0 and 100 percent on the discharge date", () => {
    const result = calculateServiceProgress(
      profile("2025-01-01", "2026-08-30"),
      "2026-08-30",
    );

    expect(result.state).toBe("COMPLETED");
    expect(result.dDay).toBe(0);
    expect(result.completionPercentage).toBe(100);
  });

  it("handles leap-day and year boundaries as civil dates", () => {
    expect(differenceInCalendarDays("2024-03-01", "2024-02-28")).toBe(2);
    expect(differenceInCalendarDays("2027-01-01", "2026-12-31")).toBe(1);
  });

  it("keeps not-started and completed states explicit", () => {
    const serviceProfile = profile("2026-09-01", "2028-05-31");

    expect(calculateServiceProgress(serviceProfile, "2026-08-30").state).toBe(
      "NOT_STARTED",
    );
    expect(calculateServiceProgress(serviceProfile, "2028-06-01").state).toBe(
      "COMPLETED",
    );
  });

  it("derives a date in Asia/Seoul without shifting date-only inputs", () => {
    expect(dateOnlyInTimeZone(new Date("2026-08-30T15:30:00.000Z"))).toBe(
      "2026-08-31",
    );
    expect(
      calculateServiceProgress(
        profile("2026-08-31", "2028-05-30"),
        "2026-08-31",
      ).elapsedDays,
    ).toBe(0);
  });

  it("calculates service-month boundaries by calendar month", () => {
    expect(calculateServiceMonthIndex("2026-01-31", "2026-02-01")).toBe(1);
    expect(calculateServiceMonthIndex("2025-12-15", "2026-03-01")).toBe(3);
  });

  it("marks the call-up and discharge calendar months as unsafe for automatic proration", () => {
    const serviceProfile = profile("2026-01-05", "2027-10-04");

    expect(isPartialServiceMonth(serviceProfile, "2026-01-31")).toBe(true);
    expect(isPartialServiceMonth(serviceProfile, "2026-02-01")).toBe(false);
    expect(isPartialServiceMonth(serviceProfile, "2027-10-01")).toBe(true);
  });
});
