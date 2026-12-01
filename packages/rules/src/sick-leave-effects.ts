import {
  addDays,
  compareDateOnly,
  isLive,
  type DateOnly,
  type ServiceEvent,
  type ServiceProfile,
} from "@super-gongik/domain";

/**
 * Two effects of non-duty sick leave (공무 외 질병·부상 병가) in 병역법 시행령
 * 제59조, re-read 2026-12-01 (current text; the 2026-09-29 amendment changed
 * only 공가 가목 "검찰" → "공소청"):
 *
 * - ② sick leave under ①3호나목 beyond 30 days in total is not counted in
 *   the service period;
 * - ⑤ a member with no service-duty violation (결근, 복무이탈 등) who, from
 *   call-up until 30 days before discharge, took no such sick leave or took
 *   at most 2 days in total, MAY be granted 5 or 2 extra annual-leave days.
 *
 * Totals are intervals [min, max], never guesses:
 * - an ALL_DAY record adds exactly its dayCount;
 * - a half-day or hourly record adds between 0 and 1 day, because no
 *   verified rule converts part-day sick leave into "days" for these
 *   provisions;
 * - a record whose duty/non-duty category is not set adds 0 to min and its
 *   own amount to max (it may or may not count).
 * A verdict is given only when the whole interval agrees; otherwise the
 * result says what to confirm. Nothing here changes the discharge date or
 * the leave balance: ② is decided by the MMA, ⑤ is the institution's grant.
 */

export const NON_DUTY_SICK_LEAVE_SERVICE_THRESHOLD_DAYS = 30;
export const LOW_SICK_LEAVE_BONUS_WINDOW_DAYS_BEFORE_DISCHARGE = 30;
export const LOW_SICK_LEAVE_BONUS_TIERS = [
  { maxSickDays: 0, extraLeaveDays: 5 },
  { maxSickDays: 2, extraLeaveDays: 2 },
] as const;

export const SICK_LEAVE_EFFECTS_BASIS = "병역법 시행령 제59조제2항·제5항";

export type DayInterval = { min: number; max: number };

export type ServicePeriodEffect =
  | { status: "WITHIN"; total: DayInterval }
  | { status: "EXCEEDED"; total: DayInterval; notCountedDays: number }
  | {
      status: "UNCERTAIN";
      total: DayInterval;
      notCountedDays: DayInterval;
    };

export type BonusLeaveStatus =
  | "ON_TRACK_5" // no non-duty sick leave so far
  | "ON_TRACK_2" // at most 2 days so far
  | "NOT_ELIGIBLE"
  | "UNCERTAIN";

export type BonusLeaveEffect = {
  status: BonusLeaveStatus;
  /**
   * Extra days the institution may grant, as an interval: {5,5} or {2,2}
   * when settled, {2,5} when at least the 2-day tier holds, {0,0} when not
   * eligible. A grant, never a balance credit.
   */
  extraLeaveDays: DayInterval;
  /** Last day of the counting window: discharge − 30 days. */
  windowEnd: DateOnly;
  /** true once today is past windowEnd: the count can no longer change. */
  windowClosed: boolean;
  total: DayInterval;
  /** Recorded 결근(연가초과)·복무이탈 events (a disqualifying violation). */
  dutyViolationEventIds: string[];
  reasons: string[];
};

export type SickLeaveEffects = {
  basis: typeof SICK_LEAVE_EFFECTS_BASIS;
  servicePeriod: ServicePeriodEffect;
  bonusLeave: BonusLeaveEffect;
  /** Records that widen an interval (category unset or part-day). */
  undeterminedEventIds: string[];
};

type Contribution = { min: number; max: number; undetermined: boolean };

function contribution(
  event: ServiceEvent,
  windowEnd: DateOnly | null,
): Contribution | null {
  const category = event.sickLeaveCategory ?? "UNKNOWN";
  if (category === "PUBLIC_DUTY") return null;
  const straddles =
    windowEnd !== null && compareDateOnly(event.endDate, windowEnd) > 0;
  const amount =
    event.timing.kind !== "ALL_DAY"
      ? { min: 0, max: 1 }
      : straddles
        ? { min: 0, max: event.timing.dayCount }
        : { min: event.timing.dayCount, max: event.timing.dayCount };
  if (category === "UNKNOWN") {
    return { min: 0, max: amount.max, undetermined: true };
  }
  return {
    ...amount,
    undetermined: event.timing.kind !== "ALL_DAY" || straddles,
  };
}

function sum(
  events: readonly ServiceEvent[],
  undetermined: Set<string>,
  windowEnd: DateOnly | null = null,
): DayInterval {
  let min = 0;
  let max = 0;
  for (const event of events) {
    const part = contribution(event, windowEnd);
    if (!part) continue;
    min += part.min;
    max += part.max;
    if (part.undetermined) undetermined.add(event.id);
  }
  return { min, max };
}

const DUTY_VIOLATION_TYPES = new Set([
  "SERVICE_ABSENCE",
  "EXCESS_ANNUAL_ABSENCE",
]);

export function evaluateSickLeaveEffects(input: {
  profile: Pick<ServiceProfile, "callUpDate" | "expectedDischargeDate">;
  events: readonly ServiceEvent[];
  today: DateOnly;
}): SickLeaveEffects {
  const { callUpDate, expectedDischargeDate } = input.profile;
  const live = input.events.filter(isLive);
  const sick = live.filter(
    (event) =>
      event.eventType === "SICK_LEAVE" &&
      compareDateOnly(event.startDate, expectedDischargeDate) <= 0 &&
      compareDateOnly(event.endDate, callUpDate) >= 0,
  );
  const undetermined = new Set<string>();

  // ② whole service period.
  const total = sum(sick, undetermined);
  const threshold = NON_DUTY_SICK_LEAVE_SERVICE_THRESHOLD_DAYS;
  const excess = {
    min: Math.max(0, total.min - threshold),
    max: Math.max(0, total.max - threshold),
  };
  const servicePeriod: ServicePeriodEffect =
    excess.max === 0
      ? { status: "WITHIN", total }
      : excess.min === excess.max
        ? { status: "EXCEEDED", total, notCountedDays: excess.min }
        : { status: "UNCERTAIN", total, notCountedDays: excess };

  // ⑤ call-up .. discharge − 30 days.
  const windowEnd = addDays(
    expectedDischargeDate,
    -LOW_SICK_LEAVE_BONUS_WINDOW_DAYS_BEFORE_DISCHARGE,
  );
  const inWindow = sick.filter(
    (event) => compareDateOnly(event.startDate, windowEnd) <= 0,
  );
  const windowTotal = sum(inWindow, undetermined, windowEnd);
  // ⑤1호 is "병가를 받지 않은 경우": any confirmed non-duty sick leave in the
  // window, however short, rules out the 5-day tier.
  const tookSick = inWindow.some(
    (event) => (event.sickLeaveCategory ?? "UNKNOWN") === "ORDINARY",
  );
  const dutyViolationEventIds = live
    .filter(
      (event) =>
        DUTY_VIOLATION_TYPES.has(event.eventType) &&
        compareDateOnly(event.startDate, windowEnd) <= 0,
    )
    .map((event) => event.id);

  const reasons: string[] = [];
  let status: BonusLeaveStatus;
  let extraLeaveDays: DayInterval;
  if (dutyViolationEventIds.length > 0) {
    status = "NOT_ELIGIBLE";
    extraLeaveDays = { min: 0, max: 0 };
    reasons.push("결근·복무이탈 기록이 있으면 추가 연가 대상이 아니에요.");
  } else if (windowTotal.min > 2) {
    status = "NOT_ELIGIBLE";
    extraLeaveDays = { min: 0, max: 0 };
    reasons.push("공무 외 병가가 통틀어 2일을 넘었어요.");
  } else if (windowTotal.max === 0 && !tookSick) {
    status = "ON_TRACK_5";
    extraLeaveDays = { min: 5, max: 5 };
  } else if ((windowTotal.min > 0 || tookSick) && windowTotal.max <= 2) {
    status = "ON_TRACK_2";
    extraLeaveDays = { min: 2, max: 2 };
  } else {
    status = "UNCERTAIN";
    extraLeaveDays = {
      min: windowTotal.max <= 2 ? 2 : 0,
      max: windowTotal.min === 0 && !tookSick ? 5 : 2,
    };
    reasons.push(
      "병가 종류(공무상·공무 외)를 정하지 않았거나 반일·시간 병가가 있어 정확히 판정할 수 없어요.",
    );
  }

  return {
    basis: SICK_LEAVE_EFFECTS_BASIS,
    servicePeriod,
    bonusLeave: {
      status,
      extraLeaveDays,
      windowEnd,
      windowClosed: compareDateOnly(input.today, windowEnd) > 0,
      total: windowTotal,
      dutyViolationEventIds,
      reasons,
    },
    undeterminedEventIds: [...undetermined].sort(),
  };
}
