import { describe, expect, it } from "vitest";

import { formatLeaveQuantity } from "../src";

// With a known workday (8 h), exactly half a day reads as ".5일" like every
// other half-day amount, instead of "13일 4시간" (owner report, 2026-12-01).
describe("formatLeaveQuantity with a workday", () => {
  it("writes an exact half day as .5일", () => {
    expect(formatLeaveQuantity({ halfDays: 27, minutes: 0 }, 480)).toBe(
      "13.5일",
    );
    expect(formatLeaveQuantity({ halfDays: 1, minutes: 0 }, 480)).toBe("0.5일");
    expect(formatLeaveQuantity({ halfDays: 28, minutes: -240 }, 480)).toBe(
      "13.5일",
    );
    expect(formatLeaveQuantity({ halfDays: -5, minutes: 0 }, 480)).toBe(
      "-2.5일",
    );
  });

  it("keeps hours for any other remainder", () => {
    expect(formatLeaveQuantity({ halfDays: 28, minutes: -120 }, 480)).toBe(
      "13일 6시간",
    );
    expect(formatLeaveQuantity({ halfDays: 0, minutes: 90 }, 480)).toBe(
      "0일 1시간 30분",
    );
    expect(formatLeaveQuantity({ halfDays: 30, minutes: 0 }, 480)).toBe("15일");
  });
});
