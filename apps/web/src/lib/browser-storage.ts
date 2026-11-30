import type { KeyValueStorage, WriteLock } from "@super-gongik/domain";

import {
  persistenceDenied,
  readPersistence,
  requestPersistence,
  type NavigatorLike,
  type PersistenceState,
} from "./storage-health";

export const STORAGE_UNAVAILABLE_MESSAGE =
  "이 브라우저에서는 기기 저장소를 사용할 수 없어요.";

/** Lock name shared by every tab and window of this origin. */
export const USER_DATA_LOCK = "super-gongik:user-data";

/**
 * Cross-tab write serialization via the Web Locks API (Chromium, Firefox,
 * Safari 15.4+). Returns undefined where it is missing; the store then falls
 * back to compare-and-set, which detects most but not all concurrent writes
 * (see docs/BACKUP_AND_SYNC.md).
 */
export function browserWriteLock(): WriteLock | undefined {
  if (typeof navigator === "undefined" || !navigator.locks?.request) {
    return undefined;
  }
  const locks = navigator.locks;
  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      // The lock is held until the task settles.
      locks
        .request(USER_DATA_LOCK, { mode: "exclusive" }, () =>
          task().then(resolve, reject),
        )
        .catch(reject);
    });
}

/**
 * `localStorage` adapter for the domain persistence port.
 *
 * Why not IndexedDB (yet): the whole user document is well under 1 MB, and a
 * single `setItem` of one serialized document is atomic, which gives the
 * repository all-or-nothing writes without transaction plumbing. The domain
 * contract is async, so an IndexedDB or native adapter can replace this file
 * without touching business code.
 */
export function createBrowserStorage(): KeyValueStorage {
  const storage = () => {
    let target: Storage | null | undefined;
    try {
      // Throws SecurityError where site data is blocked (and in some
      // private modes); is null where DOM storage is disabled.
      target = window.localStorage;
    } catch (error) {
      throw new Error(STORAGE_UNAVAILABLE_MESSAGE, { cause: error });
    }
    if (!target) throw new Error(STORAGE_UNAVAILABLE_MESSAGE);
    return target;
  };

  return {
    async getItem(key) {
      return storage().getItem(key);
    },
    async setItem(key, value) {
      storage().setItem(key, value);
    },
    async removeItem(key) {
      storage().removeItem(key);
    },
    async compareAndSet(key, expected, value) {
      // One synchronous block: no other script in this browsing context can
      // run between the check and the write.
      const target = storage();
      if (target.getItem(key) !== expected) return false;
      target.setItem(key, value);
      return true;
    },
    async keys() {
      const target = storage();
      return Array.from({ length: target.length }, (_, index) =>
        target.key(index),
      ).filter((key): key is string => key !== null);
    },
  };
}

let automaticRequestMade = false;

/**
 * Ask the browser not to evict site data under storage pressure.
 *
 * When this is called (see `useStorageHealth`):
 * - never on first paint of an empty app: only once the user has meaningful
 *   data (a saved service profile), or on an explicit user action;
 * - automatically at most once per page. Firefox shows a permission prompt
 *   for `persist()`; asking on every write (as before SG-DATA-03) can nag;
 * - not automatically when the Permissions API says the user denied it;
 * - Chromium decides silently from engagement heuristics (installed app,
 *   bookmark, site engagement), so an early "no" can turn into "yes" later:
 *   the next page load asks again;
 * - WebKit (Safari 17+) applies its own storage policy and may decline in a
 *   Safari tab; treat its answer as advisory and verify on a device (02-C).
 *
 * A "GRANTED" answer reduces automatic eviction; it does not make the data
 * permanent. Nothing in the app depends on the answer beyond showing it.
 */
export async function requestPersistentStorage(
  options: { userInitiated?: boolean } = {},
): Promise<PersistenceState> {
  const nav: NavigatorLike | undefined =
    typeof navigator === "undefined" ? undefined : navigator;
  const current = await readPersistence(nav);
  if (current === "GRANTED" || current === "UNSUPPORTED") return current;
  if (!options.userInitiated) {
    if (automaticRequestMade) return current;
    automaticRequestMade = true;
    if (await persistenceDenied(nav)) return "NOT_GRANTED";
  }
  return requestPersistence(nav);
}
