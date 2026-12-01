"use client";

import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Hourglass,
  PiggyBank,
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  addMonthsToYearMonth,
  deleteCompensationSnapshot,
  versionOf,
  type RecordVersion,
  isLive,
  saveAttendanceMonth,
  saveCompensationSnapshot,
  yearMonthOf,
  type AttendanceDayOverride,
  type CompensationSnapshot,
  type CompensationRoundingPolicy,
  type DateOnly,
  type ServiceProfile,
  type UserData,
  type UserDataStore,
  type YearMonth,
} from "@super-gongik/domain";
import {
  currentPayStepOrdinal,
  findAttendanceMonth,
  suggestedHolidayNonWorkingDays,
  type MonthlyCompensationEvaluation,
  type PayBandSchedule,
} from "@super-gongik/rules";

import { Button } from "@/components/ui/button";
import { WorldEyebrow } from "@/components/ui/world-eyebrow";
import {
  DAY_KIND_LABELS,
  attendanceEditorDays,
  attendanceMonthInput,
  evaluateMoneyMonth,
} from "@super-gongik/app-model/money-model";

// Same "1,200,000원" form as the home stat card, so one amount reads the
// same on every screen. Display only: amounts arrive already rounded.
const wonFormat = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 0 });
const currency = {
  format: (amount: number) => `${wonFormat.format(amount)}원`,
};

const savedAtFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  dateStyle: "medium",
  timeStyle: "short",
});

const STATUS_LABELS = {
  CALCULATED: "계산됨",
  NEEDS_INPUT: "입력 필요",
  GATED: "검증 대기",
  UNSUPPORTED: "미지원",
} as const;

// Human names for rule bundle ids; the raw id stays visible as a secondary
// line so nothing is lost when a bundle has no name here yet.
const RULE_LABELS: Record<string, string> = {
  "kr.mma.social-service.compensation": "병무청 사회복무요원 보수 기준",
};

function monthLabel(month: YearMonth) {
  const [year, value] = month.split("-");
  return `${year}년 ${Number(value)}월`;
}

function dayLabel(date: DateOnly) {
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

const SOLDIER_SAVINGS_MONTHLY_MAX = 550_000;
const SOLDIER_SAVINGS_SOCIAL_SERVICE_MAX_MONTHS = 21;

function SoldierSavingsCalculator() {
  const [monthlyDeposit, setMonthlyDeposit] = useState(
    SOLDIER_SAVINGS_MONTHLY_MAX,
  );
  const [months, setMonths] = useState(
    SOLDIER_SAVINGS_SOCIAL_SERVICE_MAX_MONTHS,
  );
  const [annualRate, setAnnualRate] = useState(5);

  const principal = monthlyDeposit * months;
  const matchingSupport = principal;
  // Estimate regular-installment interest with each monthly deposit accruing
  // for the remaining months. Actual bank timing/rates can differ.
  const estimatedInterest =
    monthlyDeposit * (annualRate / 100 / 12) * ((months * (months + 1)) / 2);
  const estimatedTotal = principal + matchingSupport + estimatedInterest;

  return (
    <section
      className="money-history money-savings"
      aria-labelledby="soldier-savings-title"
    >
      <details className="money-savings__toggle">
        <summary>
          <h2 id="soldier-savings-title">
            <PiggyBank aria-hidden="true" size={20} /> 장병내일준비적금 계산기
            <WorldEyebrow>VAULT</WorldEyebrow>
          </h2>
        </summary>
        <p className="field-hint">
          사회복무요원 기준 예상 만기자금을 계산해요. 2026년 기준 개인 월 최대
          55만원, 최대 21개월, 사회복귀준비금은 인정 납입원금의 100%예요.
        </p>

        <div className="field-row money-savings__fields">
          <label className="form-field">
            <span>월 납입액</span>
            <div className="unit-input">
              <input
                inputMode="numeric"
                max={SOLDIER_SAVINGS_MONTHLY_MAX}
                min="0"
                step="50000"
                type="number"
                value={monthlyDeposit}
                onChange={(event) =>
                  setMonthlyDeposit(
                    Math.min(
                      SOLDIER_SAVINGS_MONTHLY_MAX,
                      Math.max(0, Number(event.target.value) || 0),
                    ),
                  )
                }
              />
              <span>원</span>
            </div>
            <small>개인 합산 한도 월 55만원</small>
          </label>
          <label className="form-field">
            <span>납입 개월</span>
            <div className="unit-input">
              <input
                inputMode="numeric"
                max={SOLDIER_SAVINGS_SOCIAL_SERVICE_MAX_MONTHS}
                min="1"
                type="number"
                value={months}
                onChange={(event) =>
                  setMonths(
                    Math.min(
                      SOLDIER_SAVINGS_SOCIAL_SERVICE_MAX_MONTHS,
                      Math.max(1, Number(event.target.value) || 1),
                    ),
                  )
                }
              />
              <span>개월</span>
            </div>
            <small>사회복무요원 최대 21개월</small>
          </label>
        </div>

        <label className="form-field">
          <span>예상 연이율</span>
          <div className="unit-input">
            <input
              inputMode="decimal"
              min="0"
              step="0.01"
              type="number"
              value={annualRate}
              onChange={(event) =>
                setAnnualRate(Math.max(0, Number(event.target.value) || 0))
              }
            />
            <span>%</span>
          </div>
          <small>은행·우대조건마다 달라 직접 조정할 수 있어요.</small>
        </label>

        <div className="money-savings__result" aria-live="polite">
          <span className="money-savings__label">예상 만기자금</span>
          <strong className="money-savings__amount num">
            {currency.format(Math.round(estimatedTotal))}
          </strong>
          <dl className="money-savings__parts">
            <div>
              <dt>원금</dt>
              <dd className="num">{currency.format(principal)}</dd>
            </div>
            <div>
              <dt>
                <span aria-hidden="true">+ </span>사회복귀준비금
              </dt>
              <dd className="num">{currency.format(matchingSupport)}</dd>
            </div>
            <div>
              <dt>
                <span aria-hidden="true">+ </span>예상 은행이자
              </dt>
              <dd className="num">
                {currency.format(Math.round(estimatedInterest))}
              </dd>
            </div>
          </dl>
        </div>
        <p className="money-reference">
          계산값은 예상치예요. 실제 이자는 은행별 금리·납입일·우대조건에 따라
          달라지고, 사회복귀준비금은 지원대상으로 인정되는 납입액을 기준으로
          지급돼요.
        </p>
      </details>
    </section>
  );
}

/**
 * Leads with what is known. The total appears only when every component is
 * calculated; otherwise a calculated base pay is shown as base pay, never
 * as a partial sum.
 */
function MoneySummary({
  compensation,
  schedule,
}: {
  compensation: MonthlyCompensationEvaluation;
  schedule: PayBandSchedule;
}) {
  const base = compensation.components.find((item) => item.key === "BASE_PAY");
  const baseAmount = base?.status === "CALCULATED" ? base.monthlyAmount : null;
  const complete = compensation.total !== null;

  let label = "이번 달 급여";
  let amount: string | null = null;
  let note = compensation.headline;
  if (complete) {
    label = "지급 기준 합계";
    amount = currency.format(compensation.total!);
    note =
      "기본 보수 + 중식비 + 교통비. 확인된 기본 보수 미지급일은 기본 보수에 반영돼요.";
  } else if (baseAmount !== null) {
    label = "확정된 기본 보수";
    amount = currency.format(baseAmount);
    note =
      "중식비·교통비는 근무일이 확인되면 더해요. 일부만 더한 합계는 보여 드리지 않아요.";
  }

  const current = schedule.status === "READY" ? schedule.current : null;
  const next = schedule.status === "READY" ? schedule.next : null;
  const payStep = currentPayStepOrdinal(
    schedule,
    compensation.serviceMonthOrdinal,
  );

  return (
    <section
      className={
        complete ? "money-summary money-summary--complete" : "money-summary"
      }
      aria-live="polite"
    >
      <p className="money-summary__label">
        {label}
        <WorldEyebrow>SUPPLY LEDGER</WorldEyebrow>
      </p>
      <strong
        className={
          amount
            ? "money-summary__amount num"
            : "money-summary__amount money-summary__amount--pending"
        }
      >
        {amount ?? "아직 계산 전"}
      </strong>
      <p className="money-summary__note">{note}</p>
      {current || compensation.equivalentRank ? (
        <dl className="money-summary__steps">
          <div>
            <dt>현재 보수 단계</dt>
            <dd>
              {current?.label ?? compensation.equivalentRank}
              {payStep ? ` ${payStep}호봉` : ""}
              {compensation.serviceMonthOrdinal
                ? ` · 복무 ${compensation.serviceMonthOrdinal}개월차`
                : ""}
            </dd>
          </div>
          {next ? (
            <div>
              <dt>다음 보수 단계</dt>
              <dd>
                {next.label} · {Number(next.startDate.slice(0, 4))}년{" "}
                {Number(next.startDate.slice(5, 7))}월부터
                {next.monthlyAmount !== null
                  ? ` · 월 ${currency.format(next.monthlyAmount)}`
                  : ""}
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </section>
  );
}

export function MoneyTab({
  data,
  profile,
  store,
  today,
  onOpenProfile,
}: {
  data: UserData;
  profile: ServiceProfile;
  store: UserDataStore;
  today: DateOnly;
  onOpenProfile: () => void;
}) {
  const [month, setMonth] = useState<YearMonth>(yearMonthOf(today));
  const attendance = findAttendanceMonth(data.attendanceMonths, month);
  const { compensation, schedule } = useMemo(
    () => evaluateMoneyMonth(data, profile, month, today),
    [data, profile, month, today],
  );
  const snapshots = data.compensationSnapshots
    .filter((item) => isLive(item) && item.month === month)
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt));
  const [message, setMessage] = useState("");
  // Failed writes get the error style, never the success one.
  const [snapshotError, setSnapshotError] = useState("");
  // Lives here: saving re-keys the editor (new revision) and would drop it.
  const [attendanceMessage, setAttendanceMessage] = useState("");

  function changeMonth(amount: number) {
    setMonth(addMonthsToYearMonth(month, amount));
    setMessage("");
    setSnapshotError("");
    setAttendanceMessage("");
  }

  async function saveSnapshot() {
    setMessage("");
    setSnapshotError("");
    const result = await store.run((current, context) =>
      saveCompensationSnapshot(
        current,
        {
          month,
          ruleId: compensation.rule?.id ?? "",
          ruleVersion: compensation.rule?.version ?? "",
          total: compensation.total,
          evaluation: JSON.parse(JSON.stringify(compensation)) as Record<
            string,
            unknown
          >,
        },
        context,
      ),
    );
    if (result.ok) setMessage("이 계산을 저장했어요.");
    else setSnapshotError(result.errors[0]?.message ?? "저장하지 못했어요.");
  }

  async function removeSnapshot(snapshot: CompensationSnapshot) {
    setMessage("");
    setSnapshotError("");
    // The version shown here: a snapshot changed elsewhere is not deleted
    // from a stale list (STALE_RECORD, 02-B SG-DATA-04).
    const result = await store.run((current, context) =>
      deleteCompensationSnapshot(
        current,
        snapshot.id,
        context,
        versionOf(snapshot),
      ),
    );
    if (!result.ok) {
      setSnapshotError(result.errors[0]?.message ?? "삭제하지 못했어요.");
    }
  }

  return (
    <section className="money-page" aria-label="월별 급여 기준">
      <div className="month-switch">
        <button
          aria-label="이전 달"
          onClick={() => changeMonth(-1)}
          type="button"
        >
          <ChevronLeft aria-hidden="true" size={20} />
        </button>
        <h2 className="num">{monthLabel(month)}</h2>
        <button
          aria-label="다음 달"
          onClick={() => changeMonth(1)}
          type="button"
        >
          <ChevronRight aria-hidden="true" size={20} />
        </button>
      </div>

      <div className="money-overview">
        <MoneySummary compensation={compensation} schedule={schedule} />

        {compensation.components.length ? (
          <div className="money-list">
            {compensation.components.map((component) => (
              <article
                className={
                  component.monthlyAmount !== null
                    ? "money-item"
                    : "money-item money-item--pending"
                }
                key={component.key}
              >
                <div className="money-item__head">
                  <div className="money-list__title">
                    <span>{component.label}</span>
                    <span
                      className={`badge badge--${component.status.toLowerCase()}`}
                    >
                      {STATUS_LABELS[component.status]}
                    </span>
                  </div>
                  <strong className="money-item__amount num">
                    {component.monthlyAmount !== null
                      ? currency.format(component.monthlyAmount)
                      : "—"}
                  </strong>
                </div>
                {component.dailyRate !== null ||
                component.eligibleDays !== null ? (
                  <p className="money-formula num">
                    1일{" "}
                    {component.dailyRate !== null
                      ? currency.format(component.dailyRate)
                      : "금액 미입력"}{" "}
                    × {component.eligibleDays ?? "?"}일
                  </p>
                ) : null}
                <p>{component.explanation}</p>
                {component.rateSource ? (
                  <p className="money-reference">
                    {component.rateSource === "OFFICIAL_MINIMUM"
                      ? "1일 금액 출처: 병무청 2026년 지급 기준(최소기준)"
                      : "1일 금액 출처: 내가 입력한 값 (공식 금액 아님)"}
                  </p>
                ) : null}
                <details className="money-basis">
                  <summary>근거 법령·기준</summary>
                  <p>{component.basis}</p>
                </details>
              </article>
            ))}
          </div>
        ) : null}

        {compensation.unresolved.length ? (
          <section className="money-unresolved">
            <h2>
              <Hourglass aria-hidden="true" size={18} />
              아직 계산하지 못하는 것
            </h2>
            <ul className="plain-list">
              {compensation.unresolved.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <Button onClick={onOpenProfile} type="button" variant="outline">
              내 정보에서 입력하기
            </Button>
          </section>
        ) : null}
      </div>

      {compensation.serviceDays &&
      compensation.serviceDays.status !== "UNSUPPORTED" &&
      profile.workWeekdays ? (
        <AttendanceEditor
          key={`${month}-${attendance?.revision ?? 0}`}
          evaluation={compensation}
          existing={attendance}
          message={attendanceMessage}
          month={month}
          onMessage={setAttendanceMessage}
          store={store}
        />
      ) : null}

      <div className="money-more">
        <section className="rule-note" aria-labelledby="money-rule-title">
          <h2 id="money-rule-title">
            계산 기준
            <WorldEyebrow>CODEX</WorldEyebrow>
          </h2>
          {compensation.rule ? (
            <dl>
              <div>
                <dt>적용 규칙</dt>
                <dd
                  className="rule-note__rule"
                  title={`${compensation.rule.id} v${compensation.rule.version}`}
                >
                  <span>
                    {RULE_LABELS[compensation.rule.id] ?? compensation.rule.id}
                  </span>
                  <small className="num">
                    {compensation.rule.id} v{compensation.rule.version}
                  </small>
                </dd>
              </div>
              <div>
                <dt>적용 기간</dt>
                <dd className="num">
                  {compensation.rule.effectiveFrom} ~{" "}
                  {compensation.rule.effectiveUntil ?? "현재"}
                </dd>
              </div>
              <div>
                <dt>원문 확인일</dt>
                <dd className="num">{compensation.rule.verifiedAt}</dd>
              </div>
              <div>
                <dt>기준일</dt>
                <dd className="num">{compensation.asOfDate}</dd>
              </div>
            </dl>
          ) : (
            <p>적용할 수 있는 검증된 규칙이 없어요.</p>
          )}
          {compensation.assumptions.length ? (
            <ul className="plain-list">
              {compensation.assumptions.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          {compensation.rule ? (
            <details className="money-sources">
              <summary>출처 {compensation.rule.sources.length}건</summary>
              <ul className="source-list">
                {compensation.rule.sources.map((source) => (
                  <li key={`${source.title}-${source.url}`}>
                    <a href={source.url} rel="noreferrer" target="_blank">
                      {source.title}
                      <ExternalLink aria-hidden="true" size={13} />
                    </a>
                    <small>{source.authority}</small>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        <SoldierSavingsCalculator />

        {compensation.rule ? (
          <section className="money-history">
            <h2>저장한 계산</h2>
            <p className="field-hint">
              저장하면 그때의 규칙 버전·입력·결과가 그대로 남아요. 규칙이
              바뀌어도 다시 계산되지 않아요.
            </p>
            <Button
              onClick={() => void saveSnapshot()}
              type="button"
              variant="outline"
            >
              이 달 계산 저장
            </Button>
            {message ? (
              <p className="save-message" role="status">
                {message}
              </p>
            ) : null}
            {snapshotError ? (
              <p className="form-error" role="alert">
                {snapshotError}
              </p>
            ) : null}
            {snapshots.length ? (
              <ul className="snapshot-list">
                {snapshots.map((snapshot) => (
                  <li key={snapshot.id}>
                    <div>
                      <strong className="num">
                        {snapshot.total !== null
                          ? currency.format(snapshot.total)
                          : "합계 없음"}
                      </strong>
                      <small className="num">
                        {savedAtFormat.format(new Date(snapshot.generatedAt))} ·
                        규칙 v{snapshot.ruleVersion}
                      </small>
                    </div>
                    <Button
                      onClick={() => void removeSnapshot(snapshot)}
                      type="button"
                      variant="ghost"
                    >
                      삭제
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}
      </div>
    </section>
  );
}

function AttendanceEditor({
  evaluation,
  existing,
  message,
  month,
  onMessage,
  store,
}: {
  evaluation: MonthlyCompensationEvaluation;
  existing: ReturnType<typeof findAttendanceMonth>;
  message: string;
  month: YearMonth;
  onMessage: (message: string) => void;
  store: UserDataStore;
}) {
  const days = evaluation.serviceDays?.days ?? [];
  const holidaySuggestion = suggestedHolidayNonWorkingDays(days);
  const holidayNames = new Map(
    holidaySuggestion.holidays.map((holiday) => [holiday.date, holiday.name]),
  );
  // A month the user has not saved yet starts with the official holidays
  // already marked. Nothing is counted until the user saves.
  const prefilledHolidays = existing
    ? []
    : holidaySuggestion.holidays.map((holiday) => holiday.date);
  const [nonWorking, setNonWorking] = useState<Set<DateOnly>>(
    new Set(existing?.nonWorkingDates ?? prefilledHolidays),
  );
  const unmarkedHolidays = holidaySuggestion.holidays.filter(
    (holiday) => !nonWorking.has(holiday.date),
  );
  // Partial decisions are kept locally; only days with both answers are saved.
  const [decisions, setDecisions] = useState<
    Map<DateOnly, Partial<AttendanceDayOverride>>
  >(new Map((existing?.dayOverrides ?? []).map((item) => [item.date, item])));
  const [hadAbsence, setHadAbsence] = useState(
    existing?.hadNonPayableAbsence ?? false,
  );
  // The confirmation this editor opened on (null: none yet), so a save never
  // silently replaces one saved meanwhile in another tab (SG-DATA-04).
  const [openedOn, setOpenedOn] = useState<RecordVersion | null>(
    existing ? versionOf(existing) : null,
  );
  const [nonPayableDates, setNonPayableDates] = useState<Set<DateOnly>>(
    new Set(existing?.nonPayableDates ?? []),
  );
  const [nonPayableDatesConfirmed, setNonPayableDatesConfirmed] = useState(
    existing?.nonPayableDatesConfirmed ?? false,
  );
  const [roundingPolicy, setRoundingPolicy] =
    useState<CompensationRoundingPolicy | null>(
      existing?.roundingPolicy ?? null,
    );
  const derivedNonPayableDates =
    evaluation.basePayAdjustment?.derivedNonPayableDates ?? [];
  const derivedNonPayableSet = new Set(derivedNonPayableDates);

  const { scheduled, decisionDays } = attendanceEditorDays(days, nonWorking);

  function toggleNonWorking(date: DateOnly) {
    setNonWorking((current) => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  function markHolidays() {
    setNonWorking((current) => {
      const next = new Set(current);
      for (const holiday of unmarkedHolidays) next.add(holiday.date);
      return next;
    });
  }

  function toggleNonPayable(date: DateOnly) {
    setNonPayableDates((current) => {
      const next = new Set(current);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  function decide(
    date: DateOnly,
    field: "mealEligible" | "transportEligible",
    value: boolean | undefined,
  ) {
    setDecisions((current) => {
      const next = new Map(current);
      next.set(date, { ...next.get(date), date, [field]: value });
      return next;
    });
  }

  async function save() {
    onMessage("");
    const result = await store.run((current, context) =>
      saveAttendanceMonth(
        current,
        attendanceMonthInput(
          {
            month,
            nonWorkingDates: [...nonWorking],
            decisions: [...decisions.values()],
            hadNonPayableAbsence: hadAbsence,
            nonPayableDates: [...nonPayableDates],
            nonPayableDatesConfirmed,
            roundingPolicy,
          },
          evaluation,
        ),
        context,
        openedOn,
      ),
    );
    if (result.ok) setOpenedOn(versionOf(result.value));
    onMessage(
      result.ok
        ? "이 달 근무일 확인을 저장했어요."
        : (result.errors[0]?.message ?? "저장하지 못했어요."),
    );
  }

  const status = evaluation.serviceDays;
  return (
    <section className="attendance-editor">
      <h2>
        이 달 근무일 확인
        <WorldEyebrow>DUTY ROSTER</WorldEyebrow>
      </h2>
      <p className="field-hint">
        {holidayHint(holidaySuggestion, prefilledHolidays.length)} 기관 휴무일이
        더 있으면 표시하고, 저장해야 중식비·교통비 일수를 세요.
        {status?.missing.includes("MONTH_RECONFIRMATION")
          ? " 확인한 뒤 기록이 바뀌어 다시 저장해야 해요."
          : ""}
      </p>
      {unmarkedHolidays.length ? (
        <div className="holiday-offer">
          <p>
            쉬는 날로 표시하지 않은 공휴일이 {unmarkedHolidays.length}일 있어요:{" "}
            {unmarkedHolidays
              .map((holiday) => `${dayLabel(holiday.date)} ${holiday.name}`)
              .join(", ")}
          </p>
          <Button onClick={markHolidays} type="button" variant="outline">
            공휴일 쉬는 날로 표시
          </Button>
        </div>
      ) : null}
      {status ? (
        <p className="attendance-summary">
          <span>
            중식비 대상{" "}
            <strong className="num">{status.mealEligibleDays ?? "?"}일</strong>
          </span>
          <span aria-hidden="true" className="attendance-summary__sep">
            {" · "}
          </span>
          <span>
            교통비 대상{" "}
            <strong className="num">
              {status.transportEligibleDays ?? "?"}일
            </strong>
          </span>
        </p>
      ) : null}

      <fieldset className="form-field choice-field">
        <legend>근무 요일 중 쉬는 날 (공휴일·기관 휴무)</legend>
        {/* A month of day tiles made this page several screens long on a
            phone. The count is what most people check; the grid opens on
            demand. */}
        <details className="day-grid-toggle">
          <summary>
            쉬는 날 <strong className="num">{nonWorking.size}일</strong> 표시됨
            · 날짜별로 보기·고치기
          </summary>
          <div className="day-grid">
            {scheduled.map((day) => (
              <label className="day-toggle" data-kind={day.kind} key={day.date}>
                <input
                  checked={nonWorking.has(day.date)}
                  onChange={() => toggleNonWorking(day.date)}
                  type="checkbox"
                />
                <span className="num">{dayLabel(day.date)}</span>
                <small
                  className={
                    holidayNames.has(day.date)
                      ? "day-toggle__holiday"
                      : undefined
                  }
                >
                  {shortHolidayName(holidayNames.get(day.date)) ??
                    DAY_KIND_LABELS[day.kind]}
                </small>
              </label>
            ))}
          </div>
        </details>
      </fieldset>

      {decisionDays.length ? (
        <fieldset className="form-field choice-field attendance-decisions">
          <legend>중식비·교통비 지급 여부를 정할 날</legend>
          {decisionDays.map((day) => (
            <div className="decision-row" key={day.date}>
              <span className="num">
                {dayLabel(day.date)}
                <small>{DAY_KIND_LABELS[day.kind]}</small>
              </span>
              {(
                [
                  ["mealEligible", "중식비"],
                  ["transportEligible", "교통비"],
                ] as const
              ).map(([field, label]) => {
                const value = decisions.get(day.date)?.[field];
                return (
                  <label key={field}>
                    {label}
                    <select
                      aria-label={`${dayLabel(day.date)} ${label}`}
                      value={value === undefined ? "" : value ? "yes" : "no"}
                      onChange={(event) =>
                        decide(
                          day.date,
                          field,
                          event.target.value === ""
                            ? undefined
                            : event.target.value === "yes",
                        )
                      }
                    >
                      <option value="">미정</option>
                      <option value="yes">받음</option>
                      <option value="no">안 받음</option>
                    </select>
                  </label>
                );
              })}
            </div>
          ))}
          <small>
            종일 휴가를 포함해 휴가·외출·지각·조퇴·교육·훈련 날의 중식비·교통비
            지급 여부는 법령과 병무청 지급 기준에 휴가 종류별로 정해져 있지
            않아요. 복무기관 기준대로 둘 다 골라야 그날이 계산에 들어가요.
            하나라도 미정이면 합계를 내지 않아요.
          </small>
        </fieldset>
      ) : null}

      <fieldset className="form-field choice-field attendance-nonpay">
        <legend>기본 보수 미지급 날짜</legend>
        <p className="field-hint">
          복무중단·복무이탈·연가 초과 결근·보수 미지급 병가처럼 기본 보수를 받지
          않는 날짜만 표시하세요. 중식비·교통비 판단과는 별개예요.
        </p>
        {derivedNonPayableDates.length ? (
          <p className="field-hint">
            복무 기록에서 {derivedNonPayableDates.length}일을 자동 도출했어요.
            자동 도출 날짜는 원본 복무 기록을 수정해야 바뀌어요.
          </p>
        ) : null}
        <details
          className="day-grid-toggle"
          open={derivedNonPayableDates.length > 0 || undefined}
        >
          <summary>
            미지급 날짜{" "}
            <strong className="num">
              {new Set([...nonPayableDates, ...derivedNonPayableSet]).size}일
            </strong>{" "}
            · 날짜별로 보기·고치기
          </summary>
          <div className="day-grid">
            {days
              .filter((day) => day.kind !== "OUTSIDE_SERVICE")
              .map((day) => (
                <label className="day-toggle" key={`nonpay-${day.date}`}>
                  <input
                    checked={
                      nonPayableDates.has(day.date) ||
                      derivedNonPayableSet.has(day.date)
                    }
                    disabled={derivedNonPayableSet.has(day.date)}
                    onChange={() => toggleNonPayable(day.date)}
                    type="checkbox"
                  />
                  <span className="num">{dayLabel(day.date)}</span>
                  <small>
                    {derivedNonPayableSet.has(day.date)
                      ? "기록에서 자동 도출"
                      : nonPayableDates.has(day.date)
                        ? "미지급"
                        : "지급"}
                  </small>
                </label>
              ))}
          </div>
        </details>
        <label className="check-row">
          <input
            checked={nonPayableDatesConfirmed}
            onChange={(event) =>
              setNonPayableDatesConfirmed(event.target.checked)
            }
            type="checkbox"
          />
          이 달의 기본 보수 미지급 날짜를 전부 확인했어요
        </label>
        <label className="check-row">
          <input
            checked={hadAbsence}
            onChange={(event) => setHadAbsence(event.target.checked)}
            type="checkbox"
          />
          정확한 날짜를 아직 모르는 미지급 사유가 남아 있어요
        </label>
      </fieldset>

      <label className="form-field attendance-rounding">
        <span>기본 보수 끝수 처리</span>
        <select
          value={roundingPolicy ?? ""}
          onChange={(event) =>
            setRoundingPolicy(
              (event.target.value || null) as CompensationRoundingPolicy | null,
            )
          }
        >
          <option value="">아직 확인하지 않음</option>
          <option value="NATIONAL_TREASURY_ARTICLE_47">
            국고금 관리법 제47조 적용 확인 (10원 미만 버림)
          </option>
          <option value="INSTITUTION_CONFIRMED_TRUNCATE_SUB_10">
            기관에서 10원 미만 절사 적용을 직접 확인
          </option>
          <option value="INSTITUTION_OTHER_OR_UNKNOWN">
            기관이 다른 방식 사용 / 정확한 방식 미확인
          </option>
        </select>
        <small>
          국가기관 이름만 보고 자동 선택하지 않아요. 지급 회계 기준을 실제로
          확인한 경우에만 선택하세요.
        </small>
      </label>

      <Button
        className="attendance-save"
        onClick={() => void save()}
        size="large"
        type="button"
      >
        이 달 확인 저장
      </Button>
      {message ? (
        <p className="save-message" role="status">
          {message}
        </p>
      ) : null}
    </section>
  );
}

function holidayHint(
  suggestion: ReturnType<typeof suggestedHolidayNonWorkingDays>,
  prefilled: number,
): string {
  if (!suggestion.covered)
    return "이 달은 공휴일 자료가 없어 쉬는 날을 직접 표시해야 해요.";
  if (!suggestion.holidays.length)
    return "이 달 근무 요일에는 관공서 공휴일이 없어요.";
  if (prefilled)
    return `관공서 공휴일 ${prefilled}일을 쉬는 날로 미리 표시했어요.`;
  return "관공서 공휴일은 이름으로 표시돼 있어요.";
}

/** "대체공휴일(개천절)" → "대체공휴일" so the name fits a day tile. */
function shortHolidayName(name: string | undefined): string | undefined {
  return name?.replace(/\(.*\)$/, "");
}
