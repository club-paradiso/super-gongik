/**
 * SG-CALC-03: the home dashboard and the money (급여) screen must show one
 * canonical calculation for the same month and the same records. Before the
 * fix, home evaluated the month with only that month's attendance
 * confirmation while money passed every confirmed month, so a cross-month
 * input (e.g. October holidays that bound an ordinary sick-leave streak into
 * November) produced PARTIAL on home and COMPLETE on money.
 *
 * Every document is built through the real domain commands.
 */
import { describe, expect, it } from "vitest";

import {
  createEmptyUserData,
  createProfile,
  createServiceEvent,
  saveAttendanceMonth,
  yearMonthOf,
  type AttendanceMonthInput,
  type CommandContext,
  type CommandResult,
  type DateOnly,
  type ServiceEventDraft,
  type ServiceProfileInput,
  type UserData,
  type YearMonth,
} from "@super-gongik/domain";
import { compensationAvailabilityCaption } from "@super-gongik/rules";

import { buildHomeModel } from "@super-gongik/app-model/home-model";
import { evaluateMoneyMonth } from "@super-gongik/app-model/money-model";
import { buildAppProjection } from "@super-gongik/app-model/projections";

const NOW = "2026-01-01T00:00:00.000Z";

function context(): CommandContext {
  let counter = 0;
  return {
    now: NOW,
    deviceId: "device-parity",
    createId: () => `parity-${String(++counter).padStart(3, "0")}`,
  };
}

function unwrap<T>(result: CommandResult<T>, step: string) {
  if (!result.ok) {
    throw new Error(
      `${step}: ${result.errors.map((error) => error.message).join(", ")}`,
    );
  }
  return result.data;
}

const PROFILE: ServiceProfileInput = {
  callUpDate: "2026-01-05" as DateOnly,
  expectedDischargeDate: "2027-10-04" as DateOnly,
  serviceCategory: null,
  workplaceType: null,
  defaultCommuteCost: 3_000,
  defaultMealAllowanceOverride: null,
  timezone: "Asia/Seoul",
  priorServiceCredit: "NONE",
  workPattern: "WEEKDAY_DAYTIME",
  workWeekdays: [1, 2, 3, 4, 5],
} as ServiceProfileInput;

function sick(
  startDate: string,
  endDate: string,
  dayCount: number,
): ServiceEventDraft {
  return {
    eventType: "SICK_LEAVE",
    startDate: startDate as DateOnly,
    endDate: endDate as DateOnly,
    timing: { kind: "ALL_DAY", dayCount },
    title: null,
    note: null,
    sickLeaveCategory: "ORDINARY",
  };
}

function attendance(
  month: string,
  over: Partial<AttendanceMonthInput> = {},
): AttendanceMonthInput {
  return {
    month: month as YearMonth,
    nonWorkingDates: [],
    dayOverrides: [],
    hadNonPayableAbsence: false,
    nonPayableDates: [],
    nonPayableDatesConfirmed: false,
    roundingPolicy: null,
    ...over,
  };
}

function document(
  events: ServiceEventDraft[],
  months: AttendanceMonthInput[],
): UserData {
  const ctx = context();
  let data = createEmptyUserData(ctx.deviceId);
  data = unwrap(createProfile(data, PROFILE, ctx), "createProfile");
  for (const draft of events) {
    data = unwrap(createServiceEvent(data, draft, ctx), "createServiceEvent");
  }
  for (const month of months) {
    data = unwrap(saveAttendanceMonth(data, month, ctx), "saveAttendance");
  }
  return data;
}

/** What each screen shows for the month containing `today`. */
function screens(data: UserData, today: DateOnly) {
  const profile = data.profile!;
  const projection = buildAppProjection(data, profile, today);
  return {
    home: projection.compensation,
    homePay: buildHomeModel(profile, projection, today).pay,
    money: evaluateMoneyMonth(data, profile, yearMonthOf(today), today)
      .compensation,
  };
}

/** Compact view used in failure messages: status, total, component gates. */
function summary(evaluation: ReturnType<typeof screens>["home"]) {
  return {
    status: evaluation.status,
    total: evaluation.total,
    components: evaluation.components.map((item) => [
      item.key,
      item.status,
      item.monthlyAmount,
      item.gate,
    ]),
    nonPayableDates: evaluation.basePayAdjustment?.nonPayableDates ?? null,
  };
}

function expectParity(data: UserData, today: DateOnly) {
  const { home, homePay, money } = screens(data, today);
  // The compact summary first so a mismatch reads at a glance, then the
  // whole evaluation (rule, availability, days, assumptions, warnings).
  expect(summary(home)).toEqual(summary(money));
  expect(home).toEqual(money);
  // Home never shows a total the money screen does not, nor drops one.
  if (money.total !== null) {
    expect(homePay).toMatchObject({ kind: "TOTAL", amount: money.total });
  } else {
    expect(homePay.kind).not.toBe("TOTAL");
  }
  return { home, homePay, money };
}

const AUDIT_EVENTS = [
  sick("2026-10-01", "2026-10-30", 20),
  sick("2026-11-02", "2026-11-16", 11),
];

describe("home and money show one calculation (SG-CALC-03)", () => {
  it("agrees on the audit scenario: a prior month's confirmation resolves the sick-leave streak", () => {
    const data = document(AUDIT_EVENTS, [
      attendance("2026-10", { nonWorkingDates: ["2026-10-05", "2026-10-09"] }),
      attendance("2026-11", { roundingPolicy: "NATIONAL_TREASURY_ARTICLE_47" }),
    ] as AttendanceMonthInput[]);
    const { money } = expectParity(data, "2026-11-30" as DateOnly);
    // The more-informed evaluation (every confirmed month) is the canonical
    // one; nothing about the amount itself changes here.
    expect(money.status).toBe("COMPLETE");
    expect(money.total).toBe(1_280_000);
  });

  it("agrees when no attendance month is confirmed", () => {
    const data = document(AUDIT_EVENTS, []);
    const { money } = expectParity(data, "2026-11-30" as DateOnly);
    expect(money.total).toBeNull();
  });

  it("agrees when only the current month is confirmed", () => {
    const data = document(AUDIT_EVENTS, [
      attendance("2026-11", { roundingPolicy: "NATIONAL_TREASURY_ARTICLE_47" }),
    ]);
    const { money } = expectParity(data, "2026-11-30" as DateOnly);
    expect(money.total).toBeNull();
  });

  it("agrees on a plain confirmed month without leave", () => {
    const data = document(
      [],
      [
        attendance("2026-11", {
          roundingPolicy: "NATIONAL_TREASURY_ARTICLE_47",
        }),
      ],
    );
    const { money } = expectParity(data, "2026-11-30" as DateOnly);
    expect(money.status).toBe("COMPLETE");
  });

  it("agrees when the user confirmed exact non-payable dates", () => {
    const data = document(
      [],
      [
        attendance("2026-11", {
          hadNonPayableAbsence: true,
          nonPayableDates: ["2026-11-04", "2026-11-05"] as DateOnly[],
          nonPayableDatesConfirmed: true,
          roundingPolicy: "NATIONAL_TREASURY_ARTICLE_47",
        }),
      ],
    );
    const { home, money } = expectParity(data, "2026-11-30" as DateOnly);
    // User-confirmed dates are preserved as entered on both screens.
    expect(money.basePayAdjustment?.nonPayableDates).toEqual([
      "2026-11-04",
      "2026-11-05",
    ]);
    expect(home.basePayAdjustment?.nonPayableDates).toEqual(
      money.basePayAdjustment?.nonPayableDates,
    );
  });

  it("keeps an unverified 2027 month unsupported on both screens with the same caption", () => {
    const data = document([sick("2026-12-01", "2026-12-31", 23)], [
      attendance("2026-12"),
      attendance("2027-01", { roundingPolicy: "NATIONAL_TREASURY_ARTICLE_47" }),
    ] as AttendanceMonthInput[]);
    const { home, homePay, money } = expectParity(
      data,
      "2027-01-20" as DateOnly,
    );
    expect(money.status).toBe("UNSUPPORTED");
    expect(money.total).toBeNull();
    expect(money.availability?.status).toBe("PUBLICATION_UNVERIFIED");
    expect(home.availability).toEqual(money.availability);
    expect(homePay).toMatchObject({
      kind: "PENDING",
      caption: compensationAvailabilityCaption(money.availability),
    });
  });
});
