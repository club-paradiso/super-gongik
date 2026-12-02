import { describe, expect, it } from "vitest";

import { homeSetupSteps } from "@super-gongik/app-model/home-setup";

describe("homeSetupSteps", () => {
  it("lists every missing answer for a fresh profile", () => {
    const steps = homeSetupSteps({
      profile: { priorServiceCredit: null, defaultCommuteCost: null },
      leaveNeedsConfirmation: true,
      attendanceSavedThisMonth: false,
    });
    expect(steps.map((step) => [step.key, step.done])).toEqual([
      ["PRIOR_SERVICE", false],
      ["COMMUTE", false],
      ["LEAVE_GRANT", false],
      ["ATTENDANCE", false],
    ]);
  });

  it("counts a 0 fare (walking) as answered, not missing", () => {
    const [, commute] = homeSetupSteps({
      profile: { priorServiceCredit: "NONE", defaultCommuteCost: 0 },
      leaveNeedsConfirmation: false,
      attendanceSavedThisMonth: true,
    });
    expect(commute.done).toBe(true);
  });

  it("is all done once every gate is answered", () => {
    const steps = homeSetupSteps({
      profile: {
        priorServiceCredit: "HAS_PRIOR_SERVICE",
        defaultCommuteCost: 2_900,
      },
      leaveNeedsConfirmation: false,
      attendanceSavedThisMonth: true,
    });
    expect(steps.every((step) => step.done)).toBe(true);
  });
});
