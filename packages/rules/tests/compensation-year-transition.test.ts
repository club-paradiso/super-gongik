// SG-POL-02 (OPERATION LIBERATION 02-A): the only verified compensation bundle
// ends 2026-12-31. From 2027-01-01 nothing may be calculated until a verified
// 2027 bundle exists, and the user must be told *why* in terms that match
// what is actually known about the 2027 standard: no fabricated amounts, no
// silent fallback to 2026 rates, no claim that the standard is unpublished
// when that has not been verified.
import {
  buildServiceProfile,
  type DateOnly,
  type ServiceProfile,
} from "@super-gongik/domain";
import { describe, expect, it } from "vitest";

import {
  COMPENSATION_PUBLICATION_STATUS,
  COMPENSATION_RULE_BUNDLES,
  compensationPolicyAvailability,
  derivePayBandSchedule,
  evaluateMonthlyCompensation,
  type CompensationRuleBundle,
} from "../src";

const T0 = "2026-01-01T00:00:00.000Z";

function profile(
  callUpDate: string,
  expectedDischargeDate: string,
): ServiceProfile {
  return buildServiceProfile(
    {
      callUpDate,
      expectedDischargeDate,
      priorServiceCredit: "NONE",
      workPattern: "WEEKDAY_DAYTIME",
      workWeekdays: [1, 2, 3, 4, 5],
    },
    { id: "p", localProfileId: "p", timestamp: T0 },
  );
}

// Serving across the year boundary: call-up 2026-03-02, discharge 2027-12-01.
const serving = profile("2026-03-02", "2027-12-01");
const d = (value: string) => value as DateOnly;

describe("2026-12-31 → 2027-01-01 boundary (SG-POL-02)", () => {
  it("keeps December 2026 calculated with the verified 2026 rule", () => {
    const result = evaluateMonthlyCompensation(serving, d("2026-12-31"));
    expect(result.status).not.toBe("UNSUPPORTED");
    expect(result.rule?.version).toBe("2026");
    expect(result.availability.status).toBe("AVAILABLE");
    const base = result.components.find((item) => item.key === "BASE_PAY");
    // Service month 10 (Mar = 1) → 상병 상당, 1,200,000 (병역법 시행령 제62조①3,
    // 공무원보수규정 별표 13 비고 6).
    expect(base?.status).toBe("CALCULATED");
    expect(base?.monthlyAmount).toBe(1_200_000);
  });

  it("refuses January 2027 and never reuses 2026 amounts", () => {
    const result = evaluateMonthlyCompensation(serving, d("2027-01-01"));
    expect(result.status).toBe("UNSUPPORTED");
    expect(result.total).toBeNull();
    expect(result.components).toEqual([]);
    expect(result.rule).toBeNull();
    expect(JSON.stringify(result)).not.toMatch(/1200000|1500000|900000|750000/);
  });

  it("says the 2027 standard is not verified yet, not that it is unpublished", () => {
    const result = evaluateMonthlyCompensation(serving, d("2027-01-15"));
    expect(result.availability).toMatchObject({
      status: "PUBLICATION_UNVERIFIED",
      policyYear: 2027,
    });
    expect(result.headline).toContain("2027년 보수 지급 기준");
    expect(result.headline).toContain("확인하지 못해");
    expect(result.headline).not.toContain("확정되지 않아");
    expect(result.headline).not.toContain("검증된 보수 규칙이 없어");
    expect(result.unresolved).toEqual([result.headline]);
  });

  it("reports the same state for any date in 2027, including late in the year", () => {
    for (const date of ["2027-01-01", "2027-06-30", "2027-12-01"]) {
      expect(compensationPolicyAvailability(d(date)).status).toBe(
        "PUBLICATION_UNVERIFIED",
      );
    }
  });

  it("is AVAILABLE for every month of 2026", () => {
    for (let month = 1; month <= 12; month += 1) {
      const date = d(`2026-${String(month).padStart(2, "0")}-15`);
      expect(compensationPolicyAvailability(date).status).toBe("AVAILABLE");
    }
  });

  it("does not let a missing 2027 bundle change a 2026 result", () => {
    const december = evaluateMonthlyCompensation(serving, d("2026-12-10"));
    const again = evaluateMonthlyCompensation(serving, d("2026-12-10"), {
      bundles: COMPENSATION_RULE_BUNDLES,
    });
    expect(again).toEqual(december);
  });
});

describe("policy availability states", () => {
  const only2026: readonly CompensationRuleBundle[] = COMPENSATION_RULE_BUNDLES;

  it("uses the recorded publication status of the year when there is one", () => {
    const status = compensationPolicyAvailability(d("2027-03-01"), {
      bundles: only2026,
      publication: { "2027": { status: "NOT_YET_PUBLISHED" } },
    });
    expect(status.status).toBe("NOT_YET_PUBLISHED");
    expect(status.message).toContain("2027년 보수 지급 기준이 확정되지 않아");
  });

  it("distinguishes published-but-not-integrated and blocked retrieval", () => {
    expect(
      compensationPolicyAvailability(d("2027-03-01"), {
        bundles: only2026,
        publication: { "2027": { status: "PUBLISHED_VERIFICATION_PENDING" } },
      }).message,
    ).toContain("반영하는 중");
    expect(
      compensationPolicyAvailability(d("2027-03-01"), {
        bundles: only2026,
        publication: { "2027": { status: "RETRIEVAL_BLOCKED" } },
      }).message,
    ).toContain("원문을 확인하지 못해");
  });

  it("defaults to PUBLICATION_UNVERIFIED for a later year with no record", () => {
    const status = compensationPolicyAvailability(d("2028-02-01"), {
      bundles: only2026,
      publication: {},
    });
    expect(status).toMatchObject({
      status: "PUBLICATION_UNVERIFIED",
      policyYear: 2028,
    });
  });

  it("calls a year before the first verified rule unsupported, not pending", () => {
    const status = compensationPolicyAvailability(d("2025-06-01"), {
      bundles: only2026,
    });
    expect(status.status).toBe("BEFORE_VERIFIED_RULES");
    expect(status.message).toContain("2025년");
  });

  it("keeps the outside-service-period reasons separate from policy reasons", () => {
    const notStarted = evaluateMonthlyCompensation(
      profile("2026-11-02", "2028-08-01"),
      d("2026-10-10"),
    );
    expect(notStarted.availability.status).toBe("OUTSIDE_SERVICE_PERIOD");
    const done = evaluateMonthlyCompensation(
      profile("2025-01-02", "2026-10-01"),
      d("2026-11-10"),
    );
    expect(done.availability.status).toBe("OUTSIDE_SERVICE_PERIOD");
  });

  it("records the 2027 status with evidence, and only a valid status", () => {
    const entry = COMPENSATION_PUBLICATION_STATUS.years["2027"];
    expect(entry?.status).toBe("PUBLICATION_UNVERIFIED");
    expect(entry?.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(entry?.evidence.length).toBeGreaterThan(0);
  });
});

describe("pay-band schedule across the boundary", () => {
  it("explains a 2027 schedule refusal with the same availability message", () => {
    const schedule = derivePayBandSchedule(serving, d("2027-01-02"));
    expect(schedule.status).toBe("UNSUPPORTED");
    if (schedule.status === "UNSUPPORTED") {
      expect(schedule.reason).toContain("2027년 보수 지급 기준");
    }
  });

  it("shows no amount for a 2027 step when asked during 2026", () => {
    const schedule = derivePayBandSchedule(serving, d("2026-12-01"));
    expect(schedule.status).toBe("READY");
    if (schedule.status === "READY") {
      for (const step of schedule.steps) {
        if (step.startDate >= "2027-01-01")
          expect(step.monthlyAmount).toBeNull();
      }
      // 병장 상당 starts in service month 15 = 2027-05.
      const sergeant = schedule.steps.find(
        (step) => step.equivalentRank === "SERGEANT",
      );
      expect(sergeant?.startDate).toBe("2027-05-01");
      expect(sergeant?.monthlyAmount).toBeNull();
    }
  });
});
