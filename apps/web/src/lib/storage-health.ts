/**
 * What this browser can promise about the data the app keeps on the device
 * (SG-DATA-03). Every capability is detected, never assumed: each function
 * takes the browser objects it reads as arguments so tests can fake missing
 * APIs, declining or throwing `persist()`, `SecurityError` on access and
 * `QuotaExceededError` on write.
 *
 * Nothing here can make browser storage permanent. A granted `persist()` only
 * means the browser will not evict this origin *automatically under storage
 * pressure*; the user, the OS, "clear site data", or browser-specific
 * policies can still remove it. The copy built on top of this must never
 * promise more than that.
 */

/** `navigator.storage.persisted()/persist()` outcome. */
export type PersistenceState =
  /** The browser says this origin's storage is persistent. */
  | "GRANTED"
  /** The browser answered and declined (best-effort storage). */
  | "NOT_GRANTED"
  /** The Storage API (or this method) does not exist here. */
  | "UNSUPPORTED"
  /** The call threw or has not been made: no answer either way. */
  | "UNKNOWN";

/** Why the app's storage (`localStorage`) cannot be used. */
export type StorageProblem =
  /** Access refused: blocked cookies/site data, some private modes. */
  | "SECURITY"
  /** Writes refused for lack of space (or a zero quota, older private modes). */
  | "QUOTA"
  /** No `localStorage` object at all (e.g. DOM storage disabled). */
  | "MISSING"
  | "OTHER";

export type StorageAvailability =
  | { status: "CHECKING" }
  | { status: "AVAILABLE" }
  | { status: "UNAVAILABLE"; problem: StorageProblem };

export type QuotaEstimate = { usage: number; quota: number; ratio: number };

export type DisplayMode = "STANDALONE" | "BROWSER" | "UNKNOWN";

export type StorageHealth = {
  availability: StorageAvailability;
  persistence: PersistenceState;
  /**
   * `navigator.storage.estimate()` for the whole origin (Cache Storage,
   * IndexedDB…). null where the API is missing or failed. Engines differ on
   * whether `localStorage` is counted, so this alone cannot say how close the
   * app's own data is to its limit; see `localStorageBytes`.
   */
  estimate: QuotaEstimate | null;
  /** Approximate bytes this origin holds in `localStorage` (UTF-16). */
  localStorageBytes: number | null;
  /** Either measure is at or above `NEAR_QUOTA_RATIO`. */
  nearQuota: boolean;
  displayMode: DisplayMode;
};

/** Warn from this share of a quota. Leaves room for one more full copy. */
export const NEAR_QUOTA_RATIO = 0.8;

/**
 * `localStorage` has its own per-origin cap, separate from the quota that
 * `estimate()` reports: about 5 MiB in Chromium, Firefox and WebKit (counted
 * as UTF-16 in some engines). We assume the smallest common value.
 */
export const LOCAL_STORAGE_BUDGET_BYTES = 5 * 1024 * 1024;

/** Written and removed by the start-up probe; never holds user data. */
export const STORAGE_PROBE_KEY = "super-gongik:probe";

export const INITIAL_STORAGE_HEALTH: StorageHealth = {
  availability: { status: "CHECKING" },
  persistence: "UNKNOWN",
  estimate: null,
  localStorageBytes: null,
  nearQuota: false,
  displayMode: "UNKNOWN",
};

type StorageManagerLike = {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
};

export type NavigatorLike = {
  storage?: StorageManagerLike;
  permissions?: {
    query?: (descriptor: {
      name: PermissionName;
    }) => Promise<{ state: string }>;
  };
  /** iOS Safari: true when launched from a Home Screen icon. */
  standalone?: boolean;
};

export type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error
    ? String((error as { name: unknown }).name)
    : "";
}

function errorCode(error: unknown): number | null {
  return typeof error === "object" && error !== null && "code" in error
    ? Number((error as { code: unknown }).code)
    : null;
}

/**
 * Classify a storage failure, following `cause` (our adapter) and
 * `causeError` (the domain's StorageWriteError) to the browser's error.
 */
export function classifyStorageError(error: unknown): StorageProblem {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    const name = errorName(current);
    const code = errorCode(current);
    if (
      name === "QuotaExceededError" ||
      // Firefox before it used the standard name.
      name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      code === 22 ||
      code === 1014
    ) {
      return "QUOTA";
    }
    if (name === "SecurityError" || code === 18) return "SECURITY";
    const next =
      (current as { cause?: unknown }).cause ??
      (current as { causeError?: unknown }).causeError;
    if (next === current) break;
    current = next;
  }
  return "OTHER";
}

/**
 * Can this page read and write `localStorage` right now? Writes a tiny probe
 * value and removes it. Catches the cases that only show up on write (a zero
 * quota in older private modes, a full quota) before the user types anything.
 */
export function probeLocalStorage(
  getStorage: () => StorageLike | null | undefined,
): StorageAvailability {
  let storage: StorageLike | null | undefined;
  try {
    storage = getStorage();
  } catch (error) {
    return { status: "UNAVAILABLE", problem: classifyStorageError(error) };
  }
  if (!storage) return { status: "UNAVAILABLE", problem: "MISSING" };
  try {
    storage.getItem(STORAGE_PROBE_KEY);
    storage.setItem(STORAGE_PROBE_KEY, "1");
  } catch (error) {
    return { status: "UNAVAILABLE", problem: classifyStorageError(error) };
  }
  try {
    storage.removeItem(STORAGE_PROBE_KEY);
  } catch {
    // The write worked; a leftover one-byte probe is harmless.
  }
  return { status: "AVAILABLE" };
}

/** Read-only: never prompts. */
export async function readPersistence(
  navigator: NavigatorLike | undefined,
): Promise<PersistenceState> {
  const persisted = navigator?.storage?.persisted;
  if (typeof persisted !== "function") return "UNSUPPORTED";
  try {
    return (await persisted.call(navigator!.storage))
      ? "GRANTED"
      : "NOT_GRANTED";
  } catch {
    return "UNKNOWN";
  }
}

/**
 * Ask for persistent storage. May show a permission prompt (Firefox), may be
 * decided silently by heuristics (Chromium: engagement, installed app,
 * bookmarks), and on WebKit is decided by its own storage policy. A `true`
 * answer is not a retention guarantee.
 */
export async function requestPersistence(
  navigator: NavigatorLike | undefined,
): Promise<PersistenceState> {
  const persist = navigator?.storage?.persist;
  if (typeof persist !== "function") return "UNSUPPORTED";
  try {
    return (await persist.call(navigator!.storage)) ? "GRANTED" : "NOT_GRANTED";
  } catch {
    return "UNKNOWN";
  }
}

/**
 * True only when the Permissions API positively reports "denied" for
 * persistent storage (the user said no to a prompt). Missing API, unknown
 * permission name (WebKit) or an error all mean "not known to be denied".
 */
export async function persistenceDenied(
  navigator: NavigatorLike | undefined,
): Promise<boolean> {
  const query = navigator?.permissions?.query;
  if (typeof query !== "function") return false;
  try {
    const status = await query.call(navigator!.permissions, {
      name: "persistent-storage",
    });
    return status.state === "denied";
  } catch {
    return false;
  }
}

export async function readEstimate(
  navigator: NavigatorLike | undefined,
): Promise<QuotaEstimate | null> {
  const estimate = navigator?.storage?.estimate;
  if (typeof estimate !== "function") return null;
  try {
    const { usage, quota } = await estimate.call(navigator!.storage);
    if (
      typeof usage !== "number" ||
      typeof quota !== "number" ||
      !Number.isFinite(usage) ||
      !Number.isFinite(quota) ||
      quota <= 0
    ) {
      return null;
    }
    return { usage, quota, ratio: usage / quota };
  } catch {
    return null;
  }
}

/** Approximate UTF-16 size of everything this origin keeps in localStorage. */
export function measureLocalStorage(
  getStorage: () => StorageLike | null | undefined,
): number | null {
  try {
    const storage = getStorage();
    if (!storage) return null;
    let units = 0;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key === null) continue;
      units += key.length + (storage.getItem(key)?.length ?? 0);
    }
    return units * 2;
  } catch {
    return null;
  }
}

export function isNearQuota(
  estimate: QuotaEstimate | null,
  localStorageBytes: number | null,
): boolean {
  return (
    (estimate !== null && estimate.ratio >= NEAR_QUOTA_RATIO) ||
    (localStorageBytes !== null &&
      localStorageBytes >= LOCAL_STORAGE_BUDGET_BYTES * NEAR_QUOTA_RATIO)
  );
}

/**
 * Installed (Home Screen / standalone) or a browser tab. Used only to tailor
 * guidance: whether a Home Screen web app shares storage with the browser
 * tab differs by platform and version, so nothing depends on it.
 */
export function detectDisplayMode(
  matchMedia: ((query: string) => { matches: boolean }) | undefined,
  navigator: NavigatorLike | undefined,
): DisplayMode {
  if (navigator?.standalone === true) return "STANDALONE";
  if (typeof matchMedia !== "function") return "UNKNOWN";
  try {
    return matchMedia("(display-mode: standalone)").matches ||
      matchMedia("(display-mode: fullscreen)").matches
      ? "STANDALONE"
      : "BROWSER";
  } catch {
    return "UNKNOWN";
  }
}

export type StorageEnvironment = {
  navigator?: NavigatorLike;
  getLocalStorage: () => StorageLike | null | undefined;
  matchMedia?: (query: string) => { matches: boolean };
};

/** One full read of every signal. Never prompts, never throws. */
export async function inspectStorage(
  env: StorageEnvironment,
): Promise<StorageHealth> {
  const availability = probeLocalStorage(env.getLocalStorage);
  const [persistence, estimate] = await Promise.all([
    readPersistence(env.navigator),
    readEstimate(env.navigator),
  ]);
  const localStorageBytes =
    availability.status === "AVAILABLE"
      ? measureLocalStorage(env.getLocalStorage)
      : null;
  return {
    availability,
    persistence,
    estimate,
    localStorageBytes,
    nearQuota: isNearQuota(estimate, localStorageBytes),
    displayMode: detectDisplayMode(env.matchMedia, env.navigator),
  };
}
