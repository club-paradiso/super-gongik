"use client";

import { Download, Smartphone, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import {
  detectInstallGuide,
  hasInstallPrompt,
  promptInstall,
  subscribeInstall,
  type InstallGuide,
} from "@/lib/pwa/install";

export const INSTALL_HINT_KEY = "super-gongik:install-hint:v1";

function useInstallGuide(): InstallGuide | null {
  // `null` on the server and the first client render (no window yet).
  return useSyncExternalStore(
    subscribeInstall,
    () => detectInstallGuide(window, hasInstallPrompt()),
    () => null,
  );
}

const STEPS: Record<Exclude<InstallGuide, "installed">, string[]> = {
  prompt: ["아래 '앱으로 설치'를 누르고, 브라우저 창에서 설치를 고르세요."],
  "ios-safari": [
    "Safari 아래쪽(또는 위쪽)의 공유 버튼을 누르세요. 네모에서 화살표가 위로 나온 모양이에요.",
    "목록을 내려 '홈 화면에 추가'를 고르세요. 보이지 않으면 '더 보기'나 '동작 편집'에서 찾을 수 있어요.",
    "'웹 앱으로 열기' 같은 선택지가 보이면 켜 둔 채로 '추가'를 누르세요.",
    "이제 홈 화면의 슈퍼공익 아이콘으로 여세요.",
  ],
  "ios-other": [
    "공유 메뉴에 '홈 화면에 추가'가 있으면 그대로 추가하세요.",
    "없으면 이 주소를 Safari에서 열고 공유 → '홈 화면에 추가'를 고르세요.",
  ],
  "in-app": [
    "지금은 메신저나 SNS 안의 브라우저예요. 여기서는 홈 화면에 추가할 수 없어요.",
    "화면의 메뉴(⋯ 또는 ⋮)에서 'Safari로 열기' 또는 '다른 브라우저로 열기'를 고른 뒤 다시 시도하세요.",
  ],
  "browser-menu": [
    "브라우저 메뉴(⋮)에서 '앱 설치' 또는 '홈 화면에 추가'를 고르세요.",
    "메뉴에 없으면 이 브라우저는 설치를 지원하지 않을 수 있어요. 그대로 써도 기능은 같아요.",
  ],
};

function Steps({ guide }: { guide: Exclude<InstallGuide, "installed"> }) {
  return (
    <ol className="install-steps">
      {STEPS[guide].map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}

function InstallButton() {
  const [result, setResult] = useState<string | null>(null);
  return (
    <>
      <Button
        onClick={() =>
          void promptInstall().then((outcome) =>
            setResult(
              outcome === "accepted"
                ? "설치했어요. 홈 화면이나 앱 목록에서 열 수 있어요."
                : outcome === "dismissed"
                  ? "설치를 취소했어요. 나중에 다시 할 수 있어요."
                  : "이 브라우저에서는 설치 창을 열 수 없어요. 메뉴에서 '앱 설치'를 찾아 주세요.",
            ),
          )
        }
        type="button"
      >
        <Download aria-hidden="true" size={18} />
        앱으로 설치
      </Button>
      {result ? (
        <p className="field-hint" role="status">
          {result}
        </p>
      ) : null}
    </>
  );
}

/** Full guidance, always available under 내 정보. */
export function InstallPanel() {
  const guide = useInstallGuide();
  if (guide === null) return null;

  return (
    <section
      aria-labelledby="install-title"
      className="settings-card install-panel"
    >
      <h3 id="install-title">
        <Smartphone aria-hidden="true" size={18} />홈 화면에 설치
      </h3>
      {guide === "installed" ? (
        <p>
          지금 홈 화면 앱으로 열려 있어요. 인터넷이 없어도 한 번 열어 둔 앱은
          실행되고, 기록은 이 기기에 저장돼요.
        </p>
      ) : (
        <>
          <p>
            설치하면 앱처럼 홈 화면에서 바로 열리고, 인터넷이 없어도 실행돼요.
          </p>
          {guide === "prompt" ? <InstallButton /> : null}
          <Steps guide={guide} />
        </>
      )}
      <p className="install-panel__note">
        <strong>기록 옮기기:</strong> 브라우저와 홈 화면 앱은 기기에 따라 저장
        공간이 따로일 수 있어요. 설치 전에 아래 &lsquo;백업&rsquo;에서 전체 백업
        파일을 저장하고, 설치한 앱에서 같은 파일로 복원하면 기록을 그대로 옮길
        수 있어요.
      </p>
    </section>
  );
}

const hintListeners = new Set<() => void>();

function readDismissed() {
  try {
    return window.localStorage.getItem(INSTALL_HINT_KEY) === "dismissed";
  } catch {
    return false;
  }
}

function subscribeDismissed(listener: () => void) {
  hintListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    hintListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function dismissHint() {
  try {
    window.localStorage.setItem(INSTALL_HINT_KEY, "dismissed");
  } catch {
    // Storage refused: it simply shows again next time.
  }
  for (const listener of hintListeners) listener();
}

/**
 * A one-line invitation on 홈 for phones that have not installed the app.
 * Never shown once installed, never again after "닫기", never on desktop.
 */
export function InstallHint({ onOpenGuide }: { onOpenGuide: () => void }) {
  const guide = useInstallGuide();
  // Hidden on the server and until storage is read (hydration must match).
  const dismissed = useSyncExternalStore(
    subscribeDismissed,
    readDismissed,
    () => true,
  );

  const mobile =
    guide === "ios-safari" ||
    guide === "ios-other" ||
    guide === "in-app" ||
    (guide === "prompt" && window.matchMedia?.("(pointer: coarse)").matches);
  if (dismissed || !mobile) return null;

  return (
    <aside aria-label="홈 화면 설치 안내" className="install-hint">
      <Smartphone aria-hidden="true" className="install-hint__icon" size={20} />
      <p>
        <strong>홈 화면에 추가해 앱처럼 쓰세요.</strong>
        <span>인터넷이 없어도 열리고, 기록은 이 기기에 남아요.</span>
      </p>
      <button
        className="install-hint__open"
        onClick={onOpenGuide}
        type="button"
      >
        방법 보기
      </button>
      <button
        aria-label="설치 안내 닫기"
        className="install-hint__close"
        onClick={dismissHint}
        type="button"
      >
        <X aria-hidden="true" size={18} />
      </button>
    </aside>
  );
}
