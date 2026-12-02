"use client";

import "@/lib/zod-config";

import { RefreshCw, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { captureInstallPrompt } from "@/lib/pwa/install";
import { reportLoadedAssets } from "@/lib/pwa/loaded-assets";
import {
  createUpdateController,
  type UpdateController,
  type UpdateState,
} from "@/lib/pwa/update-controller";
import { hasUnsavedEdits, useHasUnsavedEdits } from "@/lib/unsaved-edits";

const IDLE: UpdateState = { phase: "idle", dismissed: false };

/**
 * The banner's real height, published as `--update-banner-h` so the page can
 * leave room for it (shell.css). Its text wraps differently by width and gets
 * longer while a form has unsaved edits, so a fixed allowance under-reserved
 * on narrow screens and the banner covered 변경 사항 저장.
 */
function reserveRoomFor(node: HTMLDivElement) {
  const root = document.documentElement;
  const publish = () =>
    root.style.setProperty(
      "--update-banner-h",
      `${Math.ceil(node.getBoundingClientRect().height)}px`,
    );
  publish();
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
  observer?.observe(node);
  return () => {
    observer?.disconnect();
    root.style.removeProperty("--update-banner-h");
  };
}

function useUpdateState(controller: UpdateController | null) {
  return useSyncExternalStore(
    (listener) => controller?.subscribe(listener) ?? (() => undefined),
    () => controller?.getState() ?? IDLE,
    () => IDLE,
  );
}

export function PwaRegistrar() {
  const [controller, setController] = useState<UpdateController | null>(null);

  useEffect(() => {
    captureInstallPrompt();
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator)
    ) {
      return;
    }
    const created = createUpdateController({
      container: navigator.serviceWorker,
      reload: () => window.location.reload(),
      hasUnsavedEdits,
    });
    let active = true;
    created.start().then(
      () => {
        if (active) setController(created);
        // Keep what this page loaded before the worker controlled it.
        void reportLoadedAssets(navigator.serviceWorker).catch(() => {});
      },
      () => {
        // Registration refused (private mode, blocked storage): the app still
        // works online; offline launch is simply not available.
      },
    );
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void created.checkForUpdate();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return <UpdateBanner controller={controller} />;
}

function UpdateBanner({ controller }: { controller: UpdateController | null }) {
  const state = useUpdateState(controller);
  const editing = useHasUnsavedEdits();

  if (!controller || state.phase === "idle" || state.dismissed) return null;

  const reloadNeeded = state.phase === "reload-needed";
  const applying = state.phase === "applying";
  const title = reloadNeeded
    ? "다른 창에서 새 버전으로 바꿨어요."
    : "새 버전이 준비됐어요.";
  const detail = editing
    ? "작성 중인 내용을 저장하거나 닫으면 업데이트할 수 있어요."
    : "기기에 저장한 기록은 그대로 남아요.";

  return (
    <div
      aria-live="polite"
      className="update-banner"
      ref={reserveRoomFor}
      role="status"
    >
      <RefreshCw aria-hidden="true" className="update-banner__icon" size={18} />
      <p className="update-banner__text">
        <strong>{title}</strong>
        <span>{detail}</span>
      </p>
      <button
        className="update-banner__apply"
        disabled={editing || applying}
        onClick={() => controller.apply()}
        type="button"
      >
        {applying ? "업데이트 중…" : reloadNeeded ? "새로고침" : "업데이트"}
      </button>
      {reloadNeeded || applying ? null : (
        <button
          aria-label="나중에 업데이트"
          className="update-banner__dismiss"
          onClick={() => controller.dismiss()}
          type="button"
        >
          <X aria-hidden="true" size={18} />
        </button>
      )}
    </div>
  );
}
