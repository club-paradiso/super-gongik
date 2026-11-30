// App updates never reload on their own and never while an editor holds
// unsaved input (DIRECTIVE 02-C §8.4). Browser proof: the "update" scenario
// of scripts/release-gate-offline.cjs.
import { describe, expect, it, vi } from "vitest";

import { createUpdateController } from "@/lib/pwa/update-controller";
import { setUnsavedEdits, hasUnsavedEdits } from "@/lib/unsaved-edits";

type Listener = () => void;

function fakeWorker(state: ServiceWorkerState = "installing") {
  const listeners: Listener[] = [];
  const worker = {
    state,
    postMessage: vi.fn(),
    addEventListener: (_type: "statechange", listener: Listener) => {
      listeners.push(listener);
    },
    become(next: ServiceWorkerState) {
      worker.state = next;
      for (const listener of listeners) listener();
    },
  };
  return worker;
}

function setup(options: { controlled?: boolean; waiting?: boolean } = {}) {
  const updateFound: Listener[] = [];
  const controllerChange: Listener[] = [];
  const registration = {
    waiting: options.waiting ? fakeWorker("installed") : null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    update: vi.fn(async () => undefined),
    addEventListener: (_type: "updatefound", listener: Listener) => {
      updateFound.push(listener);
    },
  };
  const container = {
    controller: options.controlled === false ? null : ({} as unknown),
    register: vi.fn(async () => registration),
    addEventListener: (_type: "controllerchange", listener: Listener) => {
      controllerChange.push(listener);
    },
  };
  const reload = vi.fn();
  let now = 0;
  let dirty = false;
  const controller = createUpdateController({
    container,
    reload,
    hasUnsavedEdits: () => dirty,
    now: () => now,
  });
  return {
    controller,
    container,
    registration,
    reload,
    setDirty: (value: boolean) => (dirty = value),
    advance: (ms: number) => (now += ms),
    newVersionArrives() {
      const worker = fakeWorker();
      registration.installing = worker;
      for (const listener of updateFound) listener();
      worker.become("installed");
      return worker;
    },
    controllerChanges(next: unknown = {}) {
      container.controller = next;
      for (const listener of controllerChange) listener();
    },
  };
}

describe("app update controller", () => {
  it("registers /sw.js for the whole app without HTTP-caching the worker", async () => {
    const env = setup();
    await env.controller.start();
    expect(env.container.register).toHaveBeenCalledWith("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
  });

  it("offers a new version and does nothing until the person taps", async () => {
    const env = setup();
    await env.controller.start();
    expect(env.controller.getState().phase).toBe("idle");
    const worker = env.newVersionArrives();
    expect(env.controller.getState().phase).toBe("ready");
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect(env.reload).not.toHaveBeenCalled();

    expect(env.controller.apply()).toBe(true);
    expect(worker.postMessage).toHaveBeenCalledWith({
      type: "SG_SKIP_WAITING",
    });
    expect(env.reload).not.toHaveBeenCalled();
    env.controllerChanges();
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it("finds a version that was already waiting when the app opened", async () => {
    const env = setup({ waiting: true });
    await env.controller.start();
    expect(env.controller.getState().phase).toBe("ready");
  });

  it("refuses to apply while an editor has unsaved input", async () => {
    const env = setup();
    await env.controller.start();
    const worker = env.newVersionArrives();
    env.setDirty(true);
    expect(env.controller.apply()).toBe(false);
    expect(worker.postMessage).not.toHaveBeenCalled();
    env.setDirty(false);
    expect(env.controller.apply()).toBe(true);
  });

  it("treats the very first install as no update and never reloads for it", async () => {
    const env = setup({ controlled: false });
    await env.controller.start();
    env.newVersionArrives();
    expect(env.controller.getState().phase).toBe("idle");
    env.controllerChanges();
    expect(env.reload).not.toHaveBeenCalled();
  });

  it("when another tab switched versions, waits for unsaved input here", async () => {
    const env = setup();
    await env.controller.start();
    env.setDirty(true);
    env.controllerChanges({ other: true });
    expect(env.reload).not.toHaveBeenCalled();
    expect(env.controller.getState().phase).toBe("reload-needed");
    expect(env.controller.apply()).toBe(false);
    env.setDirty(false);
    expect(env.controller.apply()).toBe(true);
    expect(env.reload).toHaveBeenCalledTimes(1);
  });

  it("checks for a new version when the app returns, at most every 15 minutes", async () => {
    const env = setup();
    await env.controller.start();
    await env.controller.checkForUpdate();
    expect(env.registration.update).not.toHaveBeenCalled();
    env.advance(15 * 60 * 1000);
    await env.controller.checkForUpdate();
    expect(env.registration.update).toHaveBeenCalledTimes(1);
    env.registration.update.mockRejectedValueOnce(new TypeError("offline"));
    await expect(env.controller.checkForUpdate(true)).resolves.toBeUndefined();
  });

  it("can be dismissed for this session", async () => {
    const env = setup();
    await env.controller.start();
    env.newVersionArrives();
    env.controller.dismiss();
    expect(env.controller.getState()).toEqual({
      phase: "ready",
      dismissed: true,
    });
  });
});

describe("unsaved edit registry", () => {
  it("tracks each editor separately", () => {
    setUnsavedEdits("a", true);
    setUnsavedEdits("b", true);
    setUnsavedEdits("a", false);
    expect(hasUnsavedEdits()).toBe(true);
    setUnsavedEdits("b", false);
    expect(hasUnsavedEdits()).toBe(false);
  });
});
