import {
  createUserDataRepository,
  createUserDataStore,
} from "@super-gongik/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SG-DATA-03: the web storage adapter and the persistence request, exercised
 * against fakes of what real browsers do (missing APIs, SecurityError on
 * access, QuotaExceededError on write, persist() declining or throwing).
 */

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Fresh module state per test (the persistence request is once per page). */
async function load() {
  return import("../src/lib/browser-storage");
}

function fakeStorageManager(options: {
  persisted?: boolean | Error;
  persist?: boolean | Error;
}) {
  const calls = { persist: 0, persisted: 0 };
  return {
    calls,
    manager: {
      async persisted() {
        calls.persisted += 1;
        if (options.persisted instanceof Error) throw options.persisted;
        return options.persisted ?? false;
      },
      async persist() {
        calls.persist += 1;
        if (options.persist instanceof Error) throw options.persist;
        return options.persist ?? false;
      },
    },
  };
}

function quotaError() {
  return Object.assign(new Error("The quota has been exceeded."), {
    name: "QuotaExceededError",
    code: 22,
  });
}

function securityError() {
  return Object.assign(new Error("The operation is insecure."), {
    name: "SecurityError",
    code: 18,
  });
}

function mapStorage(options: { failWrites?: () => Error } = {}) {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (options.failWrites) throw options.failWrites();
      values.set(key, value);
    },
    removeItem: (key: string) => values.delete(key),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
}

describe("localStorage adapter when storage is unavailable", () => {
  it("reports a missing localStorage (null) in the app's words, not a TypeError", async () => {
    // Some embedded browsers (DOM storage disabled) expose null here.
    vi.stubGlobal("window", { localStorage: null });
    const { createBrowserStorage } = await load();
    const storage = createBrowserStorage();
    await expect(storage.getItem("k")).rejects.toThrow(
      "이 브라우저에서는 기기 저장소를 사용할 수 없어요.",
    );
    await expect(storage.setItem("k", "v")).rejects.toThrow(
      "이 브라우저에서는 기기 저장소를 사용할 수 없어요.",
    );
  });

  it("reports a SecurityError on access (blocked site data) and keeps the cause", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw securityError();
      },
    });
    const { createBrowserStorage } = await load();
    const error = (await createBrowserStorage()
      .getItem("k")
      .then(
        () => null,
        (caught: unknown) => caught,
      )) as Error & { cause?: unknown };
    expect(error.message).toBe(
      "이 브라우저에서는 기기 저장소를 사용할 수 없어요.",
    );
    expect((error.cause as Error).name).toBe("SecurityError");
  });

  it("opens the app read-only with a visible reason when storage is blocked at startup", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw securityError();
      },
    });
    const { createBrowserStorage } = await load();
    let id = 0;
    const store = createUserDataStore({
      repository: createUserDataRepository(createBrowserStorage(), {
        now: () => "2026-11-30T00:00:00.000Z",
        createId: () => `id-${(id += 1)}`,
      }),
      createId: () => `id-${(id += 1)}`,
    });
    await store.load();
    const snapshot = store.getSnapshot();
    expect(snapshot.phase).toBe("READY");
    if (snapshot.phase !== "READY") return;
    expect(snapshot.readOnly).toBe(true);
    expect(snapshot.lastError).toContain("기기 저장소를 열 수 없어요");
  });
});

describe("a failed write is never reported as success", () => {
  for (const [label, failure] of [
    ["QuotaExceededError", quotaError],
    ["SecurityError", securityError],
  ] as const) {
    it(`surfaces ${label} on setItem as an error result and a visible lastError`, async () => {
      const backing = mapStorage({ failWrites: failure });
      vi.stubGlobal("window", { localStorage: backing });
      const { createBrowserStorage } = await load();
      let id = 0;
      const store = createUserDataStore({
        repository: createUserDataRepository(createBrowserStorage(), {
          now: () => "2026-11-30T00:00:00.000Z",
          createId: () => `id-${(id += 1)}`,
        }),
        createId: () => `id-${(id += 1)}`,
      });
      await store.load();
      const result = await store.run((data) => ({
        ok: true as const,
        value: undefined,
        data: { ...data, deviceId: "changed" },
      }));
      expect(result.ok).toBe(false);
      const snapshot = store.getSnapshot();
      if (snapshot.phase !== "READY") throw new Error("not ready");
      expect(snapshot.lastError).toBeTruthy();
      // The published document is still the one on disk (nothing changed).
      expect(snapshot.data.deviceId).not.toBe("changed");
      expect(backing.values.size).toBe(0);
    });
  }
});

describe("persistent storage request", () => {
  it("returns without throwing where the Storage API is missing", async () => {
    vi.stubGlobal("navigator", {});
    const { requestPersistentStorage } = await load();
    await expect(requestPersistentStorage()).resolves.toBe("UNSUPPORTED");
  });

  it("does not ask again once the origin is already persisted", async () => {
    const fake = fakeStorageManager({ persisted: true });
    vi.stubGlobal("navigator", { storage: fake.manager });
    const { requestPersistentStorage } = await load();
    await expect(requestPersistentStorage()).resolves.toBe("GRANTED");
    expect(fake.calls.persist).toBe(0);
  });

  it("asks automatically at most once per page, however often it is called", async () => {
    // Before the fix the hook called this on every snapshot (every write),
    // which can re-prompt in browsers that show a permission prompt.
    const fake = fakeStorageManager({ persisted: false, persist: false });
    vi.stubGlobal("navigator", { storage: fake.manager });
    const { requestPersistentStorage } = await load();
    await requestPersistentStorage();
    await requestPersistentStorage();
    await requestPersistentStorage();
    expect(fake.calls.persist).toBe(1);
  });

  it("does not ask automatically after the user denied the permission", async () => {
    const fake = fakeStorageManager({ persisted: false, persist: false });
    vi.stubGlobal("navigator", {
      storage: fake.manager,
      permissions: {
        query: async () => ({ state: "denied" }),
      },
    });
    const { requestPersistentStorage } = await load();
    const state = await requestPersistentStorage();
    expect(fake.calls.persist).toBe(0);
    expect(state).toBe("NOT_GRANTED");
  });

  it("asks again on an explicit user action", async () => {
    const fake = fakeStorageManager({ persisted: false, persist: true });
    vi.stubGlobal("navigator", { storage: fake.manager });
    const { requestPersistentStorage } = await load();
    await requestPersistentStorage();
    await expect(
      requestPersistentStorage({ userInitiated: true }),
    ).resolves.toBe("GRANTED");
    expect(fake.calls.persist).toBe(2);
  });

  it("treats a throwing persist() as unknown, never as granted", async () => {
    const fake = fakeStorageManager({
      persisted: false,
      persist: new Error("boom"),
    });
    vi.stubGlobal("navigator", { storage: fake.manager });
    const { requestPersistentStorage } = await load();
    await expect(requestPersistentStorage()).resolves.toBe("UNKNOWN");
  });
});
