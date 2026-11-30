import type {
  DroppedRecord,
  LoadNotice,
  SalvageCollection,
  UserData,
} from "@super-gongik/domain";

const COLLECTION_NAMES: Record<SalvageCollection, string> = {
  events: "복무 기록",
  leaveAdjustments: "연가 보정·확인",
  leaveSnapshots: "기관 잔액 기록",
  imports: "가져오기 기록",
  attendanceMonths: "근무일 확인",
  compensationSnapshots: "보수 계산 기록",
};

/** One line describing a record that could not be read (SG-DATA-02). */
export function droppedLabel(drop: DroppedRecord): string {
  return `${COLLECTION_NAMES[drop.collection]} ${drop.index + 1}번째 항목: ${drop.reason}`;
}

/** "복무 기록 2건, 연가 보정·확인 1건" */
export function droppedSummary(dropped: DroppedRecord[]): string {
  const counts = new Map<SalvageCollection, number>();
  for (const drop of dropped) {
    counts.set(drop.collection, (counts.get(drop.collection) ?? 0) + 1);
  }
  return [...counts]
    .map(([collection, count]) => `${COLLECTION_NAMES[collection]} ${count}건`)
    .join(", ");
}

/**
 * Why the app opened without a profile even though this is not a first
 * launch. OPERATION LIBERATION 02-B (SG-DATA-02): a user whose records could
 * not be read must never land in ordinary onboarding as if nothing existed.
 */
export type RecoveryReason = "UNREADABLE" | "NEWER_VERSION" | "UNAVAILABLE";

export function recoveryReason(snapshot: {
  data: UserData;
  notice: LoadNotice | null;
  readOnly: boolean;
}): RecoveryReason | null {
  if (snapshot.data.profile) return null;
  if (snapshot.notice?.kind === "CORRUPT") return "UNREADABLE";
  if (snapshot.notice?.kind === "NEWER_VERSION") return "NEWER_VERSION";
  // Read-only with no notice: storage itself could not be opened.
  if (snapshot.readOnly) return "UNAVAILABLE";
  return null;
}
