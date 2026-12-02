import {
  ANNUAL_LEAVE_CUMULATIVE_MINUTES_PER_DAY,
  formatKoreanDate,
  formatLeaveQuantity,
  isDateOnly,
  type DateOnly,
  type LeaveLedger,
  type LeaveQuantity,
  type UserData,
  yearMonthOf,
} from "@super-gongik/domain";
import {
  currentPayStepOrdinal,
  deriveAnnualLeaveCredits,
  derivePayBandSchedule,
  evaluateSickLeaveEffects,
  findAttendanceMonth,
} from "@super-gongik/rules";

// The web home model and projection glue are pure modules with no React or
// DOM imports. The native client runs them unchanged instead of
// re-implementing their phase, milestone and pay-card decisions in Swift, so
// both clients show the same hero, leave card and pay card for the same data.
import { buildHomeModel } from "@super-gongik/app-model/home-model";
import { homeSetupSteps } from "@super-gongik/app-model/home-setup";
import { sickLeaveSummary } from "@super-gongik/app-model/sick-leave-summary";
import { buildAppProjection } from "@super-gongik/app-model/projections";
import {
  CATEGORY_LABELS,
  EVENT_CATEGORY,
  describeTiming,
  eventLabel,
} from "@super-gongik/app-model/event-display";

/**
 * Display strings for the leave screen, formatted exactly as the web ledger
 * panel formats them: balances and entries with the 8-hour cumulative day
 * (`ANNUAL_LEAVE_CUMULATIVE_MINUTES_PER_DAY`), per-type totals without a
 * workday assumption.
 */
function presentLedger(ledger: LeaveLedger) {
  const format = (value: LeaveQuantity) =>
    formatLeaveQuantity(value, ANNUAL_LEAVE_CUMULATIVE_MINUTES_PER_DAY);
  const balance = ledger.balance;
  // Same display transform as the web ledger panel's `withKoreanDates`:
  // ISO dates inside rule text read as "2026. 08. 28.".
  const koreanDates = (text: string) =>
    text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) =>
      isDateOnly(date) ? formatKoreanDate(date) : date,
    );
  return {
    credits: ledger.credits.map((credit) => ({
      amount:
        credit.countedHalfDays !== null
          ? formatLeaveQuantity(
              { halfDays: credit.countedHalfDays, minutes: 0 },
              null,
            )
          : "미확인",
      explanation: koreanDates(credit.explanation),
    })),
    balance: {
      granted: format(balance.granted),
      upcomingCredits: format(balance.upcomingCredits),
      corrections: format(balance.corrections),
      used: format(balance.used),
      scheduled: format(balance.scheduled),
      available: format(balance.available),
      remainingAfterScheduled: format(balance.remainingAfterScheduled),
    },
    entries: ledger.entries.map((entry) => ({
      delta: format(entry.delta),
      running: format(entry.running),
    })),
    byType: ledger.byType.map((item) => formatLeaveQuantity(item.total, null)),
    attendanceTotal: format({
      halfDays: 0,
      minutes:
        ledger.attendanceMinutes.OUTING +
        ledger.attendanceMinutes.LATE_ARRIVAL +
        ledger.attendanceMinutes.EARLY_LEAVE,
    }),
    reconciliation:
      ledger.reconciliation.status === "MATCH" ||
      ledger.reconciliation.status === "DIFFERENT"
        ? {
            institutionRemaining: format(
              ledger.reconciliation.institutionRemaining,
            ),
            appRemaining: format(ledger.reconciliation.appRemaining),
            difference: format(ledger.reconciliation.difference),
          }
        : null,
  };
}

/**
 * What every native screen renders for one Seoul civil date: the web's
 * `buildAppProjection` and `buildHomeModel`, plus the credit list and pay
 * band schedule the money and leave screens read directly.
 */
export function buildNativeProjection(data: UserData, today: string) {
  if (!isDateOnly(today)) throw new RangeError(`Invalid date: ${today}`);
  const date = today as DateOnly;
  const profile = data.profile;
  if (!profile) return { today: date, profile: null } as const;

  const projection = buildAppProjection(data, profile, date);
  const payBands = derivePayBandSchedule(profile, date);
  const home = buildHomeModel(profile, projection, date);
  return {
    today: date,
    profile,
    ...projection,
    home,
    // Same inputs as the web home's setup checklist (service-app.tsx).
    homeSetup: homeSetupSteps({
      profile,
      leaveNeedsConfirmation: home.leave.kind === "NEEDS_CONFIRMATION",
      attendanceSavedThisMonth:
        findAttendanceMonth(data.attendanceMonths, yearMonthOf(date)) != null,
    }),
    // 남은 병가 and the 제59조 statements, as the web leave ledger shows them.
    sickLeave: sickLeaveSummary(
      evaluateSickLeaveEffects({ profile, events: data.events, today: date }),
    ),
    leaveText: presentLedger(projection.ledger),
    eventDisplay: Object.fromEntries(
      projection.liveEvents.map((event) => [
        event.id,
        {
          category: EVENT_CATEGORY[event.eventType],
          categoryLabel: CATEGORY_LABELS[EVENT_CATEGORY[event.eventType]],
          label: eventLabel(event),
          timing: describeTiming(event),
        },
      ]),
    ),
    credits: deriveAnnualLeaveCredits({
      callUpDate: profile.callUpDate,
      referenceDate: date,
    }),
    payBands,
    // Same inputs as the web money tab and home model.
    payStepOrdinal: currentPayStepOrdinal(
      payBands,
      projection.compensation.serviceMonthOrdinal,
    ),
  };
}

export type NativeProjection = ReturnType<typeof buildNativeProjection>;
