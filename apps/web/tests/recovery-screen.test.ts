import { describe, expect, it } from "vitest";

import {
  STORAGE_KEYS,
  createMemoryStorage,
  createUserDataRepository,
  createUserDataStore,
  type StoreSnapshot,
} from "@super-gongik/domain";

import {
  droppedLabel,
  droppedSummary,
  recoveryReason,
} from "@/lib/recovery-copy";

/**
 * OPERATION LIBERATION 02-B (SG-DATA-02): data that could not be read must
 * never look like a first launch.
 */
let tick = 0;
const context = {
  now: () => new Date(Date.UTC(2026, 10, 30, 0, 0, tick++)).toISOString(),
  createId: () => `id-${tick++}`,
};

async function loadSnapshot(initial: Record<string, string>) {
  const storage = createMemoryStorage(initial);
  const store = createUserDataStore({
    repository: createUserDataRepository(storage, context),
    createId: context.createId,
  });
  await store.load();
  const snapshot = store.getSnapshot();
  if (snapshot.phase !== "READY") throw new Error("not ready");
  return snapshot as Extract<StoreSnapshot, { phase: "READY" }>;
}

describe("recoveryReason", () => {
  it("is null for a genuine first launch, so onboarding shows", async () => {
    expect(recoveryReason(await loadSnapshot({}))).toBeNull();
  });

  it("is UNREADABLE when stored data exists but could not be read", async () => {
    const snapshot = await loadSnapshot({
      [STORAGE_KEYS.current]: "{not json",
    });
    expect(snapshot.data.profile).toBeNull();
    expect(recoveryReason(snapshot)).toBe("UNREADABLE");
  });

  it("is NEWER_VERSION for data from a newer app version", async () => {
    const snapshot = await loadSnapshot({
      [STORAGE_KEYS.current]: JSON.stringify({ schemaVersion: 99 }),
    });
    expect(recoveryReason(snapshot)).toBe("NEWER_VERSION");
  });

  it("is UNAVAILABLE when storage itself cannot be opened", async () => {
    const store = createUserDataStore({
      repository: createUserDataRepository(
        {
          async getItem() {
            throw new Error("SecurityError");
          },
          async setItem() {},
          async removeItem() {},
        },
        context,
      ),
      createId: context.createId,
    });
    await store.load();
    const snapshot = store.getSnapshot();
    if (snapshot.phase !== "READY") throw new Error("not ready");
    expect(snapshot.readOnly).toBe(true);
    expect(recoveryReason(snapshot)).toBe("UNAVAILABLE");
  });
});

describe("dropped record copy", () => {
  it("names the collection and position in Korean", () => {
    const drop = {
      collection: "events" as const,
      index: 2,
      id: "x",
      reason: "startDate: 유효한 날짜가 아니에요.",
    };
    expect(droppedLabel(drop)).toBe(
      "복무 기록 3번째 항목: startDate: 유효한 날짜가 아니에요.",
    );
    expect(
      droppedSummary([
        drop,
        { ...drop, index: 4 },
        { ...drop, collection: "leaveAdjustments", index: 0 },
      ]),
    ).toBe("복무 기록 2건, 연가 보정·확인 1건");
  });
});
