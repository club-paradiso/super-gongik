import { formatKoreanDate } from "@super-gongik/domain";
import {
  NON_DUTY_SICK_LEAVE_SERVICE_THRESHOLD_DAYS,
  SICK_LEAVE_EFFECTS_BASIS,
  type DayInterval,
  type SickLeaveEffects,
} from "@super-gongik/rules";

/**
 * 병가 summary shared by the web leave ledger and the native client: the
 * plain statements of 병역법 시행령 제59조제2항·제5항 that
 * `evaluateSickLeaveEffects` decides, plus "남은 병가".
 *
 * "남은 병가" is NOT an entitlement balance. It is how many more days of
 * non-duty (공무 외) sick leave still count as service under 제59조②: the
 * 30-day threshold minus the total so far, as an interval when part-day or
 * unclassified records make the total uncertain. Nothing here changes the
 * discharge date or the annual-leave balance.
 */
export type SickLeaveSummary = {
  /** Days left under the 30-day threshold; {min,max} when uncertain. */
  remaining: DayInterval;
  remainingLabel: string;
  /** "공무 외 병가 N일 / 30일" */
  usedLabel: string;
  threshold: number;
  uncertain: boolean;
  bonusText: string;
  serviceText: string | null;
  footnote: string;
  basis: typeof SICK_LEAVE_EFFECTS_BASIS;
};

export function formatDayInterval(value: DayInterval): string {
  return value.min === value.max
    ? `${value.min}일`
    : `${value.min}~${value.max}일`;
}

export function sickLeaveSummary(effects: SickLeaveEffects): SickLeaveSummary {
  const { servicePeriod, bonusLeave } = effects;
  const days = formatDayInterval;
  const threshold = NON_DUTY_SICK_LEAVE_SERVICE_THRESHOLD_DAYS;
  const total = servicePeriod.total;
  const remaining = {
    min: Math.max(0, threshold - total.max),
    max: Math.max(0, threshold - total.min),
  };
  const until = formatKoreanDate(bonusLeave.windowEnd);
  const extra = days(bonusLeave.extraLeaveDays);

  let bonusText: string;
  switch (bonusLeave.status) {
    case "ON_TRACK_5":
      bonusText = bonusLeave.windowClosed
        ? "공무 외 병가 없이 기간을 마쳤어요. 추가 연가 5일 대상이에요."
        : `지금까지 공무 외 병가 0일. ${until}까지 이대로면 추가 연가 5일을 허가받을 수 있어요.`;
      break;
    case "ON_TRACK_2":
      bonusText = bonusLeave.windowClosed
        ? `공무 외 병가 ${days(bonusLeave.total)}로 기간을 마쳤어요. 추가 연가 2일 대상이에요.`
        : `지금까지 공무 외 병가 ${days(bonusLeave.total)}. ${until}까지 통틀어 2일을 넘지 않으면 추가 연가 2일을 허가받을 수 있어요.`;
      break;
    case "NOT_ELIGIBLE":
      bonusText = `추가 연가 대상이 아니에요. ${bonusLeave.reasons.join(" ")}`;
      break;
    default:
      bonusText = `추가 연가 ${extra} 사이예요. ${bonusLeave.reasons.join(" ")}`;
  }

  let serviceText: string | null = null;
  if (servicePeriod.status === "EXCEEDED") {
    serviceText = `공무 외 병가가 통틀어 ${days(servicePeriod.total)}이라 30일을 넘은 ${servicePeriod.notCountedDays}일은 복무기간에 들어가지 않아요. 소집해제가 그만큼 늦어질 수 있어요.`;
  } else if (servicePeriod.status === "UNCERTAIN") {
    serviceText = `복무기간에서 빠질 수 있는 날: ${days(servicePeriod.notCountedDays)}. 병가 종류(공무상·공무 외)와 반일·시간 병가를 확인하면 정확해져요.`;
  } else if (servicePeriod.total.max > 0) {
    serviceText = `공무 외 병가 ${days(servicePeriod.total)} / 30일. 30일까지는 복무기간에 들어가요.`;
  }

  return {
    remaining,
    remainingLabel: days(remaining),
    usedLabel: `공무 외 병가 ${days(total)} / ${threshold}일`,
    threshold,
    uncertain: remaining.min !== remaining.max,
    bonusText,
    serviceText,
    footnote:
      "추가 연가는 결근·복무이탈 같은 복무의무 위반이 없어야 하고 복무기관장이 허가해야 받을 수 있어서, 위 연가 잔여에는 더하지 않아요. 복무기간 계산은 병무청이 확정해요. 근거: 병역법 시행령 제59조제2항·제5항.",
    basis: SICK_LEAVE_EFFECTS_BASIS,
  };
}
