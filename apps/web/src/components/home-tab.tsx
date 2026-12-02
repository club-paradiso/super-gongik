"use client";

import {
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronRight,
  ClipboardList,
  FileDown,
  FileUp,
  Flag,
  PartyPopper,
  Sparkles,
  WalletCards,
} from "lucide-react";
import { memo, type CSSProperties } from "react";

import { EmptyState } from "@/components/ui/empty-state";
import { WorldEyebrow } from "@/components/ui/world-eyebrow";
import type { HomeSetupStep } from "@super-gongik/app-model/home-setup";

import {
  compareDateOnly,
  listServiceMilestones,
  type ServiceMilestone,
  type ServiceProfile,
} from "@super-gongik/domain";

import { useLiveServiceProgress, useSeoulToday } from "@/hooks/use-seoul-today";
import {
  formatLiveCompletionPercentage,
  formatLiveCountdown,
} from "@super-gongik/app-model/live-service-progress";
import {
  EVENT_CATEGORY,
  describeTiming,
  eventLabel,
} from "@super-gongik/app-model/event-display";
import {
  formatShortDate,
  formatWon,
  relativeDays,
  type HomeAgendaItem,
  type HomeHero,
  type HomeModel,
} from "@super-gongik/app-model/home-model";

export function serviceStateLabel(
  state: "NOT_STARTED" | "IN_SERVICE" | "COMPLETED",
) {
  if (state === "NOT_STARTED") return "소집 전";
  if (state === "COMPLETED") return "복무 완료";
  return "복무 중";
}

export type HomeActions = {
  onOpenCalendar: () => void;
  onOpenLedger: () => void;
  onOpenMoney: () => void;
  onRecordLeave: () => void;
  onOpenRecords: () => void;
  onImportRecords: () => void;
  /** 복무 설정, with the 보수 계산 기준 group open. */
  onOpenSettings: () => void;
};

export function HomeTab({
  profile,
  model,
  actions,
  setup = [],
}: {
  profile: ServiceProfile;
  model: HomeModel;
  actions: HomeActions;
  setup?: HomeSetupStep[];
}) {
  const showSetup =
    !model.completed &&
    model.hero.phase === "IN_SERVICE" &&
    setup.some((step) => !step.done);
  return (
    <div className={model.completed ? "home home--completed" : "home"}>
      <ServiceHero
        actions={actions}
        hero={model.hero}
        profile={profile}
        payBand={model.pay.kind !== "NONE" ? model.pay.band : null}
        showActions={!model.completed}
      />
      {showSetup ? <SetupChecklist actions={actions} steps={setup} /> : null}
      <HomeStats actions={actions} model={model} setupShown={showSetup} />
      <HomeWorkdays model={model} />
      <HomeAgenda actions={actions} model={model} />
      <QuickActions actions={actions} completed={model.completed} />
    </div>
  );
}

/* Primary ─────────────────────────────────────────────────────────────── */

function ServiceHero({
  actions,
  hero,
  profile,
  payBand,
  showActions,
}: {
  actions: HomeActions;
  hero: HomeHero;
  profile: ServiceProfile;
  payBand: string | null;
  showActions: boolean;
}) {
  return (
    <section
      aria-labelledby="hero-headline"
      className="hero"
      data-phase={hero.phase}
    >
      <div className="hero__top">
        <p className="hero__eyebrow">
          {hero.eyebrow}
          <WorldEyebrow>
            {hero.phase === "DISCHARGE_DAY" || hero.phase === "COMPLETED"
              ? "FINAL QUEST"
              : "COUNTDOWN PROTOCOL"}
          </WorldEyebrow>
          {/* The eyebrow and headline already carry the state on every width
              ("소집까지" before call-up, "소집해제까지" in service, "복무 완료"
              after), so only the time-sensitive states earn a marker here. */}
          {hero.phase === "FINAL_STRETCH" || hero.phase === "DISCHARGE_DAY" ? (
            <span className="hero__state">
              {hero.phase === "DISCHARGE_DAY" ? (
                <Flag aria-hidden="true" size={13} />
              ) : (
                <span aria-hidden="true" className="hero__state-dot" />
              )}
              {hero.stateLabel}
            </span>
          ) : null}
        </p>
        {payBand ? (
          <p className="hero__pay">
            <WalletCards aria-hidden="true" size={15} />
            {payBand}
          </p>
        ) : null}
      </div>
      {hero.live && profile.liveProgressEnabled ? (
        <LiveReadout hero={hero} profile={profile} />
      ) : (
        <ServiceReadout hero={hero} />
      )}
      {hero.reachedToday ? (
        <p className="hero__celebrate" role="status">
          {hero.phase === "DISCHARGE_DAY" ? (
            <PartyPopper aria-hidden="true" size={16} />
          ) : (
            <Sparkles aria-hidden="true" size={16} />
          )}
          {hero.reachedToday}
        </p>
      ) : null}
      {hero.next ? (
        <div className="hero__next">
          <span className="hero__next-label">
            {hero.phase === "PRE_SERVICE" ? "이후" : "다음"}
          </span>
          <span className="hero__next-body">
            <strong>{hero.next.label}</strong>
            {hero.next.detail ? <small>{hero.next.detail}</small> : null}
          </span>
          <span className="hero__next-when">
            <b>{relativeDays(hero.next.daysUntil)}</b>
            <small>{formatShortDate(hero.next.date)}</small>
          </span>
        </div>
      ) : null}
      {hero.phase === "IN_SERVICE" || hero.phase === "FINAL_STRETCH" ? (
        <JourneyTrail hero={hero} profile={profile} />
      ) : null}
      {showActions ? <HeroActions actions={actions} /> : null}
    </section>
  );
}

/*
 * Warrior only (theme-warrior.css shows them; the standard theme keeps its
 * calm hero and the quick-action row below). The trail repeats the next
 * milestone already announced above, and the tray repeats quick actions, so
 * hiding them loses nothing.
 */
function trailLabel(milestone: ServiceMilestone) {
  switch (milestone.kind) {
    case "CALL_UP":
      return "소집";
    case "DISCHARGE":
      return "소집해제";
    case "PERCENT":
      return `${milestone.value}%`;
    default:
      return milestone.label;
  }
}

function JourneyTrail({
  hero,
  profile,
}: {
  hero: HomeHero;
  profile: ServiceProfile;
}) {
  const today = useSeoulToday();
  const all = listServiceMilestones(profile);
  const steps = all.filter(
    (item) => item.kind === "PERCENT" || item.kind === "DAYS_REMAINING",
  );
  const passed = steps.filter((item) => compareDateOnly(item.date, today) <= 0);
  const upcoming = steps.filter(
    (item) => compareDateOnly(item.date, today) > 0,
  );
  const first = all.find((item) => item.kind === "CALL_UP");
  const last = all.find((item) => item.kind === "DISCHARGE");
  if (!first || !last) return null;
  type Node = { key: string; label: string; state: "done" | "now" | "todo" };
  const nodes: Node[] = [
    { key: "start", label: trailLabel(first), state: "done" },
    ...passed.slice(-2).map((item) => ({
      key: `${item.kind}-${item.value}`,
      label: trailLabel(item),
      state: "done" as const,
    })),
    { key: "now", label: `D-${hero.remainingDays}`, state: "now" },
    ...upcoming.slice(0, 1).map((item) => ({
      key: `${item.kind}-${item.value}`,
      label: trailLabel(item),
      state: "todo" as const,
    })),
    { key: "end", label: trailLabel(last), state: "todo" },
  ];
  return (
    <div className="journey-trail">
      <p className="journey-trail__head">
        <span>
          <span aria-hidden="true" className="journey-trail__en">
            JOURNEY TRAIL
          </span>
          복무 이정표
        </span>
        {hero.next ? (
          <strong>
            다음 {hero.next.label} · {relativeDays(hero.next.daysUntil)}
          </strong>
        ) : null}
      </p>
      <ol className="journey-trail__steps">
        {nodes.map((node) => (
          <li
            aria-current={node.state === "now" ? "step" : undefined}
            className="journey-trail__step"
            data-state={node.state}
            key={node.key}
          >
            <span aria-hidden="true" className="journey-trail__dot" />
            <span className="journey-trail__label">
              {node.state === "now" ? (
                <span className="visually-hidden">현재 </span>
              ) : null}
              {node.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function HeroActions({ actions }: { actions: HomeActions }) {
  return (
    <nav aria-label="바로 가기" className="hero-actions">
      <button
        className="hero-actions__primary"
        onClick={actions.onRecordLeave}
        type="button"
      >
        <CalendarPlus aria-hidden="true" size={18} />
        <span>
          휴가 기록
          <small aria-hidden="true">LEAVE DISPATCH</small>
        </span>
      </button>
      <button onClick={actions.onOpenMoney} type="button">
        <WalletCards aria-hidden="true" size={18} />
        <span>
          급여 명세
          <small aria-hidden="true">SUPPLY LEDGER</small>
        </span>
      </button>
      <button
        aria-label="캘린더"
        className="hero-actions__icon"
        onClick={actions.onOpenCalendar}
        type="button"
      >
        <CalendarDays aria-hidden="true" size={20} />
      </button>
    </nav>
  );
}

/** One clock owns the readout and bar. The shell, cards and rules never tick. */
const LiveReadout = memo(function LiveReadout({
  hero,
  profile,
}: {
  hero: HomeHero;
  profile: ServiceProfile;
}) {
  const progress = useLiveServiceProgress(profile, true);
  return <ServiceReadout hero={hero} live={progress} />;
});

function ServiceReadout({
  hero,
  live,
}: {
  hero: HomeHero;
  live?: ReturnType<typeof useLiveServiceProgress>;
}) {
  const percent = live ? live.completionPercentage : hero.percent;
  const percentLabel = live
    ? formatLiveCompletionPercentage(live)
    : hero.percentLabel;
  const countdown = live ? formatLiveCountdown(live) : null;
  const progressText = live
    ? `복무 ${percentLabel} 완료, 남은 시간 ${countdown}`
    : `복무 ${hero.percentLabel} 완료, ${hero.elapsedDays}일 지남, ${hero.remainingDays}일 남음`;
  return (
    <div
      className="hero__readout"
      data-live={live ? "true" : "false"}
      aria-live="off"
    >
      <h2 className="hero__headline" id="hero-headline">
        {live ? (
          <>
            <span aria-hidden="true" className="hero__days">
              {live.countdown.days.toLocaleString("ko-KR")}
              <small>일</small>
            </span>
            <span className="hero__countdown" aria-hidden="true">
              {countdown?.split(" ")[1]}
            </span>
            <span className="visually-hidden">소집해제까지 {countdown}</span>
          </>
        ) : (
          <>
            <span aria-hidden="true" className="hero__days">
              {hero.headline}
            </span>
            <span className="visually-hidden">{hero.headlineSpoken}</span>
          </>
        )}
      </h2>
      <p className="hero__date">{hero.dateLine}</p>
      {hero.phase !== "PRE_SERVICE" ? (
        <div className="hero__progress">
          <div className="hero__meta" aria-hidden="true">
            <span>복무 진행률</span>
            <strong
              className={
                live ? "hero__percent hero__percent--live" : "hero__percent"
              }
            >
              {percentLabel}
            </strong>
          </div>
          <div
            aria-label="복무 진행률"
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={percent}
            aria-valuetext={progressText}
            className="hero-bar"
            role="progressbar"
          >
            <span
              className="hero-bar__fill"
              style={{ "--progress": percent / 100 } as CSSProperties}
            />
          </div>
          <div className="hero__endpoints" aria-hidden="true">
            <span>{hero.elapsedDays.toLocaleString("ko-KR")}일 지남</span>
            <span>
              {hero.phase === "COMPLETED" || hero.phase === "DISCHARGE_DAY"
                ? `총 ${hero.totalServiceDays.toLocaleString("ko-KR")}일 복무`
                : `${hero.remainingDays.toLocaleString("ko-KR")}일 남음`}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* Setup checklist ───────────────────────────────────────────────────────
 * One card instead of several "확인 필요" tiles: each missing answer, once,
 * with the screen that takes it. Hidden when everything is answered. */

function SetupChecklist({
  steps,
  actions,
}: {
  steps: HomeSetupStep[];
  actions: HomeActions;
}) {
  const done = steps.filter((step) => step.done).length;
  const open = {
    SETTINGS: actions.onOpenSettings,
    LEDGER: actions.onOpenLedger,
    MONEY: actions.onOpenMoney,
  } as const;
  return (
    <section aria-labelledby="home-setup-title" className="home-setup">
      <header className="home-setup__head">
        <h2 id="home-setup-title">
          이것만 채우면 연가·급여가 보여요
          <WorldEyebrow>QUEST</WorldEyebrow>
        </h2>
        <span className="home-setup__count">
          {done}/{steps.length}
        </span>
      </header>
      <ol className="home-setup__list">
        {steps.map((step) => (
          <li key={step.key}>
            <button
              className={
                step.done ? "home-setup__item is-done" : "home-setup__item"
              }
              disabled={step.done}
              onClick={open[step.target]}
              type="button"
            >
              <span aria-hidden="true" className="home-setup__mark">
                {step.done ? <Check size={14} strokeWidth={3} /> : null}
              </span>
              <span className="home-setup__text">
                <strong>
                  {step.label}
                  {step.done ? (
                    <span className="visually-hidden"> (완료)</span>
                  ) : null}
                </strong>
                {step.done ? null : <small>{step.detail}</small>}
              </span>
              {step.done ? null : (
                <ChevronRight
                  aria-hidden="true"
                  className="home-setup__chevron"
                  size={18}
                />
              )}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* Secondary ───────────────────────────────────────────────────────────── */

function HomeStats({
  model,
  actions,
  setupShown = false,
}: {
  model: HomeModel;
  actions: HomeActions;
  /** The checklist above already says what is missing: no repeat here. */
  setupShown?: boolean;
}) {
  const { leave, pay } = model;
  if (model.completed) return null;

  return (
    <section className="stat-pair" aria-label="연가와 급여">
      <button
        className="stat-card"
        onClick={actions.onOpenLedger}
        type="button"
      >
        <span className="stat-card__label">
          <ClipboardList aria-hidden="true" size={16} />
          남은 연가
          <WorldEyebrow>REST</WorldEyebrow>
          <ChevronRight
            aria-hidden="true"
            className="stat-card__chevron"
            size={16}
          />
        </span>
        {leave.kind === "READY" ? (
          <>
            <strong className="stat-card__value">{leave.remaining}</strong>
            <span className="stat-card__caption">{leave.caption}</span>
            {leave.attendance ? (
              <span className="stat-card__caption">{leave.attendance}</span>
            ) : null}
          </>
        ) : (
          <>
            <strong className="stat-card__value stat-card__value--muted">
              {leave.kind === "BEFORE_SERVICE" ? "소집 후" : "확인 필요"}
            </strong>
            <span
              className={
                leave.kind === "NEEDS_CONFIRMATION" && !setupShown
                  ? "stat-card__caption stat-card__caption--attention"
                  : "stat-card__caption"
              }
            >
              {leave.kind === "NEEDS_CONFIRMATION" && setupShown
                ? "위 목록을 채우면 보여요"
                : leave.caption}
            </span>
          </>
        )}
      </button>

      <button className="stat-card" onClick={actions.onOpenMoney} type="button">
        <span className="stat-card__label">
          <WalletCards aria-hidden="true" size={16} />
          이번 달 급여
          <WorldEyebrow>SUPPLY</WorldEyebrow>
          <ChevronRight
            aria-hidden="true"
            className="stat-card__chevron"
            size={16}
          />
        </span>
        {pay.kind === "TOTAL" || pay.kind === "BASE_ONLY" ? (
          <strong className="stat-card__value">{formatWon(pay.amount)}</strong>
        ) : (
          <strong className="stat-card__value stat-card__value--muted">
            {pay.kind === "PENDING"
              ? "확인 필요"
              : model.hero.phase === "PRE_SERVICE"
                ? "소집 후"
                : "—"}
          </strong>
        )}
        <span
          className={
            pay.kind === "PENDING" && !setupShown
              ? "stat-card__caption stat-card__caption--attention"
              : "stat-card__caption"
          }
        >
          {pay.kind === "PENDING" && setupShown
            ? "위 목록을 채우면 보여요"
            : pay.caption}
        </span>
      </button>
    </section>
  );
}

function HomeWorkdays({ model }: { model: HomeModel }) {
  const { workdays } = model;
  if (workdays.kind === "HIDDEN") return null;
  return (
    <section className="workday-stats" aria-label="실질 복무일수">
      <h2 className="workday-stats__title">실질 복무일수</h2>
      {workdays.kind === "READY" ? (
        <>
          <div className="stat-pair workday-stats__grid">
            {workdays.items.map((item) => (
              <div className="stat-card" key={item.metric}>
                <span className="stat-card__label">{item.label}</span>
                <strong
                  className={
                    item.value === "—"
                      ? "stat-card__value stat-card__value--muted"
                      : "stat-card__value"
                  }
                >
                  {item.value}
                </strong>
                <span className="stat-card__caption">{item.caption}</span>
              </div>
            ))}
          </div>
          {workdays.note ? (
            <small className="field-hint">{workdays.note}</small>
          ) : null}
        </>
      ) : (
        <small className="field-hint">{workdays.caption}</small>
      )}
    </section>
  );
}

/* Tertiary ────────────────────────────────────────────────────────────── */

function AgendaRow({ item }: { item: HomeAgendaItem }) {
  const category = EVENT_CATEGORY[item.event.eventType];
  return (
    <li className="agenda-row">
      <span className="agenda-row__when">
        <b>{item.isToday ? "오늘" : relativeDays(item.daysUntil)}</b>
        <small>{formatShortDate(item.event.startDate)}</small>
      </span>
      <span className={`agenda-row__bar agenda-row__bar--${category}`} />
      <span className="agenda-row__body">
        <strong>{eventLabel(item.event)}</strong>
        <small>{describeTiming(item.event)}</small>
      </span>
    </li>
  );
}

function HomeAgenda({
  model,
  actions,
}: {
  model: HomeModel;
  actions: HomeActions;
}) {
  if (model.completed) {
    return (
      <section className="home-card" aria-labelledby="records-title">
        <header className="home-card__head">
          <h2 id="records-title">복무 기록 보관</h2>
        </header>
        <p className="home-card__text">
          복무 중 남긴 기록은 이 기기에 그대로 있어요. 필요할 때를 위해 파일로
          내보내 두세요.
        </p>
        <button
          className="home-card__link"
          onClick={actions.onOpenRecords}
          type="button"
        >
          <FileDown aria-hidden="true" size={18} />
          기록 내보내기
          <ChevronRight aria-hidden="true" size={18} />
        </button>
      </section>
    );
  }

  const items = [...model.today, ...model.upcoming];
  return (
    <section className="home-card" aria-labelledby="agenda-title">
      <header className="home-card__head">
        <h2 id="agenda-title">
          다가오는 일정
          <WorldEyebrow>AGENDA</WorldEyebrow>
        </h2>
        <button
          className="text-button"
          onClick={actions.onOpenCalendar}
          type="button"
        >
          캘린더
          <ChevronRight aria-hidden="true" size={16} />
        </button>
      </header>
      {items.length ? (
        <ul className="agenda-list">
          {items.map((item) => (
            <AgendaRow item={item} key={item.event.id} />
          ))}
        </ul>
      ) : (
        <EmptyState
          title="예정된 일정이 없어요"
          description="휴가를 정했다면 미리 기록해 두세요."
          compact
        />
      )}
    </section>
  );
}

function QuickActions({
  actions,
  completed,
}: {
  actions: HomeActions;
  completed: boolean;
}) {
  if (completed) return null;
  return (
    <nav aria-label="빠른 실행" className="quick-actions">
      <h2 className="quick-actions__title">
        빠른 실행
        <WorldEyebrow>COMMAND</WorldEyebrow>
      </h2>
      <button onClick={actions.onRecordLeave} type="button">
        <span aria-hidden="true" className="quick-actions__icon">
          <CalendarPlus size={20} />
        </span>
        <span className="quick-actions__label">휴가·근태 기록</span>
      </button>
      <button onClick={actions.onOpenLedger} type="button">
        <span aria-hidden="true" className="quick-actions__icon">
          <ClipboardList size={20} />
        </span>
        <span className="quick-actions__label">연가 내역</span>
      </button>
      <button onClick={actions.onImportRecords} type="button">
        <span aria-hidden="true" className="quick-actions__icon">
          <FileUp size={20} />
        </span>
        <span className="quick-actions__label">기관 기록 가져오기</span>
      </button>
    </nav>
  );
}
