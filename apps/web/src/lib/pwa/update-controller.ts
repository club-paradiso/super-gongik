/**
 * App update lifecycle for the installed PWA (DIRECTIVE 02-C §8.4).
 *
 * A new deployment arrives as a *waiting* service worker. Nothing switches
 * versions on its own: the person taps "업데이트", and only when no editor
 * holds unsaved input. The switch is a single reload into a page whose HTML
 * and code both come from the new worker's precache, so old and new files
 * are never mixed. Stored records are never touched by any of this.
 *
 * Kept free of React so every transition is unit-tested with a fake
 * `ServiceWorkerContainer` (tests/pwa-update.test.ts).
 */
export type UpdatePhase =
  /** Nothing to do. */
  | "idle"
  /** A new version is installed and waiting for the person. */
  | "ready"
  /** This tab asked the new version to take over; a reload follows. */
  | "applying"
  /** Another tab switched versions while this one had unsaved input. */
  | "reload-needed";

export type UpdateState = { phase: UpdatePhase; dismissed: boolean };

type WorkerLike = Pick<ServiceWorker, "state" | "postMessage"> & {
  addEventListener(type: "statechange", listener: () => void): void;
};

type RegistrationLike = {
  waiting: WorkerLike | null;
  installing: WorkerLike | null;
  update(): Promise<unknown>;
  addEventListener(type: "updatefound", listener: () => void): void;
};

type ContainerLike = {
  controller: unknown;
  register(
    url: string,
    options: RegistrationOptions,
  ): Promise<RegistrationLike>;
  addEventListener(type: "controllerchange", listener: () => void): void;
};

export type UpdateControllerDeps = {
  container: ContainerLike;
  reload: () => void;
  hasUnsavedEdits: () => boolean;
  now?: () => number;
};

/** Minimum gap between update checks when the app comes back to the front. */
export const UPDATE_CHECK_INTERVAL_MS = 15 * 60 * 1000;

export function createUpdateController(deps: UpdateControllerDeps) {
  const now = deps.now ?? (() => Date.now());
  let state: UpdateState = { phase: "idle", dismissed: false };
  let registration: RegistrationLike | null = null;
  let waiting: WorkerLike | null = null;
  let controller = deps.container.controller;
  let reloadRequested = false;
  let lastCheck = 0;
  const listeners = new Set<() => void>();

  function set(next: Partial<UpdateState>) {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  }

  function offer(worker: WorkerLike) {
    // Without a controller this is the very first install, not an update.
    if (!deps.container.controller) return;
    waiting = worker;
    if (state.phase === "idle") set({ phase: "ready" });
  }

  function watch(worker: WorkerLike | null) {
    if (!worker) return;
    worker.addEventListener("statechange", () => {
      if (worker.state === "installed") offer(worker);
    });
  }

  function onControllerChange() {
    const previous = controller;
    controller = deps.container.controller;
    // First install claiming an uncontrolled page: same version, no reload.
    if (!previous) return;
    if (reloadRequested || !deps.hasUnsavedEdits()) {
      reloadRequested = false;
      deps.reload();
      return;
    }
    set({ phase: "reload-needed", dismissed: false });
  }

  async function start() {
    deps.container.addEventListener("controllerchange", onControllerChange);
    registration = await deps.container.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    lastCheck = now();
    if (registration.waiting) offer(registration.waiting);
    watch(registration.installing);
    registration.addEventListener("updatefound", () => {
      watch(registration?.installing ?? null);
    });
  }

  /** Called when the app returns to the foreground (iOS keeps it suspended). */
  async function checkForUpdate(force = false) {
    if (!registration) return;
    if (!force && now() - lastCheck < UPDATE_CHECK_INTERVAL_MS) return;
    lastCheck = now();
    try {
      await registration.update();
    } catch {
      // Offline or the server is unreachable: try again next time.
    }
  }

  /** Returns false (and does nothing) while an editor has unsaved input. */
  function apply(): boolean {
    if (deps.hasUnsavedEdits()) return false;
    if (state.phase === "reload-needed") {
      deps.reload();
      return true;
    }
    if (state.phase !== "ready" || !waiting) return false;
    reloadRequested = true;
    set({ phase: "applying" });
    waiting.postMessage({ type: "SG_SKIP_WAITING" });
    return true;
  }

  function dismiss() {
    set({ dismissed: true });
  }

  return {
    start,
    checkForUpdate,
    apply,
    dismiss,
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type UpdateController = ReturnType<typeof createUpdateController>;
