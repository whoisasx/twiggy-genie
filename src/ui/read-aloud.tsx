"use client";

import { useSyncExternalStore } from "react";

const KEY = "read-aloud";
const listeners = new Set<() => void>();
const isOn = () => { try { return localStorage.getItem(KEY) === "on"; } catch { return false; } };

/** Replies are written for the eye. For the ear: no markdown, prices as words, and not too long. */
export function forSpeech(text: string): string {
  const plain = text
    .replace(/[*_`#]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/₹\s?([\d,]+)/g, (_, amount: string) => `${amount.replaceAll(",", "")} rupees`)
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\.\s*\./g, ".")
    .replace(/([:,;])\./g, "$1")
    .trim();
  if (plain.length <= 700) return plain;
  const cut = plain.slice(0, 700);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(". "), 200) + 1)} The rest is on the screen.`;
}

/** Genie's replies read aloud by the browser's own voice. Off until the user turns it on; the choice is remembered. */
export function useReadAloud() {
  // Asked this way so the server, which has no speaker, renders no button and the page still matches.
  const supported = useSyncExternalStore(() => () => {}, () => "speechSynthesis" in window, () => false);
  const on = useSyncExternalStore((changed) => { listeners.add(changed); return () => { listeners.delete(changed); }; }, isOn, () => false);

  const stop = () => { if ("speechSynthesis" in window) window.speechSynthesis.cancel(); };
  const speak = (text: string) => {
    stop();
    const words = forSpeech(text);
    if (!words) return;
    const saying = new SpeechSynthesisUtterance(words);
    // Hindi script needs a Hindi voice. Everything else, Hinglish included, sounds best in Indian English.
    saying.lang = /[\u0900-\u097F]/.test(words) ? "hi-IN" : "en-IN";
    const voice = window.speechSynthesis.getVoices().find((candidate) => candidate.lang.replace("_", "-") === saying.lang);
    if (voice) saying.voice = voice;
    window.speechSynthesis.speak(saying);
  };
  const say = (text: string) => { if (supported && isOn()) speak(text); };
  const toggle = () => {
    const next = !isOn();
    try { localStorage.setItem(KEY, next ? "on" : "off"); } catch { /* Private browsing: nothing to remember. */ }
    listeners.forEach((changed) => changed());
    // Said from the click itself: browsers only let a page speak after the user has acted, and it shows the voice works.
    if (next) speak("Voice replies are on."); else stop();
  };
  return { supported, on: supported && on, say, stop, toggle };
}

export function ReadAloudButton({ voice }: { voice: ReturnType<typeof useReadAloud> }) {
  if (!voice.supported) return null;
  const label = voice.on ? "Stop reading replies aloud" : "Read replies aloud";
  return (
    <button type="button" onClick={voice.toggle} aria-pressed={voice.on} aria-label={label} title={label}
      className={`grid size-9 place-items-center rounded-full transition hover:bg-soft ${voice.on ? "bg-soft text-pen" : "text-muted hover:text-ink"}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-[1.125rem]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9.5v5h3.5L12 18.5v-13L7.500 9.5z" />
        {voice.on ? <path d="M15.5 9a4.200 4.200 0 0 1 0 6M18 6.500a7.800 7.800 0 0 1 0 11" /> : <path d="M16 9.500l5 5M21 9.500l-5 5" />}
      </svg>
    </button>
  );
}
