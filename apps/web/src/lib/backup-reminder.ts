/**
 * Backup reminder for the web app (SG-DATA-03).
 *
 * Browser storage is the only copy of a local-only user's records, and the
 * browser can remove it (site data cleared, storage pressure, WebKit's
 * removal of data for sites not used for a while). An exported JSON backup
 * is the one copy we can point to, so we remember — per device, in this
 * origin's storage — when the user last exported one, and remind them when
 * it is overdue.
 *
 * Timing choices:
 * - `BACKUP_OVERDUE_DAYS` = 14. The iOS app reminds after 30 days, but its
 *   data lives in the app container and in the OS device backup; a browser
 *   origin's storage is easier to lose, so the web asks twice as often.
 *   Records change at most a few times a week (leave, sick days, pay
 *   checks), so two weeks loses little and is rare enough not to nag.
 * - The clock starts when this device first holds data (`trackingSince`), so
 *   a user who just finished onboarding is not told to back up on day one;
 *   it restarts at every export. Due = both are 14+ days old.
 * - `BACKUP_SNOOZE_DAYS` = 7. "나중에" hides the reminder for a week. If it
 *   keeps being ignored it comes back at most weekly; it never repeats on
 *   every visit, which would teach people to dismiss it unread.
 *
 * "Exported" means the app handed a full JSON backup to the browser's
 * download flow. A page cannot know whether the file was really saved (the
 * iOS download sheet can be cancelled), so copy says "내려받은" (started a
 * download), not "안전하게 보관됨".
 */

/** Removed with every other app key by "delete all data". */
export const BACKUP_REMINDER_KEY = "super-gongik:backup-reminder:v1";

export const BACKUP_OVERDUE_DAYS = 14;
export const BACKUP_SNOOZE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export type BackupReminderMeta = {
  /** Last time a full JSON backup download was started on this device. */
  lastExportAt: string | null;
  /** When this device was first seen holding data (reset when data is gone). */
  trackingSince: string | null;
  /** "나중에" pressed: hidden until this time. */
  snoozedUntil: string | null;
};

export const EMPTY_REMINDER_META: BackupReminderMeta = {
  lastExportAt: null,
  trackingSince: null,
  snoozedUntil: null,
};

export type BackupReminderState =
  | { due: false }
  | {
      due: true;
      /** null: never exported on this device. */
      lastExportAt: string | null;
      /** Whole days since the later of the last export and tracking start. */
      days: number;
    };

function time(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function isoOrNull(value: unknown): string | null {
  return typeof value === "string" && time(value) !== null ? value : null;
}

/** Tolerant: anything unreadable becomes "never". */
export function parseReminderMeta(raw: string | null): BackupReminderMeta {
  if (!raw) return EMPTY_REMINDER_META;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value !== "object" || value === null) {
      return EMPTY_REMINDER_META;
    }
    return {
      lastExportAt: isoOrNull(value.lastExportAt),
      trackingSince: isoOrNull(value.trackingSince),
      snoozedUntil: isoOrNull(value.snoozedUntil),
    };
  } catch {
    return EMPTY_REMINDER_META;
  }
}

export function evaluateBackupReminder(input: {
  hasData: boolean;
  meta: BackupReminderMeta;
  now: Date;
}): BackupReminderState {
  const { hasData, meta } = input;
  const now = input.now.getTime();
  if (!hasData) return { due: false };
  const since = time(meta.trackingSince);
  // Not tracked yet: the caller starts tracking now.
  if (since === null) return { due: false };
  const exported = time(meta.lastExportAt);
  const base = Math.max(since, exported ?? since);
  const elapsed = now - base;
  // A clock moved backwards (or a future timestamp) never makes it due.
  if (elapsed < BACKUP_OVERDUE_DAYS * DAY_MS) return { due: false };
  const snoozed = time(meta.snoozedUntil);
  if (snoozed !== null && now < snoozed) return { due: false };
  return {
    due: true,
    lastExportAt: exported === null ? null : meta.lastExportAt,
    days: Math.floor(elapsed / DAY_MS),
  };
}

/** Start the clock when data first appears; clear it when data is gone. */
export function trackData(
  meta: BackupReminderMeta,
  hasData: boolean,
  now: Date,
): BackupReminderMeta {
  if (hasData && meta.trackingSince === null) {
    return { ...meta, trackingSince: now.toISOString() };
  }
  if (!hasData && (meta.trackingSince !== null || meta.snoozedUntil !== null)) {
    return { ...meta, trackingSince: null, snoozedUntil: null };
  }
  return meta;
}

export function recordExport(
  meta: BackupReminderMeta,
  now: Date,
): BackupReminderMeta {
  return { ...meta, lastExportAt: now.toISOString(), snoozedUntil: null };
}

export function snoozeReminder(
  meta: BackupReminderMeta,
  now: Date,
): BackupReminderMeta {
  return {
    ...meta,
    snoozedUntil: new Date(
      now.getTime() + BACKUP_SNOOZE_DAYS * DAY_MS,
    ).toISOString(),
  };
}

type MetaStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * Subscribable holder of the reminder metadata, persisted best effort. When
 * storage cannot be written the metadata lives in memory for this page; the
 * app already shows the storage problem itself, which matters more.
 */
export function createBackupReminderStore(options: {
  getStorage: () => MetaStorage | null | undefined;
  now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());
  const listeners = new Set<() => void>();

  function read(): BackupReminderMeta {
    try {
      return parseReminderMeta(
        options.getStorage()?.getItem(BACKUP_REMINDER_KEY) ?? null,
      );
    } catch {
      return EMPTY_REMINDER_META;
    }
  }

  let meta = read();

  function commit(next: BackupReminderMeta) {
    if (next === meta) return;
    meta = next;
    try {
      options.getStorage()?.setItem(BACKUP_REMINDER_KEY, JSON.stringify(next));
    } catch {
      // Kept in memory; see above.
    }
    for (const listener of listeners) listener();
  }

  return {
    getMeta: () => meta,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Another tab changed the stored metadata. */
    reload() {
      const next = read();
      if (JSON.stringify(next) === JSON.stringify(meta)) return;
      meta = next;
      for (const listener of listeners) listener();
    },
    trackData(hasData: boolean) {
      commit(trackData(meta, hasData, now()));
    },
    recordExport() {
      commit(recordExport(meta, now()));
    },
    snooze() {
      commit(snoozeReminder(meta, now()));
    },
    evaluate(hasData: boolean): BackupReminderState {
      return evaluateBackupReminder({ hasData, meta, now: now() });
    },
  };
}

export type BackupReminderStore = ReturnType<typeof createBackupReminderStore>;

let shared: BackupReminderStore | null = null;

/** The page's reminder store (browser only). */
export function getBackupReminderStore(): BackupReminderStore {
  shared ??= createBackupReminderStore({
    getStorage: () =>
      typeof window === "undefined" ? null : window.localStorage,
  });
  return shared;
}
