import type { ServiceProfile } from "@super-gongik/domain";

/**
 * 홈 설정 체크리스트. Until these are answered, the home stat cards can only
 * say "확인 필요"; this names each missing answer once, in plain words, with
 * the screen that takes it. Every item maps to a real gate of the engine:
 *
 * - PRIOR_SERVICE: base pay band needs 이전 복무 경력 (시행령 제62조②);
 * - COMMUTE: 교통비 needs a daily fare the user enters;
 * - LEAVE_GRANT: the leave balance waits for the institution's granted days;
 * - ATTENDANCE: 중식비·교통비 day counts need this month's 근무일 확인.
 *
 * Nothing here computes a figure; it only lists what is still missing.
 * Shared by the web home and the native client (through sg-core.js), so both
 * show the same four items with the same completion rules.
 */
export type HomeSetupKey =
  "PRIOR_SERVICE" | "COMMUTE" | "LEAVE_GRANT" | "ATTENDANCE";

export type HomeSetupTarget = "SETTINGS" | "LEDGER" | "MONEY";

export type HomeSetupStep = {
  key: HomeSetupKey;
  label: string;
  detail: string;
  done: boolean;
  target: HomeSetupTarget;
};

export function homeSetupSteps(input: {
  profile: Pick<ServiceProfile, "priorServiceCredit" | "defaultCommuteCost">;
  leaveNeedsConfirmation: boolean;
  attendanceSavedThisMonth: boolean;
}): HomeSetupStep[] {
  return [
    {
      key: "PRIOR_SERVICE",
      label: "이전 복무 경력",
      detail: "현역 등 이전 복무가 있는지 알려 주면 보수 등급이 정해져요.",
      done: input.profile.priorServiceCredit != null,
      target: "SETTINGS",
    },
    {
      key: "COMMUTE",
      label: "1일 교통비",
      detail: "출퇴근 왕복 요금을 넣으면 교통비를 계산해요.",
      done: input.profile.defaultCommuteCost != null,
      target: "SETTINGS",
    },
    {
      key: "LEAVE_GRANT",
      label: "연가 부여 일수",
      detail: "기관에서 받은 일수를 확인하면 남은 연가가 보여요.",
      done: !input.leaveNeedsConfirmation,
      target: "LEDGER",
    },
    {
      key: "ATTENDANCE",
      label: "이번 달 근무일",
      detail: "쉬는 날을 확인하고 저장하면 식비·교통비 일수를 세요.",
      done: input.attendanceSavedThisMonth,
      target: "MONEY",
    },
  ];
}
