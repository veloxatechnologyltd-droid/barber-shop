// Helps people put Magra on their home screen.
//  - Android Chrome (and desktop Chrome/Edge): a real "Install" button via beforeinstallprompt.
//  - Android in-app browsers (WhatsApp, Telegram, Facebook, Instagram): "open in Chrome" steps.
//  - iPhone: step-by-step guide. WhatsApp/Telegram on iOS open links in a Safari view
//    that cannot be told apart from Safari, so the guide always covers "Open in Safari".
// Nothing shows once the app is already running from the home screen.

import { useEffect, useState, useSyncExternalStore } from "react";
import { Download, MoreVertical, Share, Smartphone, X } from "lucide-react";
import { Button, Sheet } from "../ui";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

// --- install prompt capture (started from main.tsx before React mounts) ------
let deferred: BIPEvent | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function captureInstallPrompt() {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // keep it for our own button
    deferred = e as BIPEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    localStorage.setItem(INSTALLED_KEY, "1");
    emit();
  });
}

const useDeferredPrompt = () =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => deferred
  );

// --- platform ---------------------------------------------------------------------
export type Platform = "ios-safari" | "ios-other" | "android-chrome" | "android-samsung" | "android-inapp" | "desktop";

export function detectPlatform(ua = navigator.userAgent, touchMac = navigator.maxTouchPoints > 1 && /Macintosh/.test(ua)): Platform {
  const ios = /iPhone|iPad|iPod/.test(ua) || touchMac;
  const android = /Android/.test(ua);
  const inApp = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Telegram|WhatsApp|Snapchat|musical_ly|BytedanceWebview/i.test(ua);
  if (ios) return inApp || /CriOS|FxiOS|EdgiOS/.test(ua) ? "ios-other" : "ios-safari";
  if (android) {
    if (inApp || /; wv\)/.test(ua)) return "android-inapp";
    if (/SamsungBrowser/.test(ua)) return "android-samsung";
    return "android-chrome";
  }
  return "desktop";
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

const DISMISS_KEY = "magra.installBanner.dismissedAt";
const INSTALLED_KEY = "magra.installed";
const DISMISS_DAYS = 14;

function dismissedRecently() {
  const t = Number(localStorage.getItem(DISMISS_KEY) ?? 0);
  return Date.now() - t < DISMISS_DAYS * 86_400_000;
}

// --- steps per platform -----------------------------------------------------------------
function Steps({ platform }: { platform: Platform }) {
  const step = (n: number, body: React.ReactNode) => (
    <li className="flex gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-700 text-sm font-bold text-white">{n}</span>
      <span className="pt-0.5">{body}</span>
    </li>
  );
  const share = <Share size={16} className="mx-0.5 inline align-[-3px] text-brand-700" aria-label="Share" />;
  const dots = <MoreVertical size={16} className="mx-0.5 inline align-[-3px] text-brand-700" aria-label="menu" />;

  if (platform === "ios-safari" || platform === "ios-other")
    return (
      <ol className="space-y-3 text-sm text-slate-700">
        {step(1, <>Opened from WhatsApp or Telegram? Tap {share} or the menu and choose <b>Open in Safari</b> first.</>)}
        {step(2, <>In Safari, tap the Share button {share} at the bottom of the screen.</>)}
        {step(3, <>Scroll down and tap <b>Add to Home Screen</b>. Not there? Tap <b>Edit Actions</b> and add it.</>)}
        {step(4, <>Tap <b>Add</b>. Magra appears on your home screen and opens like an app.</>)}
      </ol>
    );
  if (platform === "android-inapp")
    return (
      <ol className="space-y-3 text-sm text-slate-700">
        {step(1, <>Tap the menu {dots} at the top right.</>)}
        {step(2, <>Choose <b>Open in Chrome</b> (or "Open in browser").</>)}
        {step(3, <>In Chrome, tap <b>Install</b> on the banner, or {dots} then <b>Install app</b>.</>)}
      </ol>
    );
  if (platform === "android-samsung")
    return (
      <ol className="space-y-3 text-sm text-slate-700">
        {step(1, <>Tap the menu <b>≡</b> at the bottom.</>)}
        {step(2, <>Tap <b>Add page to</b>, then <b>Home screen</b>.</>)}
      </ol>
    );
  if (platform === "android-chrome")
    return (
      <ol className="space-y-3 text-sm text-slate-700">
        {step(1, <>Tap the menu {dots} at the top right of Chrome.</>)}
        {step(2, <>Tap <b>Install app</b> (older phones: <b>Add to Home screen</b>).</>)}
        {step(3, <>Tap <b>Install</b>. Magra appears in your apps.</>)}
      </ol>
    );
  return (
    <p className="text-sm text-slate-700">
      In Chrome or Edge, click the install icon <Download size={16} className="inline align-[-3px]" /> at the right of the address bar.
      On a phone, open this link to install Magra on the home screen.
    </p>
  );
}

const TITLE: Record<Platform, string> = {
  "ios-safari": "Add Magra to your home screen",
  "ios-other": "Add Magra to your home screen",
  "android-inapp": "Open in Chrome to install Magra",
  "android-chrome": "Install Magra on this phone",
  "android-samsung": "Add Magra to your home screen",
  desktop: "Install Magra on this computer",
};

// --- banner (Login and Home) ---------------------------------------------------------------
export function InstallBanner({ className = "" }: { className?: string }) {
  const prompt = useDeferredPrompt();
  const [platform] = useState(() => detectPlatform());
  const [hidden, setHidden] = useState(() => isStandalone() || dismissedRecently() || localStorage.getItem(INSTALLED_KEY) === "1");
  const [guide, setGuide] = useState(false);

  // Desktop only gets a banner when the browser can actually install.
  if (hidden || (platform === "desktop" && !prompt)) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setHidden(true);
  };
  const install = async () => {
    if (!prompt) return setGuide(true);
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    deferred = null;
    emit();
    if (outcome === "accepted") setHidden(true);
  };

  return (
    <>
      <div role="region" aria-label="Install Magra" className={`flex items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50 p-3 ${className}`}>
        <img src="/icon-192.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-brand-900">{TITLE[platform]}</p>
          <p className="text-xs text-brand-800">Opens full screen, works with poor network.</p>
        </div>
        {prompt ? (
          <Button size="sm" onClick={() => void install()}><Download size={16} /> Install</Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setGuide(true)}>How?</Button>
        )}
        <button onClick={dismiss} aria-label="Hide for now" className="rounded-full p-1.5 text-brand-800 hover:bg-brand-100"><X size={16} /></button>
      </div>
      <Sheet open={guide} onClose={() => setGuide(false)} title={TITLE[platform]}>
        <Steps platform={platform} />
        <Button className="mt-5 w-full" variant="secondary" onClick={() => setGuide(false)}>Got it</Button>
      </Sheet>
    </>
  );
}

// --- always-available guide (Settings / More) -------------------------------------------------
export function InstallGuideCard() {
  const prompt = useDeferredPrompt();
  const [platform] = useState(() => detectPlatform());
  const [standalone, setStandalone] = useState(isStandalone);
  useEffect(() => {
    const mq = window.matchMedia("(display-mode: standalone)");
    const f = () => setStandalone(isStandalone());
    mq.addEventListener("change", f);
    return () => mq.removeEventListener("change", f);
  }, []);

  if (standalone)
    return (
      <div className="flex gap-3 p-4 text-sm text-slate-600">
        <Smartphone size={18} className="mt-0.5 shrink-0 text-brand-700" />
        <p>Magra is installed on this device.</p>
      </div>
    );
  return (
    <div className="space-y-3 p-4">
      <p className="flex items-center gap-2 font-medium"><Smartphone size={18} className="text-brand-700" /> {TITLE[platform]}</p>
      {prompt ? (
        <Button onClick={() => void prompt.prompt()}><Download size={16} /> Install Magra</Button>
      ) : (
        <Steps platform={platform} />
      )}
    </div>
  );
}
