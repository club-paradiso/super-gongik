"use client";

import "@/lib/zod-config";

import { RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { captureInstallPrompt } from "@/lib/pwa/install";
import { reportLoadedAssets } from "@/lib/pwa/loaded-assets";
import {
  createUpdateController,
  type UpdateController,
  type UpdateState,
} from "@/lib/pwa/update-controller";
import { hasUnsavedEdits, useHasUnsavedEdits } from "@/lib/unsaved-edits";

const IDLE: UpdateState = { phase: "idle", dismissed: false };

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

/**
 * Publishes the banner's real height as --update-banner-h, so the page can
 * leave exactly that much room under its last control (shell.css). The
 * banner wraps to more lines on narrow screens and while editing.
 */
function useBannerHeightVar() {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const publish = () =>
      root.style.setProperty(
        "--update-banner-h",
        `${Math.ceil(element.getBoundingClientRect().height)}px`,
      );
    publish();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(publish);
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--update-banner-h");
    };
  });
  return ref;
}

function UpdateBanner({ controller }: { controller: UpdateController | null }) {
  const state = useUpdateState(controller);
  const editing = useHasUnsavedEdits();
  const bannerRef = useBannerHeightVar();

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
      ref={bannerRef}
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
