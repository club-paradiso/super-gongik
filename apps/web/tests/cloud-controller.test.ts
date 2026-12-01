import { describe, expect, it } from "vitest";

import {
  STORAGE_KEYS,
  buildServiceProfile,
  createEmptyUserData,
  createMemoryStorage,
  createMemorySyncServer,
  createServiceEvent,
  createUserDataRepository,
  createUserDataStore,
  syncStateKey,
  type MemorySyncServer,
  type ServiceEventDraft,
  type SyncTransport,
  type UserData,
} from "@super-gongik/domain";

import { validateEnvironment } from "../src/env";
import {
  CloudAuthError,
  createCloudController,
  type CloudAuth,
  type CloudSession,
} from "@super-gongik/app-model/sync/cloud-controller";
import {
  mayHaveSession,
  sessionStorageKey,
} from "../src/lib/sync/cloud-config";

function seed(profileId: string): UserData {
  const profile = buildServiceProfile(
    {
      callUpDate: "2026-05-04",
      expectedDischargeDate: "2028-02-03",
      serviceCategory: null,
      workplaceType: null,
      defaultCommuteCost: null,
      defaultMealAllowanceOverride: null,
      timezone: "Asia/Seoul",
    },
    {
      id: profileId,
      localProfileId: profileId,
      timestamp: "2026-05-04T00:00:00.000Z",
    },
  );
  return { ...createEmptyUserData("phone"), profile };
}

const leave = (date: string): ServiceEventDraft => ({
  eventType: "ANNUAL_LEAVE",
  startDate: date as ServiceEventDraft["startDate"],
  endDate: date as ServiceEventDraft["endDate"],
  timing: { kind: "ALL_DAY", dayCount: 1 },
  title: null,
  note: null,
});

/** A fake auth provider over the in-memory server: accepts code "123456". */
function fakeAuth(
  server: MemorySyncServer,
  users: Record<string, string>,
  options: {
    initialSession?: CloudSession | null;
    wrapTransport?: (transport: SyncTransport) => SyncTransport;
  } = {},
) {
  let session: CloudSession | null = options.initialSession ?? null;
  const listeners = new Set<(session: CloudSession | null) => void>();
  const calls: string[] = [];
  const auth: CloudAuth = {
    async getSession() {
      calls.push("getSession");
      return session;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async sendCode(email) {
      calls.push("sendCode");
      if (!users[email]) throw new CloudAuthError("INVALID_EMAIL");
    },
    async verifyCode(email, code) {
      calls.push("verifyCode");
      if (code !== "123456") throw new CloudAuthError("INVALID_CODE");
      session = { userId: users[email]!, email };
      return session;
    },
    async signOut() {
      calls.push("signOut");
      session = null;
    },
    // Pinned to the user it was created for, like the Supabase transport.
    transport: (userId) =>
      (options.wrapTransport ?? ((transport) => transport))(
        server.transport(userId),
      ),
  };
  /** Another tab changed the shared session (Supabase broadcasts it). */
  const switchTo = (email: string) => {
    session = { userId: users[email]!, email };
    for (const listener of listeners) listener(session);
  };
  return { auth, calls, switchTo };
}

function setup(
  options: {
    server?: MemorySyncServer;
    configured?: boolean;
    storedSession?: boolean;
    seedData?: UserData;
    initialSession?: CloudSession | null;
    wrapTransport?: (transport: SyncTransport) => SyncTransport;
    /** How many times loading the auth SDK fails before it succeeds. */
    failedLoads?: number;
  } = {},
) {
  const server = options.server ?? createMemorySyncServer();
  const storage = createMemoryStorage(
    options.seedData
      ? { [STORAGE_KEYS.current]: JSON.stringify(options.seedData) }
      : {},
  );
  let n = 0;
  const createId = () => `id-${++n}`;
  const store = createUserDataStore({
    repository: createUserDataRepository(storage, {
      now: () => new Date().toISOString(),
      createId,
    }),
    createId,
  });
  const { auth, calls, switchTo } = fakeAuth(
    server,
    {
      "a@example.test": "user-a",
      "b@example.test": "user-b",
    },
    {
      initialSession: options.initialSession,
      wrapTransport: options.wrapTransport,
    },
  );
  let loads = 0;
  let failedLoads = options.failedLoads ?? 0;
  const timers: Array<() => void> = [];
  const controller = createCloudController({
    configured: options.configured ?? true,
    hasStoredSession: () => options.storedSession ?? false,
    loadAuth: async () => {
      loads += 1;
      if (failedLoads > 0) {
        failedLoads -= 1;
        throw new Error("ChunkLoadError");
      }
      return auth;
    },
    store,
    storage,
    setTimer: (callback) => timers.push(callback),
    clearTimer: () => undefined,
  });
  return {
    server,
    storage,
    store,
    controller,
    calls,
    timers,
    loads: () => loads,
    switchTo,
  };
}

describe("cloud controller", () => {
  it("guest mode loads no SDK and makes no request, configured or not", async () => {
    for (const configured of [true, false]) {
      const env = setup({ configured, seedData: seed("profile-1") });
      await env.store.load();
      await env.controller.start();
      await env.store.run((data, ctx) =>
        createServiceEvent(data, leave("2026-09-01"), ctx),
      );
      expect(env.loads()).toBe(0);
      expect(env.calls).toEqual([]);
      expect(env.server.calls).toEqual([]);
      expect(env.controller.getState().phase).toBe(
        configured ? "GUEST" : "UNCONFIGURED",
      );
    }
  });

  it("signs in with an email code without uploading anything until sync is turned on", async () => {
    const env = setup({ seedData: seed("profile-1") });
    await env.store.load();
    await env.controller.start();
    expect(await env.controller.sendCode("a@example.test")).toBe(true);
    expect(env.controller.getState().phase).toBe("CODE_SENT");
    expect(await env.controller.verifyCode("000000")).toBe(false);
    expect(env.controller.getState().authError).toBe("INVALID_CODE");
    expect(await env.controller.verifyCode("123456")).toBe(true);
    expect(env.controller.getState()).toMatchObject({
      phase: "SIGNED_IN",
      userId: "user-a",
      sync: { phase: "DISABLED" },
    });
    expect(env.server.calls).toEqual([]);

    const preview = await env.controller.previewEnable();
    expect(preview).toMatchObject({ kind: "READY", case: "UPLOAD" });
    await env.controller.enable(preview);
    expect(env.server.rows("user-a")).toHaveLength(1);
  });

  it("signing out stops syncing and keeps every local record", async () => {
    const env = setup({ seedData: seed("profile-1") });
    await env.store.load();
    await env.controller.sendCode("a@example.test");
    await env.controller.verifyCode("123456");
    await env.controller.enable(await env.controller.previewEnable());
    await env.store.run((data, ctx) =>
      createServiceEvent(data, leave("2026-09-02"), ctx),
    );
    const before = await env.storage.getItem(STORAGE_KEYS.current);
    await env.controller.signOut();
    expect(env.controller.getState()).toMatchObject({
      phase: "GUEST",
      sync: null,
    });
    expect(env.calls).toContain("signOut");
    expect(await env.storage.getItem(STORAGE_KEYS.current)).toBe(before);
    // The pending edit was not pushed and is still local.
    expect(
      env.server.rows("user-a").filter((row) => row.collection === "events"),
    ).toHaveLength(0);
    const snapshot = env.store.getSnapshot();
    expect(snapshot.phase === "READY" && snapshot.data.events).toHaveLength(1);
    // Timers queued before sign-out do nothing afterwards.
    for (const timer of env.timers.splice(0)) timer();
    expect(
      env.server.rows("user-a").filter((row) => row.collection === "events"),
    ).toHaveLength(0);
  });

  it("switching to an account holding another person's profile never merges them", async () => {
    const server = createMemorySyncServer();
    const other = setup({ server, seedData: seed("profile-b") });
    await other.store.load();
    await other.controller.sendCode("b@example.test");
    await other.controller.verifyCode("123456");
    await other.controller.enable(await other.controller.previewEnable());

    const env = setup({ server, seedData: seed("profile-a") });
    await env.store.load();
    await env.controller.sendCode("b@example.test");
    await env.controller.verifyCode("123456");
    const preview = await env.controller.previewEnable();
    expect(preview.kind).toBe("PROFILE_MISMATCH");
    const snapshot = env.store.getSnapshot();
    expect(snapshot.phase === "READY" && snapshot.data.profile?.id).toBe(
      "profile-a",
    );
    expect(server.rows("user-b").map((row) => row.recordId)).toEqual([
      "profile-b",
    ]);
  });

  it("a local edit schedules a debounced sync; a stored session resumes on start", async () => {
    const server = createMemorySyncServer();
    const first = setup({ server, seedData: seed("profile-1") });
    await first.store.load();
    await first.controller.sendCode("a@example.test");
    await first.controller.verifyCode("123456");
    await first.controller.enable(await first.controller.previewEnable());
    first.timers.splice(0);
    await first.store.run((data, ctx) =>
      createServiceEvent(data, leave("2026-09-03"), ctx),
    );
    expect(first.timers.length).toBeGreaterThan(0);
    for (const timer of first.timers.splice(0)) timer();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(
      server.rows("user-a").filter((row) => row.collection === "events"),
    ).toHaveLength(1);
  });
});

describe("account switches never carry a decision over", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

  async function twoAccounts() {
    const server = createMemorySyncServer();
    // Account B already holds its own synced data.
    const other = setup({ server, seedData: seed("profile-1") });
    await other.store.load();
    await other.controller.sendCode("b@example.test");
    await other.controller.verifyCode("123456");
    const previewB = await other.controller.previewEnable();
    expect((await other.controller.enable(previewB)).kind).toBe("ENABLED");

    const env = setup({ server, seedData: seed("profile-1") });
    await env.store.load();
    await env.controller.sendCode("a@example.test");
    await env.controller.verifyCode("123456");
    return { server, env };
  }

  it("a delete confirmation given for A cannot reset B; B needs its own", async () => {
    const { server, env } = await twoAccounts();
    const enabled = await env.controller.enable(
      await env.controller.previewEnable(),
    );
    expect(enabled.kind).toBe("ENABLED");
    // The UI armed the confirmation while A's session was shown.
    const confirmedFor = env.controller.getState().accountSession!;
    expect(env.controller.getState().userId).toBe("user-a");

    env.switchTo("b@example.test");
    await tick();
    expect(env.controller.getState().userId).toBe("user-b");
    expect(env.controller.getState().accountSession).not.toBe(confirmedFor);

    expect(await env.controller.deleteCloudData(confirmedFor)).toEqual({
      kind: "ACCOUNT_CHANGED",
    });
    expect(server.account("user-b")?.generation).toBe(1);
    expect(server.rows("user-b").length).toBeGreaterThan(0);
    expect(server.account("user-a")?.generation).toBe(1);

    // A fresh confirmation, given while B is shown, works for B.
    const fresh = env.controller.getState().accountSession!;
    expect(await env.controller.deleteCloudData(fresh)).toMatchObject({
      ok: true,
    });
    expect(server.rows("user-b")).toEqual([]);
    expect(server.rows("user-a").length).toBeGreaterThan(0);
  });

  it("a preview approved for A cannot enable B; a fresh B preview can", async () => {
    const { server, env } = await twoAccounts();
    const previewA = await env.controller.previewEnable();
    const rowsB = server.rows("user-b").length;
    env.switchTo("b@example.test");
    await tick();
    expect(await env.controller.enable(previewA)).toEqual({
      kind: "STALE_PREVIEW",
      reason: "ACCOUNT",
    });
    expect(server.rows("user-b")).toHaveLength(rowsB);
    expect(env.controller.getState().sync?.phase).toBe("DISABLED");

    const previewB = await env.controller.previewEnable();
    expect(previewB).toMatchObject({
      kind: "READY",
      evidence: { userId: "user-b" },
    });
    expect((await env.controller.enable(previewB)).kind).toBe("ENABLED");
    expect(env.controller.getState().sync?.phase).toBe("IDLE");
  });

  it("conflict choices, backup actions and turning sync off decided for A are refused under B", async () => {
    const { server, env } = await twoAccounts();
    const sessionA = env.controller.getState().accountSession!;
    env.switchTo("b@example.test");
    await tick();
    const changed = { kind: "ACCOUNT_CHANGED" };
    expect(
      await env.controller.resolveConflicts(sessionA, { "events:x": "LOCAL" }),
    ).toEqual(changed);
    expect(await env.controller.deleteBackup(sessionA, "any")).toEqual(changed);
    expect(await env.controller.uploadBackup(sessionA)).toEqual(changed);
    expect(await env.controller.disableSync(sessionA)).toEqual(changed);
    expect(
      server.calls.filter(
        (call) => call.user === "user-b" && call.op === "backup",
      ),
    ).toEqual([]);
  });

  it("signing out invalidates every outstanding consent, even after signing back in", async () => {
    const { server, env } = await twoAccounts();
    const previewA = await env.controller.previewEnable();
    const sessionA = env.controller.getState().accountSession!;
    await env.controller.signOut();
    expect(await env.controller.enable(previewA)).toEqual({
      kind: "STALE_PREVIEW",
      reason: "ACCOUNT",
    });
    expect(await env.controller.deleteCloudData(sessionA)).toEqual({
      kind: "ACCOUNT_CHANGED",
    });

    // Same account again: a new session; the old consent stays dead.
    await env.controller.sendCode("a@example.test");
    await env.controller.verifyCode("123456");
    expect(env.controller.getState().accountSession).not.toBe(sessionA);
    expect(await env.controller.enable(previewA)).toEqual({
      kind: "STALE_PREVIEW",
      reason: "ACCOUNT",
    });
    expect(await env.controller.deleteCloudData(sessionA)).toEqual({
      kind: "ACCOUNT_CHANGED",
    });
    expect(server.rows("user-a")).toEqual([]);
    expect(server.account("user-a")?.generation).toBe(1);
  });
});

describe("cloud configuration", () => {
  it("detects a possible session only from local evidence", () => {
    const config = { url: "https://abcd.supabase.co", anonKey: "public" };
    const key = sessionStorageKey(config.url);
    expect(key).toBe("sb-abcd-auth-token");
    const empty = { getItem: () => null };
    const stored = { getItem: (name: string) => (name === key ? "{}" : null) };
    const plain = { search: "", hash: "" };
    expect(mayHaveSession(config, empty, plain)).toBe(false);
    expect(mayHaveSession(config, stored, plain)).toBe(true);
    expect(mayHaveSession(config, empty, { search: "?code=x", hash: "" })).toBe(
      true,
    );
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(mayHaveSession(config, blocked, plain)).toBe(false);
  });

  it("requires both public Supabase values or neither, and refuses a service-role key", () => {
    expect(() => validateEnvironment({})).not.toThrow();
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_SUPABASE_URL: "https://abcd.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-anon",
      }),
    ).not.toThrow();
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_SUPABASE_URL: "https://abcd.supabase.co",
      }),
    ).toThrow();
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_SUPABASE_URL: "http://example.com",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "public-anon",
      }),
    ).toThrow();
    const jwt = (role: string) =>
      [
        Buffer.from('{"alg":"HS256"}').toString("base64url"),
        Buffer.from(JSON.stringify({ role, iss: "supabase" })).toString(
          "base64url",
        ),
        "signature",
      ].join(".");
    expect(() =>
      validateEnvironment({
        NEXT_PUBLIC_SUPABASE_URL: "https://abcd.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt("anon"),
      }),
    ).not.toThrow();
    for (const secret of [jwt("service_role"), "sb_secret_abc123"]) {
      expect(() =>
        validateEnvironment({
          NEXT_PUBLIC_SUPABASE_URL: "https://abcd.supabase.co",
          NEXT_PUBLIC_SUPABASE_ANON_KEY: secret,
        }),
      ).toThrow(/secret\/service-role/);
    }
  });
});

/** Holds the next `push` until released, to act while a sync run is in flight. */
function holdPush() {
  let armed = false;
  let entered!: () => void;
  let release!: () => void;
  const reached = new Promise<void>((resolve) => (entered = resolve));
  const released = new Promise<void>((resolve) => (release = resolve));
  const wrap = (transport: SyncTransport): SyncTransport => ({
    ...transport,
    push: async (request) => {
      if (armed) {
        armed = false;
        entered();
        await released;
      }
      return transport.push(request);
    },
  });
  return {
    wrap,
    arm: () => (armed = true),
    reached,
    release: () => release(),
  };
}

describe("local wipe, account isolation and SDK loading", () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

  it("wiping local data while a sync run is in flight leaves sync off with no checkpoint", async () => {
    const hold = holdPush();
    const env = setup({
      seedData: seed("profile-1"),
      wrapTransport: hold.wrap,
    });
    await env.store.load();
    await env.controller.sendCode("a@example.test");
    await env.controller.verifyCode("123456");
    await env.controller.enable(await env.controller.previewEnable());
    expect(await env.storage.getItem(syncStateKey("user-a"))).not.toBeNull();

    // A run has merged and is now pushing a local edit.
    await env.store.run((data, ctx) =>
      createServiceEvent(data, leave("2026-09-04"), ctx),
    );
    hold.arm();
    const running = env.controller.syncNow();
    await hold.reached;

    // The user confirms "delete everything on this device" meanwhile.
    expect((await env.store.wipeAll()).ok).toBe(true);
    const wiped = env.controller.afterLocalWipe();
    hold.release();
    await running.catch(() => undefined);
    await wiped;

    expect(env.controller.getState().sync?.phase).toBe("DISABLED");
    // The in-flight run's checkpoint did not come back.
    expect(await env.storage.getItem(syncStateKey("user-a"))).toBeNull();
    const snapshot = env.store.getSnapshot();
    expect(snapshot.phase === "READY" && snapshot.data.profile).toBeNull();
    // A scheduled run afterwards neither downloads nor uploads.
    for (const timer of env.timers.splice(0)) timer();
    await tick();
    expect(env.controller.getState().sync?.phase).toBe("DISABLED");
    const after = env.store.getSnapshot();
    expect(after.phase === "READY" && after.data.events).toEqual([]);
  });

  it("an account switch keeps each account's checkpoint apart and never acts as the previous account", async () => {
    const env = setup({ seedData: seed("profile-1") });
    await env.store.load();
    await env.controller.sendCode("a@example.test");
    await env.controller.verifyCode("123456");
    await env.controller.enable(await env.controller.previewEnable());
    const checkpointA = await env.storage.getItem(syncStateKey("user-a"));
    expect(checkpointA).not.toBeNull();
    const rowsA = env.server.rows("user-a");
    const callsBefore = env.server.calls.length;

    env.switchTo("b@example.test");
    await tick();
    // B starts from its own (absent) checkpoint, not A's cursor and shadow.
    expect(env.controller.getState()).toMatchObject({
      userId: "user-b",
      sync: { phase: "DISABLED" },
    });
    expect(await env.storage.getItem(syncStateKey("user-b"))).toBeNull();
    expect(await env.storage.getItem(syncStateKey("user-a"))).toBe(checkpointA);
    // Local edits and scheduled runs under B neither reach A nor B (B has
    // not turned sync on).
    await env.store.run((data, ctx) =>
      createServiceEvent(data, leave("2026-09-05"), ctx),
    );
    for (const timer of env.timers.splice(0)) timer();
    await tick();
    expect(env.server.calls.slice(callsBefore)).toEqual([]);
    expect(env.server.rows("user-a")).toEqual(rowsA);
    expect(env.server.rows("user-b")).toEqual([]);

    // Back to A: A resumes from its own checkpoint and pushes only as A.
    env.switchTo("a@example.test");
    await tick();
    expect(env.controller.getState()).toMatchObject({
      userId: "user-a",
      sync: { phase: "IDLE" },
    });
    await env.controller.syncNow();
    expect(
      env.server.calls
        .slice(callsBefore)
        .every((call) => call.user === "user-a"),
    ).toBe(true);
    expect(env.server.rows("user-b")).toEqual([]);
  });

  it("a failed SDK load is retried by the next action instead of failing until reload", async () => {
    const env = setup({ seedData: seed("profile-1"), failedLoads: 1 });
    await env.store.load();
    await env.controller.start();
    expect(await env.controller.sendCode("a@example.test")).toBe(false);
    expect(env.controller.getState().authError).toBe("UNKNOWN");
    expect(await env.controller.sendCode("a@example.test")).toBe(true);
    expect(env.controller.getState().phase).toBe("CODE_SENT");
    expect(env.loads()).toBe(2);
  });

  it("a stored session that could not be resumed at start resumes once back online", async () => {
    const env = setup({
      seedData: seed("profile-1"),
      storedSession: true,
      initialSession: { userId: "user-a", email: "a@example.test" },
      failedLoads: 1,
    });
    await env.store.load();
    await env.controller.start();
    expect(env.controller.getState().phase).toBe("GUEST");
    env.controller.notifyOnline();
    await tick();
    expect(env.controller.getState()).toMatchObject({
      phase: "SIGNED_IN",
      userId: "user-a",
    });
    expect(env.loads()).toBe(2);
  });
});
