"use client";

import Link from "next/link";
import {
  ChevronDown,
  Cloud,
  FileUp,
  LockKeyhole,
  type LucideIcon,
} from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";

import {
  STANDARD_SERVICE_MONTHS,
  assessExpectedDischargeDate,
  calculateExpectedDischargeDate,
  createProfile,
  isDateOnly,
  type DateOnly,
  type UserData,
  type UserDataStore,
} from "@super-gongik/domain";

import { BackupPanel } from "@/components/backup-panel";
import { CloudSyncPanel } from "@/components/cloud-sync-panel";
import { readCloudActivation, showCloudUi } from "@/lib/sync/cloud-config";
import { BrandMark } from "@/components/ui/brand-mark";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { useCloud } from "@/hooks/use-cloud";
import { useStorageHealth } from "@/hooks/use-storage-health";
import { STANDALONE_ONBOARDING_HINT } from "@/lib/storage-copy";

type RestorePath = "file" | "cloud" | null;
type WorkPatternChoice =
  "" | "WEEKDAY_DAYTIME" | "NIGHT_SHIFT_ROTATION" | "RESIDENTIAL" | "OTHER";

const WEEKDAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"] as const;

const WORK_PATTERNS: ReadonlyArray<readonly [WorkPatternChoice, string]> = [
  ["WEEKDAY_DAYTIME", "주간 출퇴근"],
  ["NIGHT_SHIFT_ROTATION", "주·야간 교대"],
  ["RESIDENTIAL", "합숙 근무"],
  ["OTHER", "그 밖의 형태"],
];

export function Onboarding({
  data,
  store,
}: {
  data: UserData;
  store: UserDataStore;
}) {
  const [callUpDate, setCallUpDate] = useState("");
  const [expectedDischargeDate, setExpectedDischargeDate] = useState("");
  const [serviceCategory, setServiceCategory] = useState("");
  // Shown and confirmed on this screen: most 사회복무요원 commute on
  // weekdays, so it is the visible starting choice (never stored unseen).
  const [workPattern, setWorkPattern] =
    useState<WorkPatternChoice>("WEEKDAY_DAYTIME");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  // No default: an unanswered question keeps pay gated, as before.
  const [prior, setPrior] = useState<"" | "NONE" | "HAS_PRIOR_SERVICE">("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [restorePath, setRestorePath] = useState<RestorePath>(null);
  const { state: cloud } = useCloud();
  // Display mode only tailors guidance: a Home Screen app may not see the
  // browser tab's data (and vice versa), so point at backup -> restore.
  const { health } = useStorageHealth({
    hasData: false,
    revision: data.documentRevision,
    lastError: null,
  });
  // A paused cloud is not offered: the restore path is the backup file.
  const cloudAvailable =
    cloud.phase !== "UNCONFIGURED" &&
    showCloudUi(
      readCloudActivation(),
      cloud.phase === "CODE_SENT" || cloud.phase === "SIGNED_IN",
    );
  // Keep the account panel open while a sign-in is in progress so the code
  // form or the signed-in choices never disappear behind a closed toggle.
  const cloudInProgress =
    cloud.phase === "CODE_SENT" || cloud.phase === "SIGNED_IN";
  const openPath: RestorePath = cloudInProgress ? "cloud" : restorePath;
  const ready =
    isDateOnly(callUpDate) &&
    isDateOnly(expectedDischargeDate) &&
    (workPattern !== "WEEKDAY_DAYTIME" || weekdays.length > 0);
  // Month-end call-ups whose end month lacks the day (SG-CALC-01): the
  // suggestion stays, but the user is asked to confirm it while it is still
  // the untouched suggestion.
  const dischargeAssessment = isDateOnly(callUpDate)
    ? assessExpectedDischargeDate(callUpDate as DateOnly)
    : null;
  const monthEndNote =
    dischargeAssessment?.certainty === "MONTH_END_UNVERIFIED" &&
    expectedDischargeDate === dischargeAssessment.suggested
      ? dischargeAssessment.note
      : null;

  function updateCallUpDate(value: string) {
    setCallUpDate(value);
    setExpectedDischargeDate(
      isDateOnly(value)
        ? calculateExpectedDischargeDate(value as DateOnly)
        : "",
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    const result = await store.run((current, context) =>
      createProfile(
        current,
        {
          callUpDate,
          expectedDischargeDate,
          serviceCategory: serviceCategory || null,
          workplaceType: null,
          institutionName: null,
          defaultCommuteCost: null,
          defaultMealAllowanceOverride: null,
          timezone: "Asia/Seoul",
          workPattern: workPattern || null,
          workWeekdays:
            workPattern === "WEEKDAY_DAYTIME" && weekdays.length
              ? [...weekdays].sort((a, b) => a - b)
              : null,
          priorServiceCredit: prior || null,
        },
        context,
      ),
    );
    setSubmitting(false);
    if (!result.ok) {
      setError(
        result.errors[0]?.message ??
          "소집일과 소집해제 예정일을 다시 확인해 주세요.",
      );
    }
  }

  return (
    <main className="onboarding">
      <div className="onboarding__inner">
        <section
          className="onboarding__hero"
          aria-labelledby="onboarding-title"
        >
          <div className="onboarding__brand">
            <BrandMark size={64} />
            <span className="onboarding__lockup">
              <span className="brand-wordmark">SUPER-GONGIK</span>
              <span className="onboarding__caption">슈퍼공익</span>
            </span>
          </div>
          <div className="onboarding__intro">
            <h1 id="onboarding-title">
              복무 현황,
              <br />
              한눈에 챙겨요
            </h1>
            <p>소집일만 입력하면 D-Day와 진행률을 바로 보여드려요.</p>
          </div>
        </section>

        <div className="onboarding__main">
          <form className="onboarding__form" onSubmit={handleSubmit}>
            <fieldset className="setup-card">
              <legend className="setup-card__title">복무 정보</legend>

              <div className="setup-section">
                <label className="setup-row">
                  <span className="setup-row__label">소집일</span>
                  <DateInput
                    onValueChange={updateCallUpDate}
                    placeholder="날짜를 선택하세요"
                    required
                    value={callUpDate}
                  />
                </label>
                <label className="setup-row">
                  <span className="setup-row__label">소집해제 예정일</span>
                  <DateInput
                    onValueChange={setExpectedDischargeDate}
                    placeholder="소집일을 먼저 선택하세요"
                    required
                    value={expectedDischargeDate}
                  />
                  <small className="setup-row__hint">
                    {STANDARD_SERVICE_MONTHS}개월 기준으로 자동 계산해요. 연장된
                    경우 직접 고칠 수 있어요.
                  </small>
                </label>
                {monthEndNote ? (
                  <ul
                    className="issue-list issue-list--warning"
                    data-testid="discharge-month-end-note"
                  >
                    <li>{monthEndNote}</li>
                  </ul>
                ) : null}
              </div>

              <div className="setup-section">
                <fieldset className="form-field choice-field choice-field--tiles">
                  <legend>근무 형태</legend>
                  {WORK_PATTERNS.map(([value, label]) => (
                    <label key={value}>
                      <input
                        checked={workPattern === value}
                        name="onboarding-work-pattern"
                        onChange={() => setWorkPattern(value)}
                        type="radio"
                      />
                      {label}
                    </label>
                  ))}
                </fieldset>
                {workPattern === "WEEKDAY_DAYTIME" ? (
                  <fieldset className="form-field choice-field weekday-field">
                    <legend>근무 요일</legend>
                    <div className="weekday-row">
                      {WEEKDAY_LABELS.map((label, day) => (
                        <label className="weekday-chip" key={label}>
                          <input
                            checked={weekdays.includes(day)}
                            onChange={() =>
                              setWeekdays((current) =>
                                current.includes(day)
                                  ? current.filter((value) => value !== day)
                                  : [...current, day],
                              )
                            }
                            type="checkbox"
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    <small className="setup-row__hint">
                      휴가를 기록하면 이 요일로 차감 일수를 세요. 나중에 내
                      정보에서 바꿀 수 있어요.
                    </small>
                  </fieldset>
                ) : null}
                <fieldset className="form-field choice-field choice-field--tiles choice-field--inline">
                  <legend>
                    현역 등 이전 복무 경력이 보수에 인정되나요?{" "}
                    <span className="optional">선택</span>
                  </legend>
                  {(
                    [
                      ["NONE", "없어요"],
                      ["HAS_PRIOR_SERVICE", "있어요"],
                      ["", "모르겠어요"],
                    ] as const
                  ).map(([value, label]) => (
                    <label key={value || "unknown"}>
                      <input
                        checked={prior === value}
                        name="onboarding-prior-service"
                        onChange={() => setPrior(value)}
                        type="radio"
                      />
                      {label}
                    </label>
                  ))}
                  <small className="setup-row__hint">
                    답하면 이번 달 보수를 바로 계산해요. 모르면 비워 두세요.
                  </small>
                </fieldset>
              </div>

              <div className="setup-section setup-section--secondary">
                <label className="setup-row">
                  <span className="setup-row__label" aria-hidden="true">
                    복무 분야 <span className="optional">선택</span>
                  </span>
                  <span className="select">
                    <select
                      aria-describedby="onboarding-category-optional"
                      aria-label="복무 분야"
                      value={serviceCategory}
                      onChange={(event) =>
                        setServiceCategory(event.target.value)
                      }
                    >
                      <option value="">나중에 정할게요</option>
                      <option value="사회복지">사회복지</option>
                      <option value="보건의료">보건의료</option>
                      <option value="교육">교육</option>
                      <option value="행정">행정</option>
                      <option value="기타">기타</option>
                    </select>
                  </span>
                  <span
                    className="visually-hidden"
                    id="onboarding-category-optional"
                  >
                    선택 사항
                  </span>
                </label>
              </div>
            </fieldset>

            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}

            <div className="onboarding__submit">
              <Button
                aria-busy={submitting || undefined}
                disabled={!ready || submitting}
                size="large"
                type="submit"
              >
                {submitting ? "저장하는 중…" : "복무 현황 보기"}
              </Button>
              <p className="onboarding__privacy">
                <LockKeyhole aria-hidden="true" size={15} />
                회원가입 없이 이 기기에만 저장돼요.{" "}
                <Link className="privacy-link" href="/privacy" prefetch={false}>
                  개인정보 처리 안내
                </Link>
              </p>
            </div>
          </form>

          <section
            className="restore-card"
            aria-labelledby="onboarding-restore-title"
          >
            <h2 id="onboarding-restore-title">이미 쓰던 기록이 있나요?</h2>
            {health.displayMode === "STANDALONE" ? (
              <p className="field-hint">{STANDALONE_ONBOARDING_HINT}</p>
            ) : null}
            <div className="restore-card__list">
              <RestoreOption
                description="보관해 둔 백업 파일로 이어서 써요."
                icon={FileUp}
                label="백업 파일로 복원"
                onToggle={() =>
                  setRestorePath((current) =>
                    current === "file" ? null : "file",
                  )
                }
                open={openPath === "file"}
              >
                <BackupPanel compact data={data} ledger={null} store={store} />
              </RestoreOption>
              {cloudAvailable ? (
                <RestoreOption
                  description="다른 기기에서 동기화한 기록을 가져와요."
                  icon={Cloud}
                  label="계정으로 로그인"
                  onToggle={() =>
                    setRestorePath((current) =>
                      current === "cloud" ? null : "cloud",
                    )
                  }
                  open={openPath === "cloud"}
                >
                  <CloudSyncPanel onboarding />
                </RestoreOption>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}

function RestoreOption({
  label,
  description,
  icon: Icon,
  open,
  onToggle,
  children,
}: {
  label: string;
  description: string;
  icon: LucideIcon;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <div className={open ? "restore-option is-open" : "restore-option"}>
      <button
        aria-controls={open ? panelId : undefined}
        aria-expanded={open}
        className="restore-option__toggle"
        onClick={onToggle}
        type="button"
      >
        <span className="restore-option__icon">
          <Icon aria-hidden="true" size={18} />
        </span>
        <span className="restore-option__text">
          <strong>{label}</strong>
          <small>{description}</small>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="restore-option__chevron"
          size={18}
        />
      </button>
      {open ? (
        <div className="restore-option__panel" id={panelId}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
