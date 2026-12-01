import {
  createSyncEngine,
  createSyncScheduler,
  createDocumentOwnerStore,
  createSyncStateStore,
  type ConflictResolution,
  type EnablePreview,
  type EnableResult,
  type UploadBackupResponse,
  type KeyValueStorage,
  type SyncDiagnostic,
  type SyncEngine,
  type SyncScheduler,
  type SyncStatus,
  type SyncTransport,
  type UserDataStore,
  type WriteLock,
} from "@super-gongik/domain";

/**
 * Optional account + cloud sync, wired around the domain sync engine.
 *
 * Guest-first: `start()` does nothing — no SDK import, no request — unless
 * cloud sync is configured for this build AND a session was stored on this
 * device earlier (or the page is returning from a sign-in link). Local writes
 * never wait for any of this.
 *
 * Sign out stops syncing and keeps every local record and the sync
 * checkpoint. Deleting local data and deleting cloud data are separate
 * actions elsewhere.
 */

export type CloudSession = { userId: string; email: string | null };

export type AuthErrorKind =
  "INVALID_EMAIL" | "INVALID_CODE" | "RATE_LIMITED" | "NETWORK" | "UNKNOWN";

/**
 * The signed-in account changed (or signed out) after the user made a
 * choice; nothing was done.
 */
export type AccountChanged = { kind: "ACCOUNT_CHANGED" };
export const ACCOUNT_CHANGED: AccountChanged = { kind: "ACCOUNT_CHANGED" };

export function isAccountChanged(value: unknown): value is AccountChanged {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { kind?: unknown }).kind === "ACCOUNT_CHANGED"
  );
}

export class CloudAuthError extends Error {
  constructor(readonly kind: AuthErrorKind) {
    super(kind);
    this.name = "CloudAuthError";
  }
}

/** Everything the controller needs from an auth provider. */
export type CloudAuth = {
  getSession(): Promise<CloudSession | null>;
  onChange(listener: (session: CloudSession | null) => void): () => void;
  sendCode(email: string): Promise<void>;
  verifyCode(email: string, code: string): Promise<CloudSession>;
  signOut(): Promise<void>;
  /**
   * Delete this account and all of its cloud data on the server
   * (Edge Function `delete-account`). Optional: hosts that delete natively
   * (iOS) leave it out.
   */
  deleteAccount?(): Promise<"DELETED" | "NETWORK" | "SERVER">;
  /** A transport that only ever acts as `userId` (refuses otherwise). */
  transport(userId: string): SyncTransport;
};

export type CloudPhase =
  "UNCONFIGURED" | "GUEST" | "LOADING" | "CODE_SENT" | "SIGNED_IN";

/**
 * ENABLED: sync runs as designed. RESTRICTED (containment, 02-A): sign-in,
 * reading/downloading/deleting cloud data and turning sync off work; enabling,
 * syncing (automatic or manual), conflict resolution and backup upload are
 * refused, and no timer, local edit or connectivity hint starts a run. Local
 * data, pending edits and the checkpoint are kept for when sync is enabled.
 */
export type CloudActivation = "ENABLED" | "RESTRICTED";

/** Returned by actions that would write to the cloud while RESTRICTED. */
export type SyncRestricted = { kind: "SYNC_RESTRICTED" };
const SYNC_RESTRICTED: SyncRestricted = { kind: "SYNC_RESTRICTED" };

export type CloudState = {
  phase: CloudPhase;
  /** True while cloud sync is paused by the build (CloudActivation). */
  restricted: boolean;
  email: string | null;
  userId: string | null;
  /**
   * The current sign-in session (new on every sign-in, account switch or
   * re-sign-in). Account-scoped UI is keyed by it and every account-scoped
   * action names it, so nothing decided in an earlier session can act now.
   */
  accountSession: string | null;
  sync: SyncStatus | null;
  /** Short, user-facing, content-free message for the last auth action. */
  authError: AuthErrorKind | null;
  /** Set after the account was deleted; cleared by the next sign-in. */
  notice: "ACCOUNT_DELETED" | null;
  diagnostics: SyncDiagnostic[];
};

export type CloudControllerOptions = {
  configured: boolean;
  /** Defaults to ENABLED; hosts pass what the build allows. */
  activation?: CloudActivation;
  /** Cheap local check (no network): was a session stored here before? */
  hasStoredSession: () => boolean;
  /** Load the auth provider (dynamic import of the SDK). */
  loadAuth: () => Promise<CloudAuth>;
  store: UserDataStore;
  storage: KeyValueStorage;
  syncLock?: WriteLock;
  setTimer: (callback: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  now?: () => Date;
};

const DIAGNOSTIC_LIMIT = 20;
const FOREGROUND_MIN_INTERVAL_MS = 60_000;

export function createCloudController(options: CloudControllerOptions) {
  const listeners = new Set<() => void>();
  const restricted = (options.activation ?? "ENABLED") === "RESTRICTED";
  let state: CloudState = {
    phase: options.configured ? "GUEST" : "UNCONFIGURED",
    restricted,
    notice: null,
    email: null,
    userId: null,
    accountSession: null,
    sync: null,
    authError: null,
    diagnostics: [],
  };
  let sessions = 0;
  let auth: CloudAuth | null = null;
  let authLoading: Promise<CloudAuth> | null = null;
  let engine: SyncEngine | null = null;
  let scheduler: SyncScheduler | null = null;
  let detach: Array<() => void> = [];
  let lastRevision: number | null = null;
  let lastAttempt = 0;
  let started = false;

  function set(patch: Partial<CloudState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }

  function ensureAuth(): Promise<CloudAuth> {
    // A failed load (offline before the chunk was cached, or a chunk removed
    // by a newer deploy) is not remembered: the next action tries again.
    authLoading ??= options.loadAuth().then(
      (loaded) => {
        auth = loaded;
        loaded.onChange((session) => {
          if (session && session.userId !== state.userId) {
            void attach(session);
          } else if (!session && state.phase === "SIGNED_IN") {
            teardown();
            set({
              phase: "GUEST",
              email: null,
              userId: null,
              accountSession: null,
              sync: null,
            });
          }
        });
        return loaded;
      },
      (error: unknown) => {
        authLoading = null;
        throw error;
      },
    );
    return authLoading;
  }

  function revision() {
    const snapshot = options.store.getSnapshot();
    return snapshot.phase === "READY" ? snapshot.data.documentRevision : null;
  }

  function teardown() {
    scheduler?.stop();
    scheduler = null;
    for (const stop of detach) stop();
    detach = [];
    // Anything still queued for the old account is refused.
    engine?.dispose();
    engine = null;
  }

  async function attach(session: CloudSession) {
    if (!auth) return;
    teardown();
    const created = createSyncEngine({
      userId: session.userId,
      sessionId: `${session.userId}#${++sessions}`,
      store: options.store,
      transport: auth.transport(session.userId),
      state: createSyncStateStore(options.storage, session.userId),
      // Which account the local records belong to (02-B, SG-PRIV-04).
      documentOwner: createDocumentOwnerStore(options.storage),
      now: options.now,
      lock: options.syncLock,
      diagnostics: (event) =>
        set({
          diagnostics: [event, ...state.diagnostics].slice(0, DIAGNOSTIC_LIMIT),
        }),
    });
    engine = created;
    // RESTRICTED: no scheduler at all, so no timer, local edit, foreground or
    // online hint can start a sync run. The engine still records local
    // changes so they are pushed once sync is enabled.
    scheduler = restricted
      ? null
      : createSyncScheduler({
          run: (reason) => {
            lastAttempt = Date.now();
            return created.sync(reason);
          },
          setTimer: options.setTimer,
          clearTimer: options.clearTimer,
        });
    const activeScheduler = scheduler;
    detach.push(
      created.subscribe(() => {
        const sync = created.getStatus();
        set({ sync });
        // A local write that landed while a run was in flight.
        const current = revision();
        if (
          sync.phase !== "SYNCING" &&
          sync.localRevision !== null &&
          current !== null &&
          current > sync.localRevision &&
          current !== lastRevision
        ) {
          lastRevision = current;
          created.notifyLocalChange();
          activeScheduler?.localChange();
        }
      }),
    );
    lastRevision = revision();
    detach.push(
      options.store.subscribe(() => {
        const current = revision();
        if (current === null || current === lastRevision) return;
        lastRevision = current;
        // Changes a sync run commits itself are not local edits.
        if (created.getStatus().phase === "SYNCING") return;
        created.notifyLocalChange();
        activeScheduler?.localChange();
      }),
    );
    set({
      phase: "SIGNED_IN",
      notice: null,
      email: session.email,
      userId: session.userId,
      accountSession: created.sessionId,
      authError: null,
      sync: await created.init(),
    });
    if (activeScheduler && created.getStatus().phase !== "DISABLED") {
      activeScheduler.soon("sign-in");
    }
  }

  async function guard<T>(task: () => Promise<T>): Promise<T | null> {
    try {
      return await task();
    } catch (error) {
      set({
        authError: error instanceof CloudAuthError ? error.kind : "UNKNOWN",
      });
      return null;
    }
  }

  function requireEngine(): SyncEngine {
    if (!engine) throw new Error("Not signed in.");
    return engine;
  }

  /**
   * The engine, only if it still belongs to the account the user decided
   * for. Null after a sign-out or an account switch.
   */
  function forAccount(expectedSession: string): SyncEngine | null {
    if (
      !engine ||
      engine.sessionId !== expectedSession ||
      state.accountSession !== expectedSession
    ) {
      return null;
    }
    return engine;
  }

  /** Called once on app start. Guests: no SDK load, no network. */
  async function start() {
    if (started) return;
    started = true;
    if (!options.configured || !options.hasStoredSession()) return;
    await loadStoredSession();
  }

  async function loadStoredSession() {
    set({ phase: "LOADING" });
    const loaded = await guard(ensureAuth);
    // The SDK could not be loaded: allow a later start (connectivity regained).
    if (!loaded) started = false;
    const session = loaded ? await guard(() => loaded.getSession()) : null;
    if (session) await attach(session);
    else if (state.phase === "LOADING") set({ phase: "GUEST" });
  }

  /**
   * The host stored a session itself after a guest start (native OAuth or
   * Sign in with Apple). A guest start never loaded auth, so no listener
   * heard the sign-in: load it now and attach, as `start` does when a
   * session is already stored. Once auth is loaded its listener handles
   * every later change.
   */
  async function resume() {
    if (!options.configured || auth) return;
    started = true;
    await loadStoredSession();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    start,
    resume,

    async sendCode(email: string) {
      set({ authError: null });
      const loaded = await guard(ensureAuth);
      if (!loaded) return false;
      const ok = await guard(async () => {
        await loaded.sendCode(email);
        return true;
      });
      if (ok) set({ phase: "CODE_SENT", email });
      return Boolean(ok);
    },

    async verifyCode(code: string) {
      if (!auth || !state.email) return false;
      const loaded = auth;
      const email = state.email;
      set({ authError: null });
      const session = await guard(() => loaded.verifyCode(email, code));
      if (!session) return false;
      await attach(session);
      return true;
    },

    cancelCode() {
      set({ phase: "GUEST", email: null, authError: null });
    },

    /** Stop syncing on this device. Keeps local data and the checkpoint. */
    async signOut() {
      teardown();
      const loaded = auth;
      set({
        phase: options.configured ? "GUEST" : "UNCONFIGURED",
        email: null,
        userId: null,
        accountSession: null,
        sync: null,
        authError: null,
      });
      if (loaded) await loaded.signOut().catch(() => undefined);
    },

    /** RESTRICTED: refused without a request (the preview pulls). */
    previewEnable: async (): Promise<EnablePreview | SyncRestricted> => {
      const current = requireEngine();
      if (restricted) return SYNC_RESTRICTED;
      return current.previewEnable();
    },

    /**
     * Enable with the preview the user approved. The engine re-checks the
     * preview's account, local revision and remote version and refuses a
     * stale one (`STALE_PREVIEW`); the UI then shows a fresh preview for the
     * user to approve. After a sign-out or switch the preview is stale.
     */
    async enable(
      preview: EnablePreview | SyncRestricted,
      confirmations: { otherAccountData?: boolean } = {},
    ): Promise<EnableResult | SyncRestricted> {
      if (restricted || preview.kind === "SYNC_RESTRICTED") {
        return SYNC_RESTRICTED;
      }
      const expected =
        preview.kind === "READY"
          ? preview.evidence.sessionId
          : state.accountSession;
      const current = expected ? forAccount(expected) : null;
      if (!current) return { kind: "STALE_PREVIEW", reason: "ACCOUNT" };
      return current.enable(preview, confirmations);
    },

    syncNow: async (): Promise<SyncStatus> => {
      const current = requireEngine();
      // RESTRICTED: report the state; never run (02-A containment).
      if (restricted) return current.getStatus();
      lastAttempt = Date.now();
      return current.sync("manual");
    },

    // Account-scoped actions name the account the user was looking at when
    // they decided. If the session changed since (sign-out, or a switch in
    // another tab), nothing happens and the result says ACCOUNT_CHANGED: a
    // choice made for one account never acts on another.

    async resolveConflicts(
      expectedSession: string,
      resolutions: Record<string, ConflictResolution>,
    ): Promise<SyncStatus | AccountChanged | SyncRestricted> {
      if (restricted) return SYNC_RESTRICTED;
      const current = forAccount(expectedSession);
      return current ? current.resolveConflicts(resolutions) : ACCOUNT_CHANGED;
    },

    async disableSync(
      expectedSession: string,
    ): Promise<{ kind: "DISABLED" } | AccountChanged> {
      const current = forAccount(expectedSession);
      if (!current) return ACCOUNT_CHANGED;
      await current.disable();
      return { kind: "DISABLED" };
    },

    async deleteCloudData(expectedSession: string) {
      const current = forAccount(expectedSession);
      if (!current) return ACCOUNT_CHANGED;
      const result = await current.deleteCloudData({ userId: current.userId });
      return !result.ok && result.reason === "ACCOUNT_MISMATCH"
        ? ACCOUNT_CHANGED
        : result;
    },

    /**
     * Delete the account and its cloud data (allowed while RESTRICTED: a
     * privacy right). On success the deleted account's checkpoint is
     * forgotten and the controller is a guest; local records stay. A failure
     * changes nothing and is reported, never shown as success.
     */
    async deleteAccount(
      expectedSession: string,
    ): Promise<
      | { kind: "DELETED" }
      | { kind: "FAILED"; reason: "NETWORK" | "SERVER" }
      | { kind: "UNSUPPORTED" }
      | AccountChanged
    > {
      const current = forAccount(expectedSession);
      if (!current) return ACCOUNT_CHANGED;
      const loaded = auth;
      if (!loaded?.deleteAccount) return { kind: "UNSUPPORTED" };
      let outcome: "DELETED" | "NETWORK" | "SERVER";
      try {
        outcome = await loaded.deleteAccount();
      } catch {
        outcome = "NETWORK";
      }
      if (outcome !== "DELETED") return { kind: "FAILED", reason: outcome };
      await current.disable().catch(() => undefined);
      teardown();
      set({
        phase: options.configured ? "GUEST" : "UNCONFIGURED",
        email: null,
        userId: null,
        accountSession: null,
        sync: null,
        authError: null,
        notice: "ACCOUNT_DELETED",
      });
      await loaded.signOut().catch(() => undefined);
      return { kind: "DELETED" };
    },

    listBackups: () => requireEngine().listBackups(),

    async uploadBackup(
      expectedSession: string,
    ): Promise<UploadBackupResponse | AccountChanged | SyncRestricted> {
      if (restricted) return SYNC_RESTRICTED;
      const current = forAccount(expectedSession);
      return current ? current.uploadBackup() : ACCOUNT_CHANGED;
    },

    downloadBackup: (id: string) => requireEngine().downloadBackup(id),
    async deleteBackup(
      expectedSession: string,
      id: string,
    ): Promise<{ kind: "DELETED" } | AccountChanged> {
      const current = forAccount(expectedSession);
      if (!current) return ACCOUNT_CHANGED;
      await current.deleteBackup(id);
      return { kind: "DELETED" };
    },

    /**
     * Connectivity regained (a hint; the next request decides). If the
     * stored session could not be resumed at start because the SDK failed
     * to load, try again now.
     */
    notifyOnline() {
      if (scheduler) scheduler.soon("online");
      else if (!started && state.phase === "GUEST") void start();
    },

    /** App came to the foreground; throttled. */
    notifyForeground() {
      if (!scheduler) return;
      if (Date.now() - lastAttempt < FOREGROUND_MIN_INTERVAL_MS) return;
      scheduler.soon("foreground");
    },

    /**
     * A backup was restored locally. After a REPLACE the next sync pulls
     * and merges everything again, so newer cloud versions are not skipped.
     */
    async afterRestore(mode: "MERGE" | "REPLACE") {
      if (!engine) return;
      // Recorded even while RESTRICTED, so the first sync after enabling
      // pulls everything again.
      if (mode === "REPLACE") await engine.requestFullResync();
      scheduler?.soon("restore");
    },

    /**
     * Local data was deleted on this device: sync is off here until the
     * user turns it on again. The wipe removed the checkpoint, but a run in
     * flight still holds it in memory and would save it again (cursor and
     * shadow covering every cloud record, over an empty document). So turn
     * sync off through the engine queue, after that run, which clears the
     * checkpoint for good.
     */
    async afterLocalWipe() {
      const current = engine;
      if (!current) return;
      await current.disable().catch(() => undefined);
      if (engine === current) set({ sync: current.getStatus() });
    },
  };
}

export type CloudController = ReturnType<typeof createCloudController>;
