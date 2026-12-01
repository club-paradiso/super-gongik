import {
  buildLeaveLedger,
  calculateServiceProgress,
  compareDateOnly,
  isLive,
  yearMonthOf,
  type DateOnly,
  type YearMonth,
  type LeaveLedger,
  type ServiceEvent,
  type ServiceProfile,
  type UserData,
} from "@super-gongik/domain";
import {
  deriveAnnualLeaveCredits,
  deriveServiceWorkdays,
  evaluateMonthlyCompensation,
  findAttendanceMonth,
  type MonthlyCompensationEvaluation,
  type ServiceWorkdays,
} from "@super-gongik/rules";

/**
 * Thin application glue: combine domain records with rule-supplied inputs.
 * No policy lives here; every number comes from `@super-gongik/domain` or
 * `@super-gongik/rules`.
 */
export function buildLedgerForProfile(
  data: UserData,
  profile: ServiceProfile,
  today: DateOnly,
): LeaveLedger {
  return buildLeaveLedger({
    credits: deriveAnnualLeaveCredits({
      callUpDate: profile.callUpDate,
      referenceDate: today,
    }),
    events: data.events,
    adjustments: data.leaveAdjustments,
    snapshots: data.leaveSnapshots,
    workdayMinutes: profile.workdayMinutes,
    today,
  });
}

/**
 * The compensation engine's record inputs for `month`, assembled from the
 * stored document. Every screen (home, money, native) goes through here so
 * the same records always yield the same evaluation: the month's own
 * confirmation plus every confirmed month, because a prior month's
 * confirmation (e.g. its holidays) can decide which dates an earlier
 * ordinary sick-leave streak charged (SG-CALC-03).
 */
export function compensationInputs(data: UserData, month: YearMonth) {
  return {
    events: data.events,
    attendance: findAttendanceMonth(data.attendanceMonths, month),
    attendanceMonths: data.attendanceMonths,
  };
}

/** Compensation for the calendar month containing `asOfDate`. */
export function evaluateCompensation(
  data: UserData,
  profile: ServiceProfile,
  asOfDate: DateOnly,
): MonthlyCompensationEvaluation {
  return evaluateMonthlyCompensation(
    profile,
    asOfDate,
    compensationInputs(data, yearMonthOf(asOfDate)),
  );
}

export type AppProjection = {
  progress: ReturnType<typeof calculateServiceProgress>;
  ledger: LeaveLedger;
  compensation: MonthlyCompensationEvaluation;
  workdays: ServiceWorkdays;
  liveEvents: ServiceEvent[];
  nextEvent: ServiceEvent | null;
  todayEvents: ServiceEvent[];
};

export function buildAppProjection(
  data: UserData,
  profile: ServiceProfile,
  today: DateOnly,
): AppProjection {
  const liveEvents = data.events
    .filter(isLive)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const todayEvents = liveEvents.filter(
    (event) =>
      compareDateOnly(event.startDate, today) <= 0 &&
      compareDateOnly(today, event.endDate) <= 0,
  );
  const ledger = buildLedgerForProfile(data, profile, today);
  return {
    progress: calculateServiceProgress(profile, today),
    ledger,
    compensation: evaluateCompensation(data, profile, today),
    workdays: deriveServiceWorkdays({
      profile,
      events: data.events,
      attendanceMonths: data.attendanceMonths,
      annualLeave: ledger.balance,
      today,
    }),
    liveEvents,
    nextEvent:
      liveEvents.find((event) => compareDateOnly(event.startDate, today) > 0) ??
      null,
    todayEvents,
  };
}
