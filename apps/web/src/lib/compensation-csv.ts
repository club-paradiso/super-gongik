import {
  addMonthsToYearMonth,
  toCsv,
  yearMonthOf,
  type DateOnly,
  type UserData,
  type YearMonth,
} from "@super-gongik/domain";
import {
  EQUIVALENT_RANK_LABELS,
  type CompensationComponent,
  type MonthlyCompensationEvaluation,
} from "@super-gongik/rules";

import { evaluateMoneyMonth } from "@super-gongik/app-model/money-model";

/**
 * Month-by-month compensation export (급여 내역 CSV).
 *
 * Every row is the same evaluation the 급여 screen shows for that month
 * (`evaluateMoneyMonth`), so the file can never disagree with the app. The
 * fail-closed rules of the engine carry over unchanged:
 *
 * - an amount cell is filled only when that component is CALCULATED; an
 *   unknown amount is an empty cell, never 0;
 * - the total is filled only when the month is COMPLETE;
 * - every row states its status and the reasons it is incomplete.
 *
 * Rows run from the call-up month to the earlier of the current month and
 * the discharge month. Future months are left out: their records do not
 * exist yet, so a figure for them would be a forecast, not a record.
 */

const STATUS_LABELS: Record<MonthlyCompensationEvaluation["status"], string> = {
  COMPLETE: "계산 완료",
  PARTIAL: "일부만 계산",
  UNSUPPORTED: "계산 불가",
};

const COMPONENT_STATUS_LABELS: Record<CompensationComponent["status"], string> =
  {
    CALCULATED: "계산됨",
    NEEDS_INPUT: "입력 필요",
    GATED: "확인 필요",
    UNSUPPORTED: "계산 불가",
  };

const RATE_SOURCE_LABELS = {
  OFFICIAL_MINIMUM: "공식 기준",
  USER_INPUT: "직접 입력",
} as const;

export const COMPENSATION_CSV_HEADER = [
  "월",
  "상태",
  "상당 계급",
  "복무 개월차",
  "기본급(원)",
  "기본급 상태",
  "식비(원)",
  "식비 상태",
  "식비 일액(원)",
  "식비 인정일수",
  "식비 일액 출처",
  "교통비(원)",
  "교통비 상태",
  "교통비 일액(원)",
  "교통비 인정일수",
  "교통비 일액 출처",
  "합계(원)",
  "계산하지 못한 이유",
  "적용 기준",
  "기준일",
] as const;

/** Months covered by the export, oldest first. Empty before call-up. */
export function compensationExportMonths(
  callUpDate: DateOnly,
  expectedDischargeDate: DateOnly,
  today: DateOnly,
): YearMonth[] {
  const first = yearMonthOf(callUpDate);
  const discharge = yearMonthOf(expectedDischargeDate);
  const current = yearMonthOf(today);
  const last = current < discharge ? current : discharge;
  const months: YearMonth[] = [];
  for (let month = first; month <= last;) {
    months.push(month);
    month = addMonthsToYearMonth(month, 1);
  }
  return months;
}

function componentCells(
  evaluation: MonthlyCompensationEvaluation,
  key: CompensationComponent["key"],
  withRate: boolean,
): Array<string | number | null> {
  const component = evaluation.components.find((item) => item.key === key);
  if (!component) {
    return withRate ? ["", "", "", "", ""] : ["", ""];
  }
  const amount =
    component.status === "CALCULATED" ? component.monthlyAmount : null;
  const cells: Array<string | number | null> = [
    amount,
    COMPONENT_STATUS_LABELS[component.status],
  ];
  if (withRate) {
    cells.push(
      component.dailyRate,
      component.eligibleDays,
      component.rateSource ? RATE_SOURCE_LABELS[component.rateSource] : "",
    );
  }
  return cells;
}

function ruleLabel(evaluation: MonthlyCompensationEvaluation): string {
  if (!evaluation.rule) return "";
  return `${evaluation.rule.id} ${evaluation.rule.version}`;
}

export function compensationRow(
  evaluation: MonthlyCompensationEvaluation,
): Array<string | number | null> {
  const reasons =
    evaluation.status === "COMPLETE"
      ? ""
      : Array.from(new Set(evaluation.unresolved)).join(" / ");
  return [
    evaluation.month,
    STATUS_LABELS[evaluation.status],
    evaluation.equivalentRank
      ? (EQUIVALENT_RANK_LABELS[evaluation.equivalentRank] ??
        evaluation.equivalentRank)
      : "",
    evaluation.serviceMonthOrdinal,
    ...componentCells(evaluation, "BASE_PAY", false),
    ...componentCells(evaluation, "MEAL", true),
    ...componentCells(evaluation, "TRANSPORT", true),
    evaluation.status === "COMPLETE" ? evaluation.total : null,
    reasons,
    ruleLabel(evaluation),
    evaluation.asOfDate,
  ];
}

/** null when there is no profile (nothing to evaluate). */
export function compensationHistoryToCsv(
  data: UserData,
  today: DateOnly,
): string | null {
  const profile = data.profile;
  if (!profile) return null;
  const rows = compensationExportMonths(
    profile.callUpDate,
    profile.expectedDischargeDate,
    today,
  ).map((month) =>
    compensationRow(
      evaluateMoneyMonth(data, profile, month, today).compensation,
    ),
  );
  return toCsv([[...COMPENSATION_CSV_HEADER], ...rows]);
}
