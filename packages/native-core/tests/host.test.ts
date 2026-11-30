import { afterEach, describe, expect, it } from "vitest";

import {
  NativeStorageError,
  createNativeStorage,
  type NativeHost,
} from "../src/host";
import { createNativeRuntime } from "../src/runtime";

const CURRENT = "super-gongik:data:v2";
const QUARANTINE = "super-gongik:quarantine:2026-10-03T00:00:00.000Z";
const READ_FAILURE = { error: "storage unavailable (NSCocoaErrorDomain#257)" };

/**
 * The Swift host's storage functions over a Map, with injectable read
 * failures (the shape `NativeHost.readFailure` returns) and a log of every
 * write attempt.
 */
function fakeHost(
  initial: Record<string, string>,
  fail: { get?: boolean; keys?: boolean } = {},
) {
  const values = new Map(Object.entries(initial));
  const writes: string[] = [];
  const native: NativeHost = {
    kvGet: (key) => (fail.get ? READ_FAILURE : (values.get(key) ?? null)),
    kvSet: (key, value) => {
      writes.push(key);
      values.set(key, value);
      return null;
    },
    kvRemove: (key) => {
      writes.push(key);
      values.delete(key);
      return null;
    },
    kvKeys: () => (fail.keys ? READ_FAILURE : [...values.keys()].sort()),
    kvCompareAndSet: (key, expected, value) => {
      writes.push(key);
      if ((values.get(key) ?? null) !== expected) return false;
      values.set(key, value);
      return true;
    },
    randomBytes: (count) => Array.from({ length: count }, (_, i) => i % 256),
    log: () => undefined,
  };
  return { native, values, writes };
}

const PROFILE = {
  callUpDate: "2026-05-04",
  expectedDischargeDate: "2028-02-03",
  serviceCategory: null,
  workplaceType: null,
  defaultCommuteCost: null,
  defaultMealAllowanceOverride: null,
  timezone: "Asia/Seoul",
};

afterEach(() => {
  globalThis.__sgHost = undefined;
});

describe("native storage adapter: read failures are not missing values", () => {
  it("returns stored text and null for an absent key", async () => {
    const { native } = fakeHost({ [CURRENT]: "text" });
    const storage = createNativeStorage(native);
    await expect(storage.getItem(CURRENT)).resolves.toBe("text");
    await expect(storage.getItem("absent")).resolves.toBeNull();
    await expect(storage.keys?.()).resolves.toEqual([CURRENT]);
  });

  it("rejects getItem when the host reports a failed read", async () => {
    const { native } = fakeHost({ [CURRENT]: "text" }, { get: true });
    const storage = createNativeStorage(native);
    await expect(storage.getItem(CURRENT)).rejects.toBeInstanceOf(
      NativeStorageError,
    );
    await expect(storage.getItem(CURRENT)).rejects.toThrow(
      "getItem failed: storage unavailable",
    );
  });

  it("rejects keys when the host reports a failed listing", async () => {
    const { native } = fakeHost({ [QUARANTINE]: "copy" }, { keys: true });
    await expect(createNativeStorage(native).keys?.()).rejects.toBeInstanceOf(
      NativeStorageError,
    );
  });

  it("fails closed on a value that is neither text nor null", async () => {
    const { native } = fakeHost({});
    native.kvGet = () => undefined as unknown as null;
    native.kvKeys = () => undefined as unknown as string[];
    const storage = createNativeStorage(native);
    await expect(storage.getItem(CURRENT)).rejects.toBeInstanceOf(
      NativeStorageError,
    );
    await expect(storage.keys?.()).rejects.toBeInstanceOf(NativeStorageError);
  });
});

describe("native runtime over a storage that cannot be read", () => {
  it("opens read-only with an error instead of an empty first launch, and never writes", async () => {
    const stored = '{"schemaVersion":3,"documentRevision":7}';
    const host = fakeHost({ [CURRENT]: stored }, { get: true });
    globalThis.__sgHost = host.native;
    const runtime = createNativeRuntime();

    const snapshot = JSON.parse(await runtime.open()) as {
      phase: string;
      notice: unknown;
      readOnly: boolean;
      lastError: string | null;
    };
    expect(snapshot.phase).toBe("READY");
    expect(snapshot.notice).toBeNull();
    expect(snapshot.readOnly).toBe(true);
    expect(snapshot.lastError).toMatch(/기기 저장소를 열 수 없어요/);

    const created = JSON.parse(
      await runtime.run("createProfile", JSON.stringify([PROFILE])),
    ) as { ok: boolean };
    expect(created.ok).toBe(false);
    expect(host.writes).toEqual([]);
    expect(host.values.get(CURRENT)).toBe(stored);
  });

  it("reports a wipe as failed when recovery copies cannot be listed", async () => {
    const host = fakeHost({}, { keys: true });
    globalThis.__sgHost = host.native;
    const runtime = createNativeRuntime();
    await runtime.open();
    const created = JSON.parse(
      await runtime.run("createProfile", JSON.stringify([PROFILE])),
    ) as { ok: boolean };
    expect(created.ok).toBe(true);
    host.values.set(QUARANTINE, "unreadable copy");

    const wiped = JSON.parse(await runtime.wipeAll()) as {
      ok: boolean;
      errors?: { message: string }[];
    };
    expect(wiped.ok).toBe(false);
    expect(wiped.errors?.[0]?.message).toMatch(/복구용 사본을 지우지 못했어요/);
    // The copy is still there, and the user was told so.
    expect(host.values.has(QUARANTINE)).toBe(true);
  });
});
