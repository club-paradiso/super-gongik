"use client";

/**
 * Home Screen installation support (DIRECTIVE 02-C §7.2–7.3).
 *
 * Feature detection first. The only user-agent check is for in-app browsers
 * (KakaoTalk, NAVER, Instagram, Facebook, LINE, Band): they expose no
 * standards-based signal and cannot add anything to the Home Screen, so the
 * person has to be told to open the page in Safari or Chrome.
 */

export type InstallGuide =
  /** Already running from the Home Screen / as an installed app. */
  | "installed"
  /** Chromium exposed an install prompt we can show on a tap. */
  | "prompt"
  /** iPhone/iPad Safari: Share → 홈 화면에 추가 (no programmatic prompt). */
  | "ios-safari"
  /** iOS but not Safari (Chrome/Firefox on iOS 16.4+ also offer it via Share). */
  | "ios-other"
  /** Inside a messenger/SNS in-app browser. */
  | "in-app"
  /** Android or desktop browser without a captured prompt. */
  | "browser-menu";

type BeforeInstallPromptEvent = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let captured = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Registered once from the root layout, before any install UI renders. */
export function captureInstallPrompt() {
  if (captured || typeof window === "undefined") return;
  captured = true;
  window.addEventListener("beforeinstallprompt", (event) => {
    // Keep the browser's mini-infobar away; we offer a button instead.
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    emit();
  });
}

export function subscribeInstall(listener: () => void) {
  listeners.add(listener);
  const media =
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(display-mode: standalone)")
      : null;
  media?.addEventListener?.("change", listener);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener?.("change", listener);
  };
}

export function isStandalone(win: Window = window) {
  const iosStandalone = (win.navigator as Navigator & { standalone?: boolean })
    .standalone;
  return Boolean(
    iosStandalone ||
    win.matchMedia?.("(display-mode: standalone)").matches ||
    win.matchMedia?.("(display-mode: fullscreen)").matches,
  );
}

const IN_APP_BROWSER =
  /KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|FB_IAB|Line\/|BAND\/|everytimeApp|DaumApps/i;

export function detectInstallGuide(
  win: Window = window,
  hasPrompt = deferredPrompt !== null,
): InstallGuide {
  if (isStandalone(win)) return "installed";
  if (hasPrompt) return "prompt";
  const userAgent = win.navigator.userAgent || "";
  if (IN_APP_BROWSER.test(userAgent)) return "in-app";
  // iPadOS reports a Mac user agent; touch support tells them apart. (Mac
  // Safari also has `navigator.standalone` for Dock web apps, so that
  // property alone does not mean iOS.)
  const isIos =
    /iPhone|iPad|iPod/.test(userAgent) ||
    (userAgent.includes("Macintosh") && win.navigator.maxTouchPoints > 1);
  if (isIos) {
    return /CriOS|FxiOS|EdgiOS|Whale/.test(userAgent)
      ? "ios-other"
      : "ios-safari";
  }
  return "browser-menu";
}

export function hasInstallPrompt() {
  return deferredPrompt !== null;
}

/** Shows the browser's own install dialog. Only call from a user tap. */
export async function promptInstall(): Promise<
  "accepted" | "dismissed" | "unavailable"
> {
  const event = deferredPrompt;
  if (!event) return "unavailable";
  deferredPrompt = null;
  emit();
  await event.prompt();
  const choice = await event.userChoice;
  return choice.outcome;
}
