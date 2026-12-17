import { describe, expect, it } from "vitest";
import { detectPlatform } from "./InstallHelp";

const UA = {
  iosSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  iosChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  iosFacebook: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/490.0.0.38.105]",
  androidChrome: "Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  androidWebView: "Mozilla/5.0 (Linux; Android 14; TECNO KJ7; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
  androidInstagram: "Mozilla/5.0 (Linux; Android 13; Infinix X6833B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36 Instagram 350.0.0",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
  desktop: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

describe("detectPlatform", () => {
  it("iPhone browsers", () => {
    expect(detectPlatform(UA.iosSafari, false)).toBe("ios-safari");
    expect(detectPlatform(UA.iosChrome, false)).toBe("ios-other");
    expect(detectPlatform(UA.iosFacebook, false)).toBe("ios-other");
  });
  it("iPad that reports as a Mac", () => {
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15", true)).toBe("ios-safari");
  });
  it("Android browsers", () => {
    expect(detectPlatform(UA.androidChrome, false)).toBe("android-chrome");
    expect(detectPlatform(UA.androidWebView, false)).toBe("android-inapp");
    expect(detectPlatform(UA.androidInstagram, false)).toBe("android-inapp");
    expect(detectPlatform(UA.samsung, false)).toBe("android-samsung");
  });
  it("desktop", () => {
    expect(detectPlatform(UA.desktop, false)).toBe("desktop");
  });
});
