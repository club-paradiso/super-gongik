import { describe, expect, it } from "vitest";

import {
  LOCAL_STORAGE_BUDGET_BYTES,
  STORAGE_PROBE_KEY,
  classifyStorageError,
  detectDisplayMode,
  inspectStorage,
  isNearQuota,
  measureLocalStorage,
  persistenceDenied,
  probeLocalStorage,
  readEstimate,
  readPersistence,
  requestPersistence,
  type NavigatorLike,
  type StorageLike,
} from "../src/lib/storage-health";
import {
  PERSISTENCE_COPY,
  STORAGE_PROBLEM_COPY,
  storageLimitations,
} from "../src/lib/storage-copy";

function named(name: string, code?: number) {
  return Object.assign(new Error(name), { name, code });
}

function memoryStorage(
  options: { failWrites?: () => Error; initial?: Record<string, string> } = {},
): StorageLike & { values: Map<string, string> } {
  const values = new Map(Object.entries(options.initial ?? {}));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      if (options.failWrites) throw options.failWrites();
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    key: (index) => [...values.keys()][index] ?? null,
    get length() {
      return values.size;
    },
  };
}

describe("classifyStorageError", () => {
  it("recognizes quota errors by standard name, legacy Firefox name and codes", () => {
    expect(classifyStorageError(named("QuotaExceededError", 22))).toBe("QUOTA");
    expect(classifyStorageError(named("NS_ERROR_DOM_QUOTA_REACHED"))).toBe(
      "QUOTA",
    );
    expect(classifyStorageError({ code: 1014 })).toBe("QUOTA");
  });

  it("recognizes SecurityError", () => {
    expect(classifyStorageError(named("SecurityError", 18))).toBe("SECURITY");
  });

  it("follows the adapter's cause and the domain's causeError", () => {
    const adapter = new Error(
      "이 브라우저에서는 기기 저장소를 사용할 수 없어요.",
      {
        cause: named("SecurityError"),
      },
    );
    expect(classifyStorageError(adapter)).toBe("SECURITY");
    const domain = Object.assign(new Error("저장하지 않았어요."), {
      causeError: named("QuotaExceededError"),
    });
    expect(classifyStorageError(domain)).toBe("QUOTA");
    expect(classifyStorageError(new TypeError("x"))).toBe("OTHER");
    expect(classifyStorageError(null)).toBe("OTHER");
  });
});

describe("probeLocalStorage", () => {
  it("is available when a write round-trips, and leaves nothing behind", () => {
    const storage = memoryStorage();
    expect(probeLocalStorage(() => storage)).toEqual({ status: "AVAILABLE" });
    expect(storage.values.has(STORAGE_PROBE_KEY)).toBe(false);
  });

  it("reports SecurityError on access (blocked site data, some private modes)", () => {
    expect(
      probeLocalStorage(() => {
        throw named("SecurityError", 18);
      }),
    ).toEqual({ status: "UNAVAILABLE", problem: "SECURITY" });
  });

  it("reports a zero/full quota that only shows up on write", () => {
    const storage = memoryStorage({
      failWrites: () => named("QuotaExceededError", 22),
    });
    expect(probeLocalStorage(() => storage)).toEqual({
      status: "UNAVAILABLE",
      problem: "QUOTA",
    });
  });

  it("reports a missing localStorage", () => {
    expect(probeLocalStorage(() => null)).toEqual({
      status: "UNAVAILABLE",
      problem: "MISSING",
    });
  });
});

function nav(storage: NavigatorLike["storage"], extra: NavigatorLike = {}) {
  return { storage, ...extra } satisfies NavigatorLike;
}

describe("persistence detection", () => {
  it("is UNSUPPORTED when the Storage API is missing", async () => {
    expect(await readPersistence(undefined)).toBe("UNSUPPORTED");
    expect(await readPersistence({})).toBe("UNSUPPORTED");
    expect(await requestPersistence({ storage: {} })).toBe("UNSUPPORTED");
  });

  it("maps persisted()/persist() answers", async () => {
    expect(await readPersistence(nav({ persisted: async () => true }))).toBe(
      "GRANTED",
    );
    expect(await readPersistence(nav({ persisted: async () => false }))).toBe(
      "NOT_GRANTED",
    );
    expect(await requestPersistence(nav({ persist: async () => true }))).toBe(
      "GRANTED",
    );
    expect(await requestPersistence(nav({ persist: async () => false }))).toBe(
      "NOT_GRANTED",
    );
  });

  it("treats a throwing call as UNKNOWN, never GRANTED", async () => {
    const throwing = nav({
      persisted: async () => {
        throw new Error("x");
      },
      persist: async () => {
        throw new Error("x");
      },
    });
    expect(await readPersistence(throwing)).toBe("UNKNOWN");
    expect(await requestPersistence(throwing)).toBe("UNKNOWN");
  });

  it("calls the methods with the StorageManager as this", async () => {
    const manager = {
      answer: true,
      async persisted(this: { answer: boolean }) {
        return this.answer;
      },
    };
    expect(await readPersistence({ storage: manager })).toBe("GRANTED");
  });

  it("knows a denied permission only from the Permissions API", async () => {
    expect(
      await persistenceDenied({
        permissions: { query: async () => ({ state: "denied" }) },
      }),
    ).toBe(true);
    expect(
      await persistenceDenied({
        permissions: { query: async () => ({ state: "prompt" }) },
      }),
    ).toBe(false);
    // WebKit: unknown permission name throws a TypeError.
    expect(
      await persistenceDenied({
        permissions: {
          query: async () => {
            throw new TypeError("unknown permission");
          },
        },
      }),
    ).toBe(false);
    expect(await persistenceDenied({})).toBe(false);
  });
});

describe("quota", () => {
  it("is null where estimate() is missing, throws, or reports no quota", async () => {
    expect(await readEstimate({})).toBeNull();
    expect(
      await readEstimate(
        nav({
          estimate: async () => {
            throw new Error("x");
          },
        }),
      ),
    ).toBeNull();
    expect(
      await readEstimate(nav({ estimate: async () => ({ usage: 1 }) })),
    ).toBeNull();
    expect(
      await readEstimate(
        nav({ estimate: async () => ({ usage: 1, quota: 0 }) }),
      ),
    ).toBeNull();
  });

  it("flags an origin near its estimated quota", async () => {
    const estimate = await readEstimate(
      nav({ estimate: async () => ({ usage: 85, quota: 100 }) }),
    );
    expect(estimate).toEqual({ usage: 85, quota: 100, ratio: 0.85 });
    expect(isNearQuota(estimate, null)).toBe(true);
    expect(isNearQuota({ usage: 10, quota: 100, ratio: 0.1 }, null)).toBe(
      false,
    );
  });

  it("flags localStorage near its own ~5 MiB cap even when estimate() looks roomy", () => {
    const big = "x".repeat(Math.ceil((LOCAL_STORAGE_BUDGET_BYTES * 0.85) / 2));
    const storage = memoryStorage({ initial: { "super-gongik:data:v2": big } });
    const bytes = measureLocalStorage(() => storage);
    expect(bytes).toBeGreaterThan(LOCAL_STORAGE_BUDGET_BYTES * 0.8);
    expect(
      isNearQuota({ usage: 1_000, quota: 1_000_000_000, ratio: 1e-6 }, bytes),
    ).toBe(true);
    expect(measureLocalStorage(() => memoryStorage())).toBe(0);
    expect(
      measureLocalStorage(() => {
        throw named("SecurityError");
      }),
    ).toBeNull();
  });
});

describe("display mode", () => {
  const media =
    (matching: string[]) =>
    (query: string): { matches: boolean } => ({
      matches: matching.includes(query),
    });

  it("detects a Home Screen web app by display-mode or navigator.standalone", () => {
    expect(detectDisplayMode(media(["(display-mode: standalone)"]), {})).toBe(
      "STANDALONE",
    );
    expect(detectDisplayMode(media([]), { standalone: true })).toBe(
      "STANDALONE",
    );
    expect(detectDisplayMode(media([]), {})).toBe("BROWSER");
    expect(detectDisplayMode(undefined, {})).toBe("UNKNOWN");
  });
});

describe("inspectStorage", () => {
  it("combines every signal without prompting", async () => {
    let persistCalls = 0;
    const health = await inspectStorage({
      navigator: {
        storage: {
          persisted: async () => false,
          persist: async () => {
            persistCalls += 1;
            return true;
          },
          estimate: async () => ({ usage: 10, quota: 100 }),
        },
      },
      getLocalStorage: () => memoryStorage(),
      matchMedia: () => ({ matches: false }),
    });
    expect(persistCalls).toBe(0);
    expect(health).toEqual({
      availability: { status: "AVAILABLE" },
      persistence: "NOT_GRANTED",
      estimate: { usage: 10, quota: 100, ratio: 0.1 },
      localStorageBytes: 0,
      nearQuota: false,
      displayMode: "BROWSER",
    });
  });

  it("reports unavailable storage with everything else unknown", async () => {
    const health = await inspectStorage({
      navigator: {},
      getLocalStorage: () => {
        throw named("SecurityError");
      },
    });
    expect(health.availability).toEqual({
      status: "UNAVAILABLE",
      problem: "SECURITY",
    });
    expect(health.persistence).toBe("UNSUPPORTED");
    expect(health.estimate).toBeNull();
    expect(health.localStorageBytes).toBeNull();
  });
});

describe("storage copy", () => {
  const everything = [
    ...Object.values(PERSISTENCE_COPY),
    ...Object.values(STORAGE_PROBLEM_COPY),
    ...storageLimitations("STANDALONE"),
    ...storageLimitations("BROWSER"),
    ...storageLimitations("UNKNOWN"),
  ];

  it("never promises permanent retention", () => {
    for (const line of everything) {
      expect(line).not.toMatch(/영구|영원|절대|항상 보관|안전하게 보관돼/);
    }
    // Granted persistence is explicitly not a guarantee.
    expect(PERSISTENCE_COPY.GRANTED).toContain("지워질 수 있어요");
  });

  it("uses 해요체 and points at backup files for moving data", () => {
    for (const line of everything) expect(line).toMatch(/요\.$/);
    for (const mode of ["STANDALONE", "BROWSER", "UNKNOWN"] as const) {
      expect(storageLimitations(mode).join(" ")).toContain("백업 파일");
    }
  });
});
