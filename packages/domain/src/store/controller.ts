import type { EventIssue } from "../events/validation";
import {
  deleteAllData,
  type CommandContext,
  type CommandResult,
} from "./commands";
import {
  ConcurrentWriteError,
  StorageWriteError,
  type LoadOutcome,
  type UserDataRepository,
} from "./repository";
import {
  executeRestore,
  type RestoreExecution,
  type RestoreMode,
} from "./restore";
import type { MergeOptions } from "./merge";
import { summarizeUserData, type BackupSummary } from "./backup";
import {
  createEmptyUserData,
  decodeUserDataText,
  type UserData,
} from "./schema";
import { STORAGE_KEYS } from "./repository";
import { forkLineage } from "./sync-contract";

function hasRecords(data: UserData): boolean {
  return (
    data.profile !== null ||
    data.events.length > 0 ||
    data.leaveAdjustments.length > 0 ||
    data.leaveSnapshots.length > 0 ||
    data.imports.length > 0 ||
    data.attendanceMonths.length > 0 ||
    data.compensationSnapshots.length > 0
  );
}

export type LoadNotice = Exclude<LoadOutcome, { kind: "EMPTY" | "LOADED" }>;

export type StoreSnapshot =
  | { phase: "LOADING" }
  | {
      phase: "READY";
      data: UserData;
      notice: LoadNotice | null;
      /** True when the stored document came from a newer app version. */
      readOnly: boolean;
      lastError: string | null;
    };

type ReadySnapshot = Extract<StoreSnapshot, { phase: "READY" }>;

export type Command<T> = (
  data: UserData,
  context: CommandContext,
) => CommandResult<T>;

export type RunResult<T> =
  { ok: true; value: T; data: UserData } | { ok: false; errors: EventIssue[] };

export type StoreRestoreRequest = {
  mode: RestoreMode;
  options?: MergeOptions;
  /** `plan.baseDocumentRevision` of the preview the user confirmed. */
  expectedDocumentRevision: number;
  confirmDestructive?: boolean;
};

/**
 * True when the live key holds the only copy of unreadable bytes, so writing
 * would destroy them. A PARTIAL load is written back only by the user's next
 * change; until then the original also stays at the live key.
 */
function holdsOnlyCopy(outcome: LoadOutcome): boolean {
  return (
    (outcome.kind === "RECOVERED" ||
      outcome.kind === "CORRUPT" ||
      outcome.kind === "PARTIAL") &&
    outcome.quarantineInPlace
  );
}

function noticeOf(outcome: LoadOutcome): LoadNotice | null {
  return outcome.kind === "EMPTY" || outcome.kind === "LOADED" ? null : outcome;
}

const QUARANTINE_IN_PLACE_MESSAGE =
  "읽지 못한 저장본을 따로 보관할 공간이 없어, 그 원본을 지키려고 수정을 막았어요. 원본은 그대로 있어요. 기기 저장 공간을 확보한 뒤 새로고침해 주세요.";

/**
 * Framework-agnostic application store: holds the loaded document in memory,
 * runs pure commands against it, and persists every accepted change through
 * the repository before publishing it. React (or SwiftUI via a JS bridge, or
 * any other UI) only subscribes to snapshots.
 */
/**
 * Cross-context mutual exclusion for writes (e.g. the Web Locks API shared by
 * every tab of one origin). Must run `task` exclusively and return its result.
 */
export type WriteLock = <T>(task: () => Promise<T>) => Promise<T>;

export function createUserDataStore(options: {
  repository: UserDataRepository;
  now?: () => Date;
  createId: () => string;
  /**
   * Serializes read-rebase-write across tabs. Without it, the repository's
   * compare-and-set still refuses a write whose base another tab replaced,
   * but cannot close the gap between its own check and write.
   */
  writeLock?: WriteLock;
  /**
   * An id the host guarantees is unique to this installation and never
   * copied to another device (iOS: a device-only Keychain item). With it, a
   * document copied from another installation (device migration, restored
   * device backup) gets a new writer id on load, so its edits can never be
   * mistaken for the original installation's history (SG-SYNC-01). Hosts
   * that cannot guarantee this (the web: storage is copied as a whole) may
   * omit it.
   */
  installationId?: string;
}) {
  const now = options.now ?? (() => new Date());
  let snapshot: StoreSnapshot = { phase: "LOADING" };
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  function publish(next: StoreSnapshot) {
    snapshot = next;
    for (const listener of listeners) listener();
  }

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  }

  /** Queue in this tab, then hold the cross-tab lock for the whole task. */
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const lock = options.writeLock;
    return enqueue(lock ? () => lock(task) : task);
  }

  async function persist(data: UserData): Promise<UserData> {
    const next: UserData = {
      ...data,
      ...(options.installationId
        ? { installationId: options.installationId }
        : {}),
      documentRevision: data.documentRevision + 1,
      savedAt: now().toISOString(),
    };
    await options.repository.save(next, {
      expectedRevision: data.documentRevision,
    });
    return next;
  }

  let loading: Promise<void> | null = null;

  /**
   * Load once. A second call (a remount, a second subscriber) returns the
   * same promise: re-running it would read the document the first load just
   * repaired as LOADED and silently drop the RECOVERED/MIGRATED notice.
   * Use `refresh()` to pick up later writes.
   */
  function load(): Promise<void> {
    loading ??= exclusive(async () => {
      let outcome: LoadOutcome;
      try {
        outcome = await options.repository.load();
      } catch (error) {
        // Storage itself is unavailable (blocked cookies, private mode…).
        // Show an empty, read-only app with the reason instead of hanging.
        publish({
          phase: "READY",
          data: createEmptyUserData(options.createId()),
          notice: null,
          readOnly: true,
          lastError:
            error instanceof Error
              ? `기기 저장소를 열 수 없어요: ${error.message}`
              : "기기 저장소를 열 수 없어요.",
        });
        return;
      }
      let data = outcome.data;
      let lastError: string | null = null;
      if (holdsOnlyCopy(outcome)) {
        // Writing now would overwrite the only copy of the unreadable bytes.
        publish({
          phase: "READY",
          data,
          notice: noticeOf(outcome),
          readOnly: true,
          lastError: QUARANTINE_IN_PLACE_MESSAGE,
        });
        return;
      }
      const cloned =
        options.installationId !== undefined &&
        data.installationId !== undefined &&
        data.installationId !== options.installationId &&
        hasRecords(data);
      if (cloned) {
        // Written by another installation: same history so far, but from now
        // on a separate writer (SG-SYNC-01).
        data = { ...data, deviceId: options.createId() };
      }
      if (
        cloned ||
        outcome.kind === "MIGRATED" ||
        outcome.kind === "RECOVERED"
      ) {
        try {
          data = await persist(data);
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      }
      publish({
        phase: "READY",
        data,
        notice:
          outcome.kind === "EMPTY" || outcome.kind === "LOADED"
            ? null
            : outcome,
        readOnly: outcome.kind === "NEWER_VERSION",
        lastError,
      });
    });
    return loading;
  }

  /** Re-read storage when another tab or window changed it. */
  async function refresh() {
    return enqueue(async () => {
      if (snapshot.phase !== "READY") return;
      let outcome: LoadOutcome;
      try {
        outcome = await options.repository.load();
      } catch {
        return; // Keep showing what we have; the next write reports it.
      }
      if (outcome.kind === "NEWER_VERSION") {
        // Another tab runs a newer app version: stop writing immediately.
        publish({ ...snapshot, notice: outcome, readOnly: true });
        return;
      }
      if (
        (outcome.kind === "LOADED" || outcome.kind === "MIGRATED") &&
        outcome.data.documentRevision > snapshot.data.documentRevision
      ) {
        publish({ ...snapshot, data: outcome.data });
      }
    });
  }

  /**
   * The document the next write must build on: this tab's copy, or a newer
   * one another tab saved. Fails closed when storage cannot be read, holds a
   * newer app version's data, or holds the only copy of unreadable bytes.
   */
  async function writableBase(): Promise<
    { ok: true; base: UserData } | { ok: false; message: string }
  > {
    if (snapshot.phase !== "READY") {
      return { ok: false, message: "아직 데이터를 불러오는 중이에요." };
    }
    if (snapshot.readOnly) {
      return {
        ok: false,
        message:
          snapshot.notice?.kind === "NEWER_VERSION"
            ? "더 새로운 앱 버전에서 저장한 데이터라 이 화면에서는 수정할 수 없어요."
            : (snapshot.lastError ?? "지금은 데이터를 수정할 수 없어요."),
      };
    }

    let stored: LoadOutcome;
    try {
      stored = await options.repository.load();
    } catch {
      return {
        ok: false,
        message:
          "기기 저장소를 읽지 못해 아무것도 바꾸지 않았어요. 브라우저 설정을 확인해 주세요.",
      };
    }
    if (stored.kind === "NEWER_VERSION") {
      publish({ ...snapshot, notice: stored, readOnly: true });
      return {
        ok: false,
        message:
          "다른 탭에서 더 새로운 앱 버전이 데이터를 저장했어요. 덮어쓰지 않도록 수정을 막았어요. 새로고침해 주세요.",
      };
    }
    if (holdsOnlyCopy(stored)) {
      return { ok: false, message: QUARANTINE_IN_PLACE_MESSAGE };
    }

    // Another tab may have written since we loaded; build on the newest.
    let base = snapshot.data;
    if (
      (stored.kind === "LOADED" || stored.kind === "MIGRATED") &&
      stored.data.documentRevision > base.documentRevision
    ) {
      base = stored.data;
    }
    return { ok: true, base };
  }

  function writeError(error: unknown) {
    return error instanceof StorageWriteError || error instanceof Error
      ? error.message
      : "저장하지 못했어요.";
  }

  /** Attempts when a concurrent write from another tab is detected. */
  const MAX_ATTEMPTS = 3;

  function run<T>(command: Command<T>): Promise<RunResult<T>> {
    return exclusive(async (): Promise<RunResult<T>> => {
      for (let attempt = 1; ; attempt += 1) {
        const ready = await writableBase();
        if (!ready.ok) {
          // Visible even to screens that ignore the result: a refused write
          // must never look like nothing happened (02-B).
          if (
            snapshot.phase === "READY" &&
            snapshot.lastError !== ready.message
          ) {
            publish({ ...snapshot, lastError: ready.message });
          }
          return {
            ok: false,
            errors: [{ code: "INVALID_FIELD", message: ready.message }],
          };
        }
        const base = ready.base;

        // Commands are pure, so re-running one on a newer base is safe.
        const result = command(base, {
          now: now().toISOString(),
          deviceId: base.deviceId,
          createId: options.createId,
        });
        if (!result.ok) return result;
        // A command that returns its base unchanged wrote nothing: no save,
        // no documentRevision bump (sync uses this for no-op merges).
        if (result.data === base) {
          if (base !== (snapshot as ReadySnapshot).data) {
            publish({ ...(snapshot as ReadySnapshot), data: base });
          }
          return { ok: true, value: result.value, data: base };
        }

        try {
          const saved = await persist(result.data);
          publish({
            ...(snapshot as ReadySnapshot),
            data: saved,
            lastError: null,
          });
          return { ok: true, value: result.value, data: saved };
        } catch (error) {
          if (error instanceof ConcurrentWriteError && attempt < MAX_ATTEMPTS) {
            continue;
          }
          const message = writeError(error);
          publish({
            ...(snapshot as ReadySnapshot),
            data: base,
            lastError: message,
          });
          return { ok: false, errors: [{ code: "INVALID_FIELD", message }] };
        }
      }
    });
  }

  /**
   * Apply a previewed restore atomically: re-plan against the newest stored
   * document, refuse if it moved since the preview, keep a pre-restore copy
   * before REPLACE, then write the whole document in one save. Any failure
   * leaves the stored document exactly as it was.
   */
  function restore(
    incoming: UserData,
    request: StoreRestoreRequest,
  ): Promise<RestoreExecution> {
    return exclusive(async (): Promise<RestoreExecution> => {
      const ready = await writableBase();
      if (!ready.ok) {
        return { ok: false, code: "READ_ONLY", message: ready.message };
      }
      const base = ready.base;
      const execution = executeRestore(base, incoming, {
        ...request,
        now: now().toISOString(),
        deviceId: base.deviceId,
      });
      if (!execution.ok) return execution;
      // Replacing existing data rewinds this writer's history: continue as a
      // new writer so sync sees conflicts, not ancestors (SG-SYNC-02).
      const restored =
        request.mode === "REPLACE" && hasRecords(base)
          ? forkLineage(execution.data, {
              now: now().toISOString(),
              deviceId: options.createId(),
            })
          : execution.data;

      // Every restore, MERGE included, keeps a verified restore point first,
      // so one action can bring back what was there (02-B, SG-DATA-05).
      {
        try {
          await options.repository.preserveBeforeRestore();
        } catch {
          return {
            ok: false,
            code: "PRESERVE_FAILED",
            message:
              "복원 전 현재 데이터를 기기에 따로 보관하지 못해 복원을 멈췄어요. 아무것도 바뀌지 않았어요.",
          };
        }
      }
      try {
        const saved = await persist(restored);
        publish({
          ...(snapshot as ReadySnapshot),
          data: saved,
          lastError: null,
        });
        return { ok: true, plan: execution.plan, data: saved };
      } catch (error) {
        if (error instanceof ConcurrentWriteError) {
          // The previewed base is gone; the user must see a fresh preview.
          return {
            ok: false,
            code: "STALE_PREVIEW",
            message:
              "저장 직전에 다른 탭이나 창에서 데이터가 바뀌었어요. 아무것도 바꾸지 않았어요. 미리보기를 다시 확인해 주세요.",
          };
        }
        const message = writeError(error);
        publish({
          ...(snapshot as ReadySnapshot),
          data: base,
          lastError: message,
        });
        return { ok: false, code: "STORAGE_WRITE_FAILED", message };
      }
    });
  }

  /**
   * The document kept before the latest restore, if it is readable. The
   * restore point is never partially restored: unreadable means none.
   */
  async function lastRestorePoint(): Promise<RestorePoint | null> {
    let raw: string | null;
    try {
      raw = await options.repository.readRaw(STORAGE_KEYS.preRestore);
    } catch {
      return null;
    }
    if (raw === null) return null;
    const decoded = decodeUserDataText(raw);
    if (decoded.kind !== "OK") return null;
    return {
      data: decoded.data,
      savedAt: decoded.data.savedAt,
      summary: summarizeUserData(decoded.data, decoded.data.savedAt ?? ""),
    };
  }

  /**
   * Put back the document from before the latest restore, as a confirmed
   * REPLACE. The current state becomes the new restore point first, so this
   * can itself be undone. `expectedDocumentRevision` is the revision the user
   * saw when choosing to undo.
   */
  async function undoLastRestore(
    expectedDocumentRevision: number,
  ): Promise<RestoreExecution> {
    const point = await lastRestorePoint();
    if (!point) {
      return {
        ok: false,
        code: "NO_RESTORE_POINT",
        message:
          "되돌릴 복원 전 상태가 이 기기에 없어요. 아무것도 바꾸지 않았어요.",
      };
    }
    return restore(point.data, {
      mode: "REPLACE",
      expectedDocumentRevision,
      confirmDestructive: true,
    });
  }

  /** Delete all records, then every auxiliary copy kept for recovery. */
  async function wipeAll(): Promise<RunResult<undefined>> {
    const result = await run(deleteAllData);
    if (!result.ok) return result;
    try {
      await options.repository.purgeAuxiliaryCopies();
    } catch {
      return {
        ok: false,
        errors: [
          {
            code: "INVALID_FIELD",
            message:
              "기록은 지웠지만 일부 복구용 사본을 지우지 못했어요. 브라우저 사이트 데이터를 삭제해 주세요.",
          },
        ],
      };
    }
    return result;
  }

  return {
    getSnapshot: () => snapshot,
    wipeAll,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    load,
    refresh,
    run,
    restore,
    lastRestorePoint,
    undoLastRestore,
    preserveBeforeRestore: () => options.repository.preserveBeforeRestore(),
    readRaw: (key: string) => options.repository.readRaw(key),
    dismissNotice() {
      if (snapshot.phase === "READY") publish({ ...snapshot, notice: null });
    },
  };
}

export type UserDataStore = ReturnType<typeof createUserDataStore>;

/** What a restore would bring back (`lastRestorePoint`). */
export type RestorePoint = {
  data: UserData;
  savedAt: string | null;
  summary: BackupSummary;
};
