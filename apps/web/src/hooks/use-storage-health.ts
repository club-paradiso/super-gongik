"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

import {
  getBackupReminderStore,
  BACKUP_REMINDER_KEY,
  type BackupReminderState,
} from "@/lib/backup-reminder";
import { requestPersistentStorage } from "@/lib/browser-storage";
import {
  INITIAL_STORAGE_HEALTH,
  inspectStorage,
  type StorageHealth,
} from "@/lib/storage-health";

/**
 * One page-wide view of what the browser can promise about local data:
 * storage available, persistence state, quota pressure, display mode.
 * Several components read it; the first one to mount starts it.
 */
let health: StorageHealth = INITIAL_STORAGE_HEALTH;
const listeners = new Set<() => void>();
let inspecting: Promise<void> | null = null;

function publish(next: StorageHealth) {
  health = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function inspect(): Promise<void> {
  inspecting ??= inspectStorage({
    navigator,
    getLocalStorage: () => window.localStorage,
    matchMedia:
      typeof window.matchMedia === "function"
        ? (query) => window.matchMedia(query)
        : undefined,
  })
    .then(publish)
    .finally(() => {
      inspecting = null;
    });
  return inspecting;
}

async function askForPersistence(userInitiated: boolean) {
  const persistence = await requestPersistentStorage({ userInitiated });
  publish({ ...health, persistence });
}

export function useStorageHealth(input: {
  /** A saved profile exists: there is something worth keeping. */
  hasData: boolean;
  /** Re-inspect after each saved change or failure (usage, availability). */
  revision: number;
  lastError: string | null;
}) {
  const current = useSyncExternalStore(
    subscribe,
    () => health,
    () => INITIAL_STORAGE_HEALTH,
  );
  const { hasData, revision, lastError } = input;

  useEffect(() => {
    void inspect();
  }, [revision, lastError]);

  // Automatic request: only once there is data, and only where storage
  // works and the browser has not already answered "granted" (once per page
  // at most; see requestPersistentStorage for the browser-by-browser notes).
  const shouldAsk =
    hasData &&
    current.availability.status === "AVAILABLE" &&
    current.persistence === "NOT_GRANTED";
  useEffect(() => {
    if (shouldAsk) void askForPersistence(false);
  }, [shouldAsk]);

  const requestPersistence = useCallback(() => askForPersistence(true), []);

  return { health: current, requestPersistence };
}

const NOT_DUE: BackupReminderState = { due: false };

/** Backup-overdue state for this device, plus the actions that change it. */
export function useBackupReminder(hasData: boolean, enabled = true) {
  const store = getBackupReminderStore();
  const meta = useSyncExternalStore(store.subscribe, store.getMeta, () => null);

  useEffect(() => {
    if (enabled) store.trackData(hasData);
  }, [store, hasData, enabled]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKUP_REMINDER_KEY || event.key === null) {
        store.reload();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [store]);

  const state = meta === null || !enabled ? NOT_DUE : store.evaluate(hasData);
  return {
    state,
    lastExportAt: meta?.lastExportAt ?? null,
    snooze: store.snooze,
  };
}
