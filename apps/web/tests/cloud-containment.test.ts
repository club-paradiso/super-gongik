// SG-PRIV-01 / SG-SYNC-01 / SG-SYNC-02 containment (OPERATION LIBERATION 02-A).
// Credentials alone must not turn cloud sync on. With credentials but without
// NEXT_PUBLIC_CLOUD_SYNC=enabled the controller is RESTRICTED: people can sign
// in to see, download or delete what is in the cloud and to delete their
// account, but nothing is uploaded or synced, automatically or manually, and
// nothing local is deleted or dropped.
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
  type KeyValueStorage,
  type MemorySyncServer,
  type ServiceEventDraft,
  type UserData,
} from "@super-gongik/domain";

import {
  CloudAuthError,
  createCloudController,
  type CloudActivation,
  type CloudAuth,
  type CloudSession,
} from "@super-gongik/app-model/sync/cloud-controller";
import { readCloudActivation, showCloudUi } from "../src/lib/sync/cloud-config";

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

let deleteOutcome: "DELETED" | "NETWORK" | "SERVER" = "DELETED";
let deleteCalls = 0;

function fakeAuth(server: MemorySyncServer, initial: CloudSession | null) {
  let session = initial;
  const auth: CloudAuth = {
    async deleteAccount() {
      deleteCalls += 1;
      if (deleteOutcome === "DELETED") session = null;
      return deleteOutcome;
    },
    getSession: async () => session,
    onChange: () => () => undefined,
    async sendCode(email) {
      if (email !== "a@example.test") throw new CloudAuthError("INVALID_EMAIL");
    },
    async verifyCode(email, code) {
      if (code !== "123456") throw new CloudAuthError("INVALID_CODE");
      session = { userId: "user-a", email };
      return session;
    },
    async signOut() {
      session = null;
    },
    transport: (userId) => server.transport(userId),
  };
  return auth;
}

function setup(options: {
  activation: CloudActivation;
  server: MemorySyncServer;
  storage: KeyValueStorage;
  session?: CloudSession | null;
}) {
  let n = 0;
  const createId = () => `id-${options.activation}-${++n}`;
  const store = createUserDataStore({
    repository: createUserDataRepository(options.storage, {
      now: () => new Date().toISOString(),
      createId,
    }),
    createId,
  });
  const timers: Array<() => void> = [];
  const controller = createCloudController({
    configured: true,
    activation: options.activation,
    hasStoredSession: () => Boolean(options.session),
    loadAuth: async () => fakeAuth(options.server, options.session ?? null),
    store,
    storage: options.storage,
    setTimer: (callback) => timers.push(callback),
    clearTimer: () => undefined,
  });
  return { store, controller, timers };
}

const A = { userId: "user-a", email: "a@example.test" };

/** Sync traffic (pull/push) recorded by the in-memory server. */
const syncCalls = (server: MemorySyncServer) =>
  server.calls.filter((call) => call.op === "push" || call.op === "pull");

/** An account that synced before containment: cloud rows + local checkpoint. */
async function previouslySynced() {
  const server = createMemorySyncServer();
  const storage = createMemoryStorage({
    [STORAGE_KEYS.current]: JSON.stringify(seed("profile-a")),
  });
  const before = setup({ activation: "ENABLED", server, storage, session: A });
  await before.store.load();
  await before.controller.start();
  await before.controller.enable(await before.controller.previewEnable());
  await before.store.run((data, ctx) =>
    createServiceEvent(data, leave("2026-09-01"), ctx),
  );
  await before.controller.syncNow();
  await before.controller.uploadBackup(
    before.controller.getState().accountSession!,
  );
  await before.controller.signOut();
  return { server, storage };
}

describe("readCloudActivation", () => {
  const creds = {
    NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "public",
  };
  it("is RESTRICTED when credentials exist and the switch is not set", () => {
    expect(readCloudActivation(creds)).toBe("RESTRICTED");
    expect(readCloudActivation({ ...creds, NEXT_PUBLIC_CLOUD_SYNC: "" })).toBe(
      "RESTRICTED",
    );
    expect(
      readCloudActivation({ ...creds, NEXT_PUBLIC_CLOUD_SYNC: "yes" }),
    ).toBe("RESTRICTED");
  });
  it("is ENABLED only with NEXT_PUBLIC_CLOUD_SYNC=enabled", () => {
    expect(
      readCloudActivation({ ...creds, NEXT_PUBLIC_CLOUD_SYNC: "enabled" }),
    ).toBe("ENABLED");
    expect(
      readCloudActivation({ ...creds, NEXT_PUBLIC_CLOUD_SYNC: " Enabled " }),
    ).toBe("ENABLED");
  });
  it("is OFF with NEXT_PUBLIC_CLOUD_SYNC=off or without credentials", () => {
    expect(
      readCloudActivation({ ...creds, NEXT_PUBLIC_CLOUD_SYNC: "off" }),
    ).toBe("OFF");
    expect(readCloudActivation({ NEXT_PUBLIC_CLOUD_SYNC: "enabled" })).toBe(
      "OFF",
    );
    expect(readCloudActivation({})).toBe("OFF");
  });
});

describe("RESTRICTED cloud (containment)", () => {
  it("does not sync or upload for an account that synced before, and keeps everything local", async () => {
    const { server, storage } = await previouslySynced();
    const rowsBefore = JSON.stringify(server.rows("user-a"));
    const checkpointBefore = await storage.getItem(syncStateKey("user-a"));
    expect(checkpointBefore).not.toBeNull();
    server.calls.length = 0;

    const env = setup({
      activation: "RESTRICTED",
      server,
      storage,
      session: A,
    });
    await env.store.load();
    await env.controller.start();
    expect(env.controller.getState()).toMatchObject({
      phase: "SIGNED_IN",
      restricted: true,
    });

    // A local edit, every queued timer, foreground and online hints: no request.
    await env.store.run((data, ctx) =>
      createServiceEvent(data, leave("2026-09-02"), ctx),
    );
    for (const timer of env.timers.splice(0)) timer();
    env.controller.notifyForeground();
    env.controller.notifyOnline();
    for (const timer of env.timers.splice(0)) timer();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(syncCalls(server)).toEqual([]);

    // Manual sync, enabling, uploading and resolving conflicts are refused.
    await env.controller.syncNow();
    const session = env.controller.getState().accountSession!;
    expect(
      await env.controller.enable(await env.controller.previewEnable()),
    ).toEqual({ kind: "SYNC_RESTRICTED" });
    expect(await env.controller.uploadBackup(session)).toEqual({
      kind: "SYNC_RESTRICTED",
    });
    expect(await env.controller.resolveConflicts(session, {})).toEqual({
      kind: "SYNC_RESTRICTED",
    });
    expect(syncCalls(server)).toEqual([]);
    expect(JSON.stringify(server.rows("user-a"))).toBe(rowsBefore);
    expect(await env.controller.listBackups()).toHaveLength(1);

    // Local data and the pending edit are intact; the checkpoint is kept for later.
    const snapshot = env.store.getSnapshot();
    expect(
      snapshot.phase === "READY" &&
        snapshot.data.events.map((event) => event.startDate),
    ).toEqual(["2026-09-01", "2026-09-02"]);
    expect(await storage.getItem(syncStateKey("user-a"))).toBe(
      checkpointBefore,
    );
  });

  it("still lets the account list and download cloud backups and delete cloud data", async () => {
    const { server, storage } = await previouslySynced();
    const env = setup({
      activation: "RESTRICTED",
      server,
      storage,
      session: A,
    });
    await env.store.load();
    await env.controller.start();
    const backups = await env.controller.listBackups();
    expect(backups.length).toBe(1);
    const downloaded = await env.controller.downloadBackup(backups[0]!.id);
    expect(downloaded).toBeTruthy();
    const session = env.controller.getState().accountSession!;
    const deleted = await env.controller.deleteCloudData(session);
    expect(deleted).toMatchObject({ ok: true });
    expect(server.rows("user-a")).toEqual([]);
    // Local records stay after deleting cloud data.
    const snapshot = env.store.getSnapshot();
    expect(snapshot.phase === "READY" && snapshot.data.events).toHaveLength(1);
  });

  it("lets a new account sign in without turning sync on", async () => {
    const server = createMemorySyncServer();
    const storage = createMemoryStorage({
      [STORAGE_KEYS.current]: JSON.stringify(seed("profile-a")),
    });
    const env = setup({
      activation: "RESTRICTED",
      server,
      storage,
      session: null,
    });
    await env.store.load();
    await env.controller.start();
    expect(env.controller.getState()).toMatchObject({
      phase: "GUEST",
      restricted: true,
    });
    await env.controller.sendCode("a@example.test");
    await env.controller.verifyCode("123456");
    expect(env.controller.getState()).toMatchObject({
      phase: "SIGNED_IN",
      restricted: true,
      sync: { phase: "DISABLED" },
    });
    expect(
      await env.controller.enable(await env.controller.previewEnable()),
    ).toEqual({ kind: "SYNC_RESTRICTED" });
    expect(server.rows("user-a")).toEqual([]);
    for (const timer of env.timers.splice(0)) timer();
    expect(syncCalls(server)).toEqual([]);
    expect(await env.controller.listBackups()).toEqual([]);
  });

  it("marks a REPLACE restore for a full resync without syncing now", async () => {
    const { server, storage } = await previouslySynced();
    const env = setup({
      activation: "RESTRICTED",
      server,
      storage,
      session: A,
    });
    await env.store.load();
    await env.controller.start();
    server.calls.length = 0;
    await env.controller.afterRestore("REPLACE");
    for (const timer of env.timers.splice(0)) timer();
    expect(syncCalls(server)).toEqual([]);
  });

  it("ENABLED behaves as before: a local edit is pushed by the scheduler", async () => {
    const server = createMemorySyncServer();
    const storage = createMemoryStorage({
      [STORAGE_KEYS.current]: JSON.stringify(seed("profile-a")),
    });
    const env = setup({ activation: "ENABLED", server, storage, session: A });
    await env.store.load();
    await env.controller.start();
    expect(env.controller.getState().restricted).toBe(false);
    await env.controller.enable(await env.controller.previewEnable());
    await env.store.run((data, ctx) =>
      createServiceEvent(data, leave("2026-09-03"), ctx),
    );
    for (let i = 0; i < 5; i += 1) {
      for (const timer of env.timers.splice(0)) timer();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(
      server.rows("user-a").some((row) => row.collection === "events"),
    ).toBe(true);
  });
});

// SG-PRIV-02 / SG-UX-01 (02A-03): account deletion from the web, allowed even
// while RESTRICTED. Local records always stay; the deleted account's sync
// checkpoint is forgotten; no false success.
describe("account deletion", () => {
  it.each(["RESTRICTED", "ENABLED"] as const)(
    "deletes the account, forgets its checkpoint and keeps local records (%s)",
    async (activation) => {
      deleteOutcome = "DELETED";
      deleteCalls = 0;
      const { server, storage } = await previouslySynced();
      const env = setup({ activation, server, storage, session: A });
      await env.store.load();
      await env.controller.start();
      const session = env.controller.getState().accountSession!;
      expect(await env.controller.deleteAccount(session)).toEqual({
        kind: "DELETED",
      });
      expect(deleteCalls).toBe(1);
      expect(env.controller.getState()).toMatchObject({
        phase: "GUEST",
        accountSession: null,
        sync: null,
        notice: "ACCOUNT_DELETED",
      });
      expect(await storage.getItem(syncStateKey("user-a"))).toBeNull();
      const snapshot = env.store.getSnapshot();
      expect(snapshot.phase === "READY" && snapshot.data.events).toHaveLength(
        1,
      );
    },
  );

  it.each(["NETWORK", "SERVER"] as const)(
    "reports a %s failure and changes nothing",
    async (outcome) => {
      deleteOutcome = outcome;
      const { server, storage } = await previouslySynced();
      const env = setup({
        activation: "RESTRICTED",
        server,
        storage,
        session: A,
      });
      await env.store.load();
      await env.controller.start();
      const checkpoint = await storage.getItem(syncStateKey("user-a"));
      const session = env.controller.getState().accountSession!;
      expect(await env.controller.deleteAccount(session)).toEqual({
        kind: "FAILED",
        reason: outcome,
      });
      expect(env.controller.getState().phase).toBe("SIGNED_IN");
      expect(await storage.getItem(syncStateKey("user-a"))).toBe(checkpoint);
      deleteOutcome = "DELETED";
    },
  );

  it("refuses a confirmation made for another sign-in session", async () => {
    deleteCalls = 0;
    const { server, storage } = await previouslySynced();
    const env = setup({
      activation: "RESTRICTED",
      server,
      storage,
      session: A,
    });
    await env.store.load();
    await env.controller.start();
    expect(await env.controller.deleteAccount("stale-session")).toEqual({
      kind: "ACCOUNT_CHANGED",
    });
    expect(deleteCalls).toBe(0);
  });
});

describe("showCloudUi", () => {
  it("hides sign-in and sync UI unless sync is ENABLED", () => {
    expect(showCloudUi("RESTRICTED", false)).toBe(false);
    expect(showCloudUi("OFF", false)).toBe(false);
    expect(showCloudUi("ENABLED", false)).toBe(true);
  });
  it("keeps the panel for someone already signed in", () => {
    expect(showCloudUi("RESTRICTED", true)).toBe(true);
  });
});
