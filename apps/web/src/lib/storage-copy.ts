import type { BackupReminderState } from "./backup-reminder";
import type {
  DisplayMode,
  PersistenceState,
  StorageProblem,
} from "./storage-health";

/**
 * User-facing wording for device storage (SG-DATA-03). Polite 해요체, like
 * the rest of the app. Rules: never promise permanent retention (a granted
 * persist() is not one), say what the user can do, and name export/import as
 * the way to move or keep data.
 */

export const STORAGE_UNAVAILABLE_TITLE =
  "이 브라우저에서는 지금 기록을 저장할 수 없어요.";

export const STORAGE_PROBLEM_COPY: Record<StorageProblem, string> = {
  SECURITY:
    "브라우저 설정에서 사이트 데이터 저장이 막혀 있거나 개인정보 보호 모드라서 저장할 수 없어요. 설정을 바꾸거나 일반 창에서 열어 주세요.",
  QUOTA:
    "기기 저장 공간이 부족하거나 이 창에서는 저장이 허용되지 않아요. 공간을 확보하거나 일반 창에서 열어 주세요.",
  MISSING:
    "이 브라우저는 기기 저장소를 지원하지 않아요. 다른 브라우저로 열어 주세요.",
  OTHER: "기기 저장소를 쓸 수 없어요. 브라우저 설정을 확인해 주세요.",
};

export const NEAR_QUOTA_TITLE = "기기 저장 공간이 거의 찼어요.";
export const NEAR_QUOTA_BODY =
  "공간이 부족하면 새 기록을 저장하지 못할 수 있어요. 지금 백업 파일을 내려받아 두세요.";

export function backupReminderTitle(
  state: Extract<BackupReminderState, { due: true }>,
): string {
  return state.lastExportAt === null
    ? "아직 백업 파일을 내려받지 않았어요."
    : `백업 파일을 내려받은 지 ${state.days}일이 지났어요.`;
}

export const BACKUP_REMINDER_BODY =
  "기록은 이 브라우저에만 있어서 사이트 데이터가 지워지면 함께 사라져요. 백업 파일을 iCloud 파일이나 카카오톡 ‘나에게 보내기’ 같은 다른 곳에 보관해 두세요.";

export const PERSISTENCE_COPY: Record<PersistenceState, string> = {
  GRANTED:
    "브라우저가 이 사이트 데이터를 되도록 지우지 않겠다고 답했어요. 그래도 사이트 데이터를 지우거나 기기 설정에 따라 지워질 수 있어요.",
  NOT_GRANTED:
    "브라우저가 저장 공간이 부족할 때 이 사이트 데이터를 지울 수 있는 상태예요.",
  UNSUPPORTED: "이 브라우저는 데이터 보관 상태를 알려 주지 않아요.",
  UNKNOWN: "데이터 보관 상태를 확인하지 못했어요.",
};

export function lastBackupLine(lastExportAt: string | null, now: Date): string {
  const time = lastExportAt === null ? NaN : Date.parse(lastExportAt);
  if (Number.isNaN(time)) {
    return "이 기기에서 아직 백업 파일을 내려받지 않았어요.";
  }
  const days = Math.max(
    0,
    Math.floor((now.getTime() - time) / (24 * 60 * 60 * 1000)),
  );
  const date = new Date(time).toLocaleDateString("ko-KR", {
    timeZone: "Asia/Seoul",
  });
  return `마지막으로 백업 파일을 내려받은 날: ${date} (${
    days === 0 ? "오늘" : `${days}일 전`
  })`;
}

/** Short storage-limitations disclosure, tailored to how the app is open. */
export function storageLimitations(mode: DisplayMode): string[] {
  const continuity =
    mode === "STANDALONE"
      ? "홈 화면에 추가한 앱과 브라우저 탭은 저장소가 따로일 수 있어요. 다른 쪽에서 쓰던 기록은 거기서 백업 파일을 내려받아 여기서 복원해 주세요."
      : mode === "BROWSER"
        ? "홈 화면에 추가해서 쓰면 이 탭의 기록이 보이지 않을 수 있어요. 그럴 땐 여기서 백업 파일을 내려받아 홈 화면 앱에서 복원해 주세요."
        : "홈 화면 앱과 브라우저 탭은 저장소가 따로일 수 있어요. 기록을 옮길 때는 백업 파일을 내려받아 복원해 주세요.";
  return [
    "기록은 이 브라우저의 사이트 저장소에만 있어요. 브라우저나 기기 설정에서 사이트 데이터를 지우면 함께 지워져요.",
    "브라우저는 저장 공간이 부족할 때 사이트 데이터를 지울 수 있고, Safari는 한동안 열지 않은 사이트의 데이터를 지울 수 있어요.",
    continuity,
    "기기나 브라우저를 바꿀 때도 백업 파일로 옮겨요.",
  ];
}

/** Onboarding hint in a Home Screen app, where the tab's data may not be. */
export const STANDALONE_ONBOARDING_HINT =
  "브라우저에서 쓰던 기록이 보이지 않나요? 홈 화면 앱은 브라우저와 저장소가 따로일 수 있어요. 브라우저에서 백업 파일을 내려받아 여기서 복원해 주세요.";
