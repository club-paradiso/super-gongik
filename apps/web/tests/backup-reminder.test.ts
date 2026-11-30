import { describe, expect, it } from "vitest";

import {
  BACKUP_OVERDUE_DAYS,
  BACKUP_REMINDER_KEY,
  BACKUP_SNOOZE_DAYS,
  EMPTY_REMINDER_META,
  createBackupReminderStore,
  evaluateBackupReminder,
  parseReminderMeta,
  trackData,
} from "../src/lib/backup-reminder";
import { backupReminderTitle, lastBackupLine } from "../src/lib/storage-copy";

const DAY = 24 * 60 * 60 * 1000;
const START = new Date("2026-11-01T00:00:00.000Z");
const at = (days: number) => new Date(START.getTime() + days * DAY);

function memory(options: { failWrites?: boolean } = {}) {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.failWrites) throw new Error("QuotaExceededError");
      values.set(key, value);
    },
  };
}

function storeAt(storage = memory()) {
  let now = START;
  const store = createBackupReminderStore({
    getStorage: () => storage,
    now: () => now,
  });
  return {
    store,
    storage,
    setDay(days: number) {
      now = at(days);
    },
  };
}

describe("backup reminder timing", () => {
  it("never reminds a fresh user with no data", () => {
    const { store, setDay } = storeAt();
    store.trackData(false);
    setDay(365);
    expect(store.evaluate(false)).toEqual({ due: false });
  });

  it("gives a new user the full grace period after their data first appears", () => {
    const { store, setDay } = storeAt();
    store.trackData(true);
    setDay(BACKUP_OVERDUE_DAYS - 1);
    expect(store.evaluate(true).due).toBe(false);
    setDay(BACKUP_OVERDUE_DAYS);
    expect(store.evaluate(true)).toEqual({
      due: true,
      lastExportAt: null,
      days: BACKUP_OVERDUE_DAYS,
    });
  });

  it("restarts the clock at every export", () => {
    const { store, setDay } = storeAt();
    store.trackData(true);
    setDay(20);
    store.recordExport();
    expect(store.evaluate(true).due).toBe(false);
    setDay(20 + BACKUP_OVERDUE_DAYS);
    const state = store.evaluate(true);
    expect(state).toEqual({
      due: true,
      lastExportAt: at(20).toISOString(),
      days: BACKUP_OVERDUE_DAYS,
    });
    if (state.due) {
      expect(backupReminderTitle(state)).toBe(
        `백업 파일을 내려받은 지 ${BACKUP_OVERDUE_DAYS}일이 지났어요.`,
      );
    }
  });

  it("snoozes for a week on dismiss, then comes back once (not on every visit)", () => {
    const { store, setDay } = storeAt();
    store.trackData(true);
    setDay(BACKUP_OVERDUE_DAYS);
    expect(store.evaluate(true).due).toBe(true);
    store.snooze();
    expect(store.evaluate(true).due).toBe(false);
    setDay(BACKUP_OVERDUE_DAYS + BACKUP_SNOOZE_DAYS - 1);
    expect(store.evaluate(true).due).toBe(false);
    setDay(BACKUP_OVERDUE_DAYS + BACKUP_SNOOZE_DAYS);
    expect(store.evaluate(true).due).toBe(true);
  });

  it("an export clears the snooze", () => {
    const { store, setDay } = storeAt();
    store.trackData(true);
    setDay(BACKUP_OVERDUE_DAYS);
    store.snooze();
    store.recordExport();
    expect(store.getMeta().snoozedUntil).toBeNull();
  });

  it("restarts the grace period when data is deleted and entered again", () => {
    const { store, setDay } = storeAt();
    store.trackData(true);
    setDay(30);
    store.trackData(false); // "delete all data"
    expect(store.getMeta().trackingSince).toBeNull();
    setDay(31);
    store.trackData(true); // onboarding again
    expect(store.evaluate(true).due).toBe(false);
  });

  it("a clock moved backwards never makes the reminder due", () => {
    const meta = trackData(EMPTY_REMINDER_META, true, at(10));
    expect(
      evaluateBackupReminder({ hasData: true, meta, now: at(0) }).due,
    ).toBe(false);
  });
});

describe("backup reminder persistence", () => {
  it("persists per device and survives a reload", () => {
    const storage = memory();
    const first = storeAt(storage);
    first.store.trackData(true);
    first.setDay(3);
    first.store.recordExport();
    const reloaded = createBackupReminderStore({ getStorage: () => storage });
    expect(reloaded.getMeta()).toEqual({
      lastExportAt: at(3).toISOString(),
      trackingSince: START.toISOString(),
      snoozedUntil: null,
    });
    expect(JSON.parse(storage.values.get(BACKUP_REMINDER_KEY)!)).toEqual(
      reloaded.getMeta(),
    );
  });

  it("keeps working in memory when storage writes fail", () => {
    const { store } = storeAt(memory({ failWrites: true }));
    expect(() => store.recordExport()).not.toThrow();
    expect(store.getMeta().lastExportAt).toBe(START.toISOString());
  });

  it("reads unreadable metadata as never exported", () => {
    expect(parseReminderMeta("{oops")).toEqual(EMPTY_REMINDER_META);
    expect(parseReminderMeta('{"lastExportAt":"yesterday"}')).toEqual(
      EMPTY_REMINDER_META,
    );
    expect(parseReminderMeta("null")).toEqual(EMPTY_REMINDER_META);
  });

  it("picks up another tab's export on reload()", () => {
    const storage = memory();
    const a = storeAt(storage);
    const b = createBackupReminderStore({ getStorage: () => storage });
    let notified = 0;
    b.subscribe(() => (notified += 1));
    a.store.recordExport();
    b.reload();
    expect(b.getMeta().lastExportAt).toBe(START.toISOString());
    expect(notified).toBe(1);
  });
});

describe("last backup line", () => {
  it("says plainly when nothing was exported on this device", () => {
    expect(lastBackupLine(null, START)).toBe(
      "이 기기에서 아직 백업 파일을 내려받지 않았어요.",
    );
  });

  it("shows the date and age", () => {
    expect(lastBackupLine(at(0).toISOString(), at(3))).toMatch(/\(3일 전\)$/);
    expect(lastBackupLine(at(3).toISOString(), at(3))).toMatch(/\(오늘\)$/);
  });
});
