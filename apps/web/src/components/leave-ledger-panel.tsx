"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { WorldEyebrow } from "@/components/ui/world-eyebrow";

import {
  AlertTriangle,
  CalendarPlus2,
  CheckCircle2,
  Download,
  ListChecks,
  Scale,
  SlidersHorizontal,
  Stethoscope,
} from "lucide-react";
import { type FormEvent, useState } from "react";

import {
  ANNUAL_LEAVE_CUMULATIVE_MINUTES_PER_DAY,
  addLeaveCorrection,
  confirmLeaveCredit,
  deleteLeaveAdjustment,
  versionOf,
  formatDurationMinutes,
  formatLeaveQuantity,
  formatKoreanDate,
  isLive,
  leaveLedgerToCsv,
  type DateOnly,
  type LeaveLedger,
  type ServiceProfile,
  type UserData,
  type UserDataStore,
} from "@super-gongik/domain";

import {
  evaluateSickLeaveEffects,
  type DayInterval,
} from "@super-gongik/rules";

import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { downloadTextFile } from "@/lib/download";

const CREDIT_STATE_LABELS = {
  COUNTED: "규칙 확인",
  CONFIRMED_BY_USER: "직접 확인",
  PENDING_CONFIRMATION: "확인 필요",
  UPCOMING: "부여 예정",
} as const;

/**
 * Rule and credit notes embed ISO dates ("2026-08-28 시행 …"). Show them in
 * the same "2026. 08. 28." form as the grant lines beside them. Display
 * only: the underlying text and dates are untouched.
 */
function withKoreanDates(text: string) {
  return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (date) => {
    try {
      return formatKoreanDate(date as DateOnly);
    } catch {
      return date;
    }
  });
}

export function LeaveLedgerPanel({
  data,
  ledger,
  profile,
  store,
  today,
}: {
  data: UserData;
  ledger: LeaveLedger;
  profile: ServiceProfile;
  store: UserDataStore;
  today: DateOnly;
}) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const workday = profile.workdayMinutes;
  const balance = ledger.balance;
  const format = (value: { halfDays: number; minutes: number }) =>
    formatLeaveQuantity(value, ANNUAL_LEAVE_CUMULATIVE_MINUTES_PER_DAY);

  async function run(
    action: Parameters<UserDataStore["run"]>[0],
    success: string,
  ) {
    setError("");
    const result = await store.run(action);
    if (result.ok) setMessage(success);
    else setError(result.errors[0]?.message ?? "저장하지 못했어요.");
    return result.ok;
  }

  const corrections = data.leaveAdjustments.filter(
    (item) => isLive(item) && item.kind === "CORRECTION",
  );
  const reconciliation = ledger.reconciliation;
  const otherTypes = ledger.byType.filter(
    (item) =>
      item.count > 0 &&
      [
        "SICK_LEAVE",
        "OFFICIAL_LEAVE",
        "SPECIAL_LEAVE",
        "COMPASSIONATE_LEAVE",
      ].includes(item.eventType),
  );
  const attendance = ledger.attendanceMinutes;

  // The balance stays "확인 필요" until the first pending grant is confirmed,
  // and that form used to sit far below the fold. Offer it right under the
  // balance; the list below then shows it without a second form.
  const firstPending =
    balance.status === "NEEDS_CREDIT_CONFIRMATION"
      ? (ledger.credits.find(
          (credit) => credit.state === "PENDING_CONFIRMATION",
        ) ?? null)
      : null;
  const confirmCredit = (
    credit: (typeof ledger.credits)[number],
    days: number,
  ) =>
    run(
      (current, context) =>
        confirmLeaveCredit(
          current,
          {
            creditKey: credit.key,
            grantDate: credit.grantDate,
            days,
            reason: "기관 부여 일수 직접 확인",
          },
          context,
        ),
      `${credit.label}를 ${days}일로 확인했어요.`,
    );

  return (
    <div className="ledger">
      <section className="ledger-summary" aria-labelledby="ledger-title">
        <div className="ledger-summary__main">
          <p className="eyebrow" id="ledger-title">
            남은 연가
          </p>
          <strong
            className={
              balance.status === "NEEDS_CREDIT_CONFIRMATION"
                ? "ledger-summary__value ledger-summary__value--attention"
                : "ledger-summary__value num"
            }
          >
            {balance.status === "NEEDS_CREDIT_CONFIRMATION"
              ? "부여 일수 확인 필요"
              : format(balance.remainingAfterScheduled)}
          </strong>
          {balance.scheduled.halfDays || balance.scheduled.minutes ? (
            <p className="num">
              예정된 연가 {format(balance.scheduled)}을 뺀 값이에요.
            </p>
          ) : null}
        </div>
        <dl className="ledger-summary__grid num">
          <div>
            <dt>부여</dt>
            <dd>{format(balance.granted)}</dd>
          </div>
          <div>
            <dt>사용</dt>
            <dd>{format(balance.used)}</dd>
          </div>
          <div>
            <dt>예정</dt>
            <dd>{format(balance.scheduled)}</dd>
          </div>
          <div>
            <dt>보정</dt>
            <dd>{format(balance.corrections)}</dd>
          </div>
        </dl>
        {firstPending ? (
          <div className="ledger-summary__confirm">
            <p>
              <strong>
                {firstPending.label}가 며칠 부여됐는지 한 번만 확인해 주세요.
              </strong>{" "}
              확인하면 남은 연가를 바로 계산해요.
            </p>
            <CreditConfirmForm
              defaultDays={firstPending.referenceDays}
              onSubmit={(days) => confirmCredit(firstPending, days)}
              referenceDays={firstPending.referenceDays}
            />
          </div>
        ) : null}
        {balance.upcomingCredits.halfDays ? (
          <p className="field-hint ledger-summary__note">
            앞으로 {format(balance.upcomingCredits)}이 더 부여될 예정이에요.
          </p>
        ) : null}
      </section>

      {message ? (
        <p className="save-message" role="status">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      {ledger.warnings.length ? (
        <ul className="issue-list issue-list--warning">
          {ledger.warnings.map((warning) => (
            <li key={warning}>{withKoreanDates(warning)}</li>
          ))}
        </ul>
      ) : null}

      {/* Two independent stacks on wide screens, so short cards never leave
          holes beside tall ones. Below that the wrappers dissolve and the
          cards keep this reading order. */}
      <div className="ledger__column">
        <section className="ledger-card" aria-labelledby="credits-title">
          <h2 id="credits-title">
            <CalendarPlus2 aria-hidden="true" size={18} />
            연가 부여
            <WorldEyebrow>LEAVE LEDGER</WorldEyebrow>
          </h2>
          <ul className="credit-list">
            {ledger.credits.map((credit) => (
              <li key={credit.key}>
                <div>
                  <strong>{credit.label}</strong>
                  <span className="num">
                    {formatKoreanDate(credit.grantDate)} ·{" "}
                    {credit.countedHalfDays !== null
                      ? formatLeaveQuantity(
                          { halfDays: credit.countedHalfDays, minutes: 0 },
                          null,
                        )
                      : "미확인"}
                  </span>
                  <small>{withKoreanDates(credit.explanation)}</small>
                </div>
                <span className={`badge badge--${credit.state.toLowerCase()}`}>
                  {CREDIT_STATE_LABELS[credit.state]}
                </span>
                {(credit.state === "PENDING_CONFIRMATION" ||
                  credit.state === "CONFIRMED_BY_USER") &&
                credit.key !== firstPending?.key ? (
                  <CreditConfirmForm
                    defaultDays={
                      credit.confirmation
                        ? credit.confirmation.amountHalfDays / 2
                        : credit.referenceDays
                    }
                    onSubmit={(days) => confirmCredit(credit, days)}
                    referenceDays={credit.referenceDays}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <section className="ledger-card" aria-labelledby="reconcile-title">
          <h2 id="reconcile-title">
            <Scale aria-hidden="true" size={18} />
            기관 기록과 비교
          </h2>
          {reconciliation.status === "NO_SNAPSHOT" ? (
            <p className="field-hint">
              기관에서 받은 잔여 연가 표를 가져오면 슈퍼공익 계산과 비교해
              드려요.
            </p>
          ) : reconciliation.status === "NOT_COMPARABLE" ? (
            <p className="field-hint">
              {withKoreanDates(reconciliation.reason)}
            </p>
          ) : (
            <div
              className={`reconcile reconcile--${reconciliation.status.toLowerCase()}`}
            >
              <p className="num">
                {reconciliation.status === "MATCH" ? (
                  <CheckCircle2 aria-hidden="true" size={18} />
                ) : (
                  <AlertTriangle aria-hidden="true" size={18} />
                )}
                {formatKoreanDate(reconciliation.comparedAt)} 기준 기관{" "}
                {format(reconciliation.institutionRemaining)} · 슈퍼공익{" "}
                {format(reconciliation.appRemaining)}
              </p>
              {reconciliation.status === "DIFFERENT" ? (
                <>
                  <p>
                    차이 {format(reconciliation.difference)}. 기록이 빠졌거나
                    중복됐는지 먼저 확인해 주세요. 기관 기록이 맞다면 보정으로
                    맞출 수 있어요.
                  </p>
                  <Button
                    onClick={() =>
                      void run(
                        (current, context) =>
                          addLeaveCorrection(
                            current,
                            {
                              effectiveDate: reconciliation.comparedAt,
                              halfDays: reconciliation.difference.halfDays,
                              minutes: reconciliation.difference.minutes,
                              reason: `기관 자료(${reconciliation.comparedAt} 기준)에 맞춤`,
                            },
                            context,
                          ),
                        "기관 기록에 맞춰 보정했어요.",
                      )
                    }
                    size="compact"
                    type="button"
                    variant="outline"
                  >
                    기관 기록에 맞추기
                  </Button>
                </>
              ) : null}
              {reconciliation.assumptions.map((item) => (
                <p className="field-hint" key={item}>
                  {withKoreanDates(item)}
                </p>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="ledger__column">
        <section className="ledger-card" aria-labelledby="corrections-title">
          <h2 id="corrections-title">
            <SlidersHorizontal aria-hidden="true" size={18} />
            보정
          </h2>
          {corrections.length ? (
            <ul className="adjustment-list">
              {corrections.map((item) => (
                <li key={item.id}>
                  <span className="num">
                    {formatKoreanDate(item.effectiveDate)} ·{" "}
                    {format({
                      halfDays: item.amountHalfDays,
                      minutes: item.amountMinutes,
                    })}
                    <small>{item.reason}</small>
                  </span>
                  <button
                    onClick={() => {
                      if (window.confirm("이 보정을 삭제할까요?")) {
                        void run(
                          (current, context) =>
                            deleteLeaveAdjustment(
                              current,
                              item.id,
                              context,
                              versionOf(item),
                            ),
                          "보정을 삭제했어요.",
                        );
                      }
                    }}
                    type="button"
                  >
                    삭제
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <CorrectionForm
            today={today}
            onSubmit={(input) =>
              run(
                (current, context) =>
                  addLeaveCorrection(current, input, context),
                "보정을 저장했어요.",
              )
            }
          />
        </section>

        <SickLeaveEffectsCard data={data} profile={profile} today={today} />

        {otherTypes.length ||
        attendance.OUTING ||
        attendance.LATE_ARRIVAL ||
        attendance.EARLY_LEAVE ? (
          <section className="ledger-card" aria-labelledby="other-title">
            <h2 id="other-title">
              <ListChecks aria-hidden="true" size={18} />
              다른 휴가·근태 합계
            </h2>
            <dl className="usage-table num">
              {otherTypes.map((item) => (
                <div key={item.eventType}>
                  <dt>{item.label}</dt>
                  <dd>
                    {item.count}건 · {formatLeaveQuantity(item.total, null)}
                    {item.unresolvedCount
                      ? ` · 시간 확인 필요 ${item.unresolvedCount}건`
                      : ""}
                  </dd>
                </div>
              ))}
              {(
                [
                  ["OUTING", "허가외출"],
                  ["LATE_ARRIVAL", "허가지각"],
                  ["EARLY_LEAVE", "허가조퇴"],
                ] as const
              )
                .filter(([key]) => attendance[key] > 0)
                .map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{formatDurationMinutes(attendance[key])}</dd>
                  </div>
                ))}
            </dl>
            <p className="field-hint">
              허가지각·허가조퇴·허가외출은 질병·부상 사유가 아닌 경우 누계
              8시간을 연가 1일로 공제해 위 연가 잔여에도 반영해요.
              공가·특별휴가·청원휴가는 사유별로 기관이 승인하는 휴가라 별도
              잔여량을 계산하지 않아요.
            </p>
          </section>
        ) : null}

        <details className="ledger-card ledger-entries">
          <summary>연가 사용 내역 {ledger.entries.length}건</summary>
          {ledger.entries.length ? (
            <div className="ledger-entries__scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">날짜</th>
                    <th scope="col">내용</th>
                    <th scope="col">변동</th>
                    <th scope="col">누적</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.entries.map((entry) => (
                    <tr
                      className={entry.scheduled ? "is-scheduled" : undefined}
                      key={`${entry.kind}-${entry.referenceId}`}
                    >
                      <td>{entry.date.slice(2).replaceAll("-", ".")}</td>
                      <td>
                        {entry.label}
                        {entry.scheduled ? " (예정)" : ""}
                      </td>
                      <td>{format(entry.delta)}</td>
                      <td>{format(entry.running)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="아직 연가 사용 내역이 없어요"
              description="기록한 연가는 이곳에 모아 보여드려요."
              compact
            />
          )}
          <Button
            onClick={() =>
              downloadTextFile(
                `super-gongik-leave-ledger-${today}.csv`,
                leaveLedgerToCsv(ledger.entries),
                "text/csv;charset=utf-8",
              )
            }
            size="compact"
            type="button"
            variant="ghost"
          >
            <Download aria-hidden="true" size={16} />
            연가 내역 CSV 내려받기
          </Button>
        </details>

        <details className="ledger-card">
          <summary>계산 기준과 가정</summary>
          <ul className="plain-list">
            {ledger.assumptions.map((item) => (
              <li key={item}>{withKoreanDates(item)}</li>
            ))}
            <li>
              1일 근무시간:{" "}
              {workday
                ? `${formatDurationMinutes(workday)} (내 정보에서 설정)`
                : "미설정"}
            </li>
          </ul>
        </details>
      </div>
    </div>
  );
}

function CreditConfirmForm({
  defaultDays,
  referenceDays,
  onSubmit,
}: {
  defaultDays: number | null;
  referenceDays: number | null;
  onSubmit: (days: number) => Promise<boolean>;
}) {
  const [days, setDays] = useState(
    defaultDays === null ? "" : String(defaultDays),
  );
  const parsed = Number(days);
  const valid =
    days !== "" && Number.isInteger(parsed * 2) && parsed >= 0 && parsed <= 60;
  return (
    <form
      className="credit-confirm"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (valid) void onSubmit(parsed);
      }}
    >
      <label>
        <span>기관에서 받은 일수</span>
        <div className="unit-input">
          <input
            inputMode="decimal"
            min="0"
            max="60"
            step="0.5"
            type="number"
            value={days}
            onChange={(event) => setDays(event.target.value)}
          />
          <span>일</span>
        </div>
      </label>
      {referenceDays !== null ? (
        <small>
          현행 규칙 참고값: {referenceDays}일 (소집일 당시 규칙은 기관에 확인)
        </small>
      ) : null}
      <Button disabled={!valid} size="compact" type="submit" variant="outline">
        확인
      </Button>
    </form>
  );
}

function CorrectionForm({
  today,
  onSubmit,
}: {
  today: DateOnly;
  onSubmit: (input: {
    effectiveDate: DateOnly;
    halfDays: number;
    minutes: number;
    reason: string;
  }) => Promise<boolean>;
}) {
  const [date, setDate] = useState<string>(today);
  const [direction, setDirection] = useState<"add" | "subtract">("subtract");
  const [days, setDays] = useState("");
  const [minutes, setMinutes] = useState("");
  const [reason, setReason] = useState("");
  const halfDays = Math.round(Number(days || 0) * 2);
  const sign = direction === "add" ? 1 : -1;
  const valid =
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isInteger(Number(days || 0) * 2) &&
    Number.isInteger(Number(minutes || 0)) &&
    (halfDays > 0 || Number(minutes || 0) > 0) &&
    reason.trim().length > 0;

  return (
    <details className="correction-form">
      <summary>직접 보정하기</summary>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!valid) return;
          const ok = await onSubmit({
            effectiveDate: date as DateOnly,
            halfDays: sign * halfDays,
            minutes: sign * Number(minutes || 0),
            reason: reason.trim(),
          });
          if (ok) {
            setDays("");
            setMinutes("");
            setReason("");
          }
        }}
      >
        <p className="field-hint">
          사용 기록은 캘린더에서 고치는 것이 가장 정확해요. 보정은 기관 기록과
          맞출 때만 쓰세요.
        </p>
        <label className="form-field">
          <span>기준일</span>
          <DateInput value={date} onValueChange={setDate} />
        </label>
        <fieldset className="segmented" aria-label="보정 방향">
          {(
            [
              ["subtract", "잔여 줄이기"],
              ["add", "잔여 늘리기"],
            ] as const
          ).map(([key, label]) => (
            <label
              className={
                direction === key
                  ? "segmented__item is-active"
                  : "segmented__item"
              }
              key={key}
            >
              <input
                checked={direction === key}
                name="direction"
                onChange={() => setDirection(key)}
                type="radio"
              />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="unit-row">
          <div className="unit-input">
            <input
              aria-label="보정 일수"
              inputMode="decimal"
              min="0"
              step="0.5"
              type="number"
              value={days}
              onChange={(event) => setDays(event.target.value)}
            />
            <span>일</span>
          </div>
          <div className="unit-input">
            <input
              aria-label="보정 분"
              inputMode="numeric"
              min="0"
              type="number"
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
            />
            <span>분</span>
          </div>
        </div>
        <label className="form-field">
          <span>사유</span>
          <input
            maxLength={200}
            placeholder="예: 기관 복무기록부 잔여 반영"
            required
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <Button
          disabled={!valid}
          size="compact"
          type="submit"
          variant="outline"
        >
          보정 저장
        </Button>
      </form>
    </details>
  );
}

function days(value: DayInterval) {
  return value.min === value.max
    ? `${value.min}일`
    : `${value.min}~${value.max}일`;
}

/**
 * 병역법 시행령 제59조제2항·제5항 as plain statements. Estimates only: the
 * discharge date and the leave balance are never changed here.
 */
function SickLeaveEffectsCard({
  data,
  profile,
  today,
}: {
  data: UserData;
  profile: ServiceProfile;
  today: DateOnly;
}) {
  const { servicePeriod, bonusLeave } = evaluateSickLeaveEffects({
    profile,
    events: data.events,
    today,
  });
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

  return (
    <section className="ledger-card" aria-labelledby="sick-effects-title">
      <h2 id="sick-effects-title">
        <Stethoscope aria-hidden="true" size={18} />
        병가와 추가 연가·복무기간
      </h2>
      <p>{bonusText}</p>
      {serviceText ? <p>{serviceText}</p> : null}
      <p className="field-hint">
        추가 연가는 결근·복무이탈 같은 복무의무 위반이 없어야 하고 복무기관장이
        허가해야 받을 수 있어서, 위 연가 잔여에는 더하지 않아요. 복무기간 계산은
        병무청이 확정해요. 근거: 병역법 시행령 제59조제2항·제5항.
      </p>
    </section>
  );
}
