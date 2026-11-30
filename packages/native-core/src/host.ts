import type { KeyValueStorage } from "@super-gongik/domain";

/**
 * Functions the native host installs on `globalThis.__sgHost` before the
 * bundle runs. Everything is synchronous: the host executes all JavaScript on
 * one serial queue, so a blocking file read there never touches the main
 * thread, and promises built on top of these calls settle inside the same
 * microtask drain.
 *
 * Errors cannot cross the bridge as exceptions, so writes return `null` on
 * success and a short, content-free error string on failure, and reads
 * return a `NativeReadFailure` object instead of a value.
 */
export type NativeHost = {
  /** The stored text, `null` when nothing is stored, or a read failure. */
  kvGet(key: string): string | null | NativeReadFailure;
  kvSet(key: string, value: string): string | null;
  kvRemove(key: string): string | null;
  kvKeys(): string[] | NativeReadFailure;
  /** `true`/`false`, or an error string when storage itself failed. */
  kvCompareAndSet(
    key: string,
    expected: string | null,
    value: string,
  ): boolean | string;
  /** Cryptographically secure random bytes (SecRandomCopyBytes). */
  randomBytes(count: number): number[];
  /** Diagnostics only. Never pass record content. */
  log(level: "debug" | "info" | "error", message: string): void;
  /**
   * Optional (02-B, SG-SYNC-01): an id unique to this installation that is
   * never copied to another device or restored from a device backup, e.g. a
   * Keychain item with `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`.
   * With it, a document copied from another installation gets a new writer
   * lineage. Return null when it cannot be read; never make one up.
   */
  installationId?(): string | null;
};

declare global {
  var __sgHost: NativeHost | undefined;
}

export function host(): NativeHost {
  const value = globalThis.__sgHost;
  if (!value) throw new Error("Native host is not installed.");
  return value;
}

/**
 * Storage could not be read (unreadable file, bytes that are not UTF-8,
 * a directory that cannot be listed). Distinct from `null`: "nothing stored"
 * makes the repository open an empty document, which an existing user would
 * see as a first launch.
 */
export type NativeReadFailure = { error: string };

function readFailureDetail(value: unknown): string {
  if (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { error?: unknown }).error === "string"
  ) {
    return (value as NativeReadFailure).error;
  }
  return "unexpected host value";
}

export class NativeStorageError extends Error {
  constructor(operation: string, detail: string) {
    super(`${operation} failed: ${detail}`);
    this.name = "NativeStorageError";
  }
}

/**
 * `KeyValueStorage` over the host's file store. Provider obligations from
 * `repository.ts` (atomic replace, throw on failure, exact round trip) are
 * met natively and covered by `SGPersistenceTests`.
 */
export function createNativeStorage(
  native: NativeHost = host(),
): KeyValueStorage {
  return {
    async getItem(key) {
      const result = native.kvGet(key);
      if (typeof result === "string" || result === null) return result;
      // Fail closed: anything but text or null is a failed read, never
      // "nothing stored".
      throw new NativeStorageError("getItem", readFailureDetail(result));
    },
    async setItem(key, value) {
      const error = native.kvSet(key, value);
      if (error !== null) throw new NativeStorageError("setItem", error);
    },
    async removeItem(key) {
      const error = native.kvRemove(key);
      if (error !== null) throw new NativeStorageError("removeItem", error);
    },
    async keys() {
      const result = native.kvKeys();
      if (Array.isArray(result)) return result;
      throw new NativeStorageError("keys", readFailureDetail(result));
    },
    async compareAndSet(key, expected, value) {
      const result = native.kvCompareAndSet(key, expected, value);
      if (typeof result === "string") {
        throw new NativeStorageError("compareAndSet", result);
      }
      return result;
    },
  };
}
