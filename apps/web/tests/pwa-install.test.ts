import { describe, expect, it } from "vitest";

import { detectInstallGuide, isStandalone } from "@/lib/pwa/install";

function fakeWindow(options: {
  userAgent: string;
  standaloneProp?: boolean;
  displayStandalone?: boolean;
  maxTouchPoints?: number;
}) {
  const navigator: Record<string, unknown> = {
    userAgent: options.userAgent,
    maxTouchPoints: options.maxTouchPoints ?? 0,
  };
  if (options.standaloneProp !== undefined) {
    navigator.standalone = options.standaloneProp;
  }
  return {
    navigator,
    matchMedia: (query: string) => ({
      matches:
        Boolean(options.displayStandalone) &&
        query === "(display-mode: standalone)",
    }),
  } as unknown as Window;
}

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0 Mobile/15E148 Safari/604.1";
const KAKAO =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 25.6.0";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0 Mobile Safari/537.36";
const IPAD_DESKTOP_MODE =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

describe("install guide detection", () => {
  it("recognises an app already opened from the Home Screen", () => {
    expect(
      detectInstallGuide(
        fakeWindow({ userAgent: IPHONE_SAFARI, standaloneProp: true }),
      ),
    ).toBe("installed");
    expect(
      detectInstallGuide(
        fakeWindow({ userAgent: ANDROID_CHROME, displayStandalone: true }),
      ),
    ).toBe("installed");
    expect(isStandalone(fakeWindow({ userAgent: ANDROID_CHROME }))).toBe(false);
  });

  it("iPhone Safari gets the Share → 홈 화면에 추가 steps", () => {
    expect(
      detectInstallGuide(
        fakeWindow({ userAgent: IPHONE_SAFARI, standaloneProp: false }),
      ),
    ).toBe("ios-safari");
    expect(
      detectInstallGuide(
        fakeWindow({
          userAgent: IPAD_DESKTOP_MODE,
          maxTouchPoints: 5,
          standaloneProp: false,
        }),
      ),
    ).toBe("ios-safari");
  });

  it("separates other iOS browsers and in-app browsers", () => {
    expect(detectInstallGuide(fakeWindow({ userAgent: IPHONE_CHROME }))).toBe(
      "ios-other",
    );
    expect(detectInstallGuide(fakeWindow({ userAgent: KAKAO }))).toBe("in-app");
  });

  it("uses the captured install prompt when Chrome offered one", () => {
    expect(
      detectInstallGuide(fakeWindow({ userAgent: ANDROID_CHROME }), true),
    ).toBe("prompt");
    expect(
      detectInstallGuide(fakeWindow({ userAgent: ANDROID_CHROME }), false),
    ).toBe("browser-menu");
  });
});
