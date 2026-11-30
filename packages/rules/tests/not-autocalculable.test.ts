// LIB-POL-01: the selector treated every status except DRAFT, SUPERSEDED and
// RETIRED as "VERIFIED", so a bundle explicitly marked DO_NOT_AUTOCALCULATE
// (or REQUIRES_SOURCE_TABLE / REQUIRES_INSTITUTION_INPUT) would have been
// selected and its figures paid out as if confirmed. No such bundle ships
// today, which is exactly when a 2027 table recorded from a budget document
// would be added. Only VERIFIED and VERIFIED_CONTEXTUAL may produce numbers.
import {
  buildServiceProfile,
  type DateOnly,
  type ServiceProfile,
} from "@super-gongik/domain";
import { describe, expect, it } from "vitest";

import {
  COMPENSATION_RULE_BUNDLES,
  LEAVE_RULE_BUNDLES,
  evaluateMonthlyCompensation,
  isAutoCalculable,
  parseRuleBundle,
  selectRuleByDate,
  type CompensationRuleBundle,
  type RuleAutomationStatus,
} from "../src";

const d = (value: string) => value as DateOnly;

function profile(): ServiceProfile {
  return buildServiceProfile(
    {
      callUpDate: "2026-03-02",
      expectedDischargeDate: "2027-12-01",
      priorServiceCredit: "NONE",
      workPattern: "WEEKDAY_DAYTIME",
      workWeekdays: [1, 2, 3, 4, 5],
    },
    { id: "p", localProfileId: "p", timestamp: "2026-01-01T00:00:00.000Z" },
  );
}

/** The 2026 table copied to 2027 with a given status and marker amounts. */
function bundle2027(status: RuleAutomationStatus): CompensationRuleBundle {
  const source = COMPENSATION_RULE_BUNDLES[0]!;
  return {
    ...source,
    version: `2027-${status.toLowerCase()}`,
    effectiveFrom: "2027-01-01",
    effectiveUntil: "2027-12-31",
    status,
    basePay: {
      ...source.basePay,
      serviceMonthBands: source.basePay.serviceMonthBands.map((band) => ({
        ...band,
        monthlyAmount: 7_777_777,
      })),
    },
  } as CompensationRuleBundle;
}

const BLOCKED: RuleAutomationStatus[] = [
  "DO_NOT_AUTOCALCULATE",
  "REQUIRES_SOURCE_TABLE",
  "REQUIRES_INSTITUTION_INPUT",
];

describe("rules that must not be calculated automatically (LIB-POL-01)", () => {
  it.each(BLOCKED)("%s is never selected", (status) => {
    const bundles = [...COMPENSATION_RULE_BUNDLES, bundle2027(status)];
    const selection = selectRuleByDate(
      "COMPENSATION",
      bundles,
      d("2027-03-15"),
    );
    expect(selection.status).toBe("UNSUPPORTED_NOT_AUTOCALCULABLE");
    expect(selection).not.toHaveProperty("rule");
  });

  it.each(BLOCKED)("%s produces no amount and says why", (status) => {
    const bundles = [...COMPENSATION_RULE_BUNDLES, bundle2027(status)];
    const result = evaluateMonthlyCompensation(profile(), d("2027-03-15"), {
      bundles,
    });
    expect(result.status).toBe("UNSUPPORTED");
    expect(result.total).toBeNull();
    expect(result.components).toEqual([]);
    expect(JSON.stringify(result)).not.toContain("7777777");
    expect(result.availability).toMatchObject({
      status: "RULE_NOT_AUTOCALCULATED",
      policyYear: 2027,
    });
    expect(result.headline).toContain("자동 계산할 만큼 확인되지 않아");
  });

  it("control: the same bundle marked VERIFIED would be used", () => {
    const bundles = [...COMPENSATION_RULE_BUNDLES, bundle2027("VERIFIED")];
    const result = evaluateMonthlyCompensation(profile(), d("2027-03-15"), {
      bundles,
    });
    const base = result.components.find((item) => item.key === "BASE_PAY");
    expect(base?.monthlyAmount).toBe(7_777_777);
  });

  it("VERIFIED_CONTEXTUAL (the shipped 2026 table) stays calculable", () => {
    expect(COMPENSATION_RULE_BUNDLES[0]!.status).toBe("VERIFIED_CONTEXTUAL");
    expect(isAutoCalculable(COMPENSATION_RULE_BUNDLES[0]!)).toBe(true);
    expect(
      selectRuleByDate(
        "COMPENSATION",
        COMPENSATION_RULE_BUNDLES,
        d("2026-06-01"),
      ).status,
    ).toBe("SUPPORTED");
  });

  it("a blocked rule overlapping a verified one is still ambiguous", () => {
    const leave = LEAVE_RULE_BUNDLES[1]!;
    const blocked = parseRuleBundle({
      ...leave,
      version: "blocked",
      status: "DO_NOT_AUTOCALCULATE",
    });
    expect(
      selectRuleByDate("LEAVE", [leave, blocked], d("2026-09-01")).status,
    ).toBe("UNSUPPORTED_AMBIGUOUS_RULES");
  });

  it("every shipped bundle has a calculable status", () => {
    for (const bundle of [
      ...COMPENSATION_RULE_BUNDLES,
      ...LEAVE_RULE_BUNDLES,
    ]) {
      expect(isAutoCalculable(bundle)).toBe(true);
    }
  });
});
