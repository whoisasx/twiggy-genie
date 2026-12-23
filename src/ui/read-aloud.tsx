"use client";

import { useRef, useState, useSyncExternalStore } from "react";

/** Replies are written for the eye. For the ear: no markdown, prices as words, and not too long. */
export function forSpeech(text: string): string {
  const plain = text
    .replace(/[*_`#]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/₹\s?(\d[\d,]*\d|\d)/g, (_, amount: string) => `${amount.replaceAll(",", "")} rupees`)
    // Things a voice stumbles on or reads flat: short forms, and dashes where a speaker would simply breathe.
    .replace(/\b(\d+)\s?mins?\b/gi, "$1 minutes")
    .replace(/\s&\s/g, " and ")
    .replace(/\s[–—-]\s/g, ", ")
    .replace(/\s*\(([^)]*)\)/g, ", $1,")
    .replace(/,\s*([.!?,])/g, "$1")
    .replace(/\s*\n+\s*/g, ". ")
    .replace(/\.\s*\./g, ".")
    .replace(/([:,;!?])\./g, "$1")
    .trim();
  if (plain.length <= 700) return plain;
  const cut = plain.slice(0, 700);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(". "), 200) + 1)} The rest is on the screen.`;
}

/** Cuts the finished sentences off the front of a reply that is still being written. */
export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let rest = buffer;
  // A sentence ends at . ! ? followed by a space, or at a line break. "₹1.5" and "4.8" have no space after the dot.
  for (let end = rest.search(/[.!?।](\s)|\n/); end >= 0; end = rest.search(/[.!?।](\s)|\n/)) {
    const sentence = rest.slice(0, end + 1).trim();
    if (sentence) sentences.push(sentence);
    rest = rest.slice(end + 1);
  }
  return { sentences, rest };
}

/**
 * The browser's voices differ a lot. The neural ones ("Natural", "Online", Google's) sound warm; the old
 * built-in ones sound like a machine. Indian English first, because the dish names are Indian.
 */
/**
 * How to say one sentence. A voice that keeps one speed and one height sounds like a machine, so questions lift
 * and slow a little, happy lines are brighter and quicker, and long lines move along.
 */
export function toneFor(sentence: string): { rate: number; pitch: number } {
  const words = sentence.trim();
  if (words.endsWith("?")) return { rate: 1.04, pitch: 1.16 };
  if (words.endsWith("!")) return { rate: 1.12, pitch: 1.2 };
  return { rate: words.length > 90 ? 1.12 : 1.08, pitch: 1.06 };
}

export function pickVoice<V extends { name: string; lang: string }>(voices: V[], hindi: boolean): V | undefined {
  const score = (voice: V) => {
    const lang = voice.lang.replace("_", "-").toLowerCase();
    const place = hindi ? (lang === "hi-in" ? 40 : -100) : lang === "en-in" ? 40 : lang === "en-gb" ? 20 : lang.startsWith("en") ? 10 : -100;
    // The newer voices rise and fall like a person. The old ones built into Windows and Linux read every word flat,
    // so a natural voice with another accent is a better choice than a flat one with the right accent.
    const kind = /natural|neural|premium|enhanced|siri/i.test(voice.name) ? 35 : /online|google/i.test(voice.name) ? 25
      : /^microsoft|desktop|espeak/i.test(voice.name) ? -15 : 0;
    const warm = /neerja|swara|female|aria|ava|emma|sonia|libby|jenny|samantha|isha|lekha/i.test(voice.name) ? 5 : 0;
    return place + kind + warm;
  };
  const best = [...voices].sort((a, b) => score(b) - score(a))[0];
  return best && score(best) > 0 ? best : undefined;
}

/** The part of the browser's speech recognition that talk mode uses. It is not in TypeScript's own list yet. */
interface Ear {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onend: () => void; onerror: (event: { error: string }) => void;
  start(): void; abort(): void;
}

export type TalkPhase = "off" | "listening" | "thinking" | "speaking";

const BLOCKED = "The microphone is blocked. Allow it in your browser's site settings.";
const PROBLEMS: Record<string, string> = {
  "not-allowed": BLOCKED, "service-not-allowed": BLOCKED, "audio-capture": "No microphone was found.", network: "Talking needs an internet connection.",
};

/**
 * Talk mode: a spoken conversation. You speak, it sends when you stop, Genie answers aloud sentence by
 * sentence while the reply is still being written, and then it listens again. Everything also appears
 * in the chat, and ordering still needs your yes.
 */
export function useTalk(ask: { current: (text: string) => void }) {
  // Asked this way so the server, which has no microphone, renders no button and the page still matches.
  const supported = useSyncExternalStore(() => () => {},
    () => "speechSynthesis" in window && ("webkitSpeechRecognition" in window || "SpeechRecognition" in window), () => false);
  const [phase, setPhase] = useState<TalkPhase>("off");
  const [heard, setHeard] = useState("");
  const [problem, setProblem] = useState("");
  const state = useRef({
    on: false, ear: null as Ear | null, quiet: 0,
    /** The part of the reply that isn't a whole sentence yet. */
    buffer: "",
    /** Sentences handed to the browser that it hasn't finished saying. Kept, or Chrome forgets to tell us they ended. */
    saying: [] as SpeechSynthesisUtterance[],
    replying: false, muted: false,
  });

  const listen = () => {
    const s = state.current;
    if (!s.on) return;
    setPhase("listening");
    setHeard("");
    const scope = window as unknown as Record<string, new () => Ear>;
    const ear = new (scope.SpeechRecognition ?? scope.webkitSpeechRecognition)();
    let said = "";
    let done = false;
    ear.lang = "en-IN"; // Indian English, which also copes with Hinglish food names.
    ear.interimResults = true;
    ear.continuous = false; // One request at a time: the browser ends the session when the person stops speaking.
    ear.onresult = (event) => {
      said = Array.from(event.results, (result) => result[0].transcript.trim()).join(" ");
      done = Array.from(event.results).every((result) => result.isFinal);
      setHeard(said);
    };
    ear.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      setProblem(PROBLEMS[event.error] ?? "Talking stopped working. Please type instead.");
      stop();
    };
    ear.onend = () => {
      if (!s.on || s.ear !== ear) return;
      s.ear = null;
      if (said.trim() && done) { s.quiet = 0; return ask.current(said.trim()); }
      // Silence. After three rounds of it the mic is turned off, so it is never left on by accident.
      if (++s.quiet >= 3) { setProblem("Talk mode ended because nothing was heard."); return stop(); }
      listen();
    };
    s.ear = ear;
    try { ear.start(); } catch { stop(); }
  };

  /** When the last sentence has been said and the reply is complete, it is the person's turn again. */
  const maybeListen = () => {
    const s = state.current;
    if (s.on && !s.replying && s.saying.length === 0) listen();
  };

  const speak = (sentence: string) => {
    const s = state.current;
    const words = forSpeech(sentence);
    if (!s.on || s.muted || !/[\p{L}\p{N}]/u.test(words)) return;
    const saying = new SpeechSynthesisUtterance(words);
    const hindi = /[\u0900-\u097F]/.test(words); // Hindi script needs a Hindi voice. Hinglish in Latin letters doesn't.
    const voice = pickVoice(window.speechSynthesis.getVoices(), hindi);
    if (voice) saying.voice = voice;
    saying.lang = voice?.lang ?? (hindi ? "hi-IN" : "en-IN");
    const tone = toneFor(words);
    saying.rate = tone.rate;
    saying.pitch = tone.pitch;
    const over = () => { s.saying = s.saying.filter((other) => other !== saying); maybeListen(); };
    saying.onend = over;
    saying.onerror = over;
    s.saying.push(saying);
    setPhase("speaking");
    window.speechSynthesis.speak(saying);
  };

  const quiet = () => {
    const s = state.current;
    const waiting = s.saying;
    s.saying = [];
    for (const saying of waiting) { saying.onend = null; saying.onerror = null; }
    window.speechSynthesis.cancel();
  };

  function stop() {
    const s = state.current;
    s.on = false;
    s.replying = false;
    if (s.ear) { s.ear.onresult = () => {}; s.ear.abort(); s.ear = null; }
    quiet();
    setPhase("off");
    setHeard("");
  }

  const start = () => {
    const s = state.current;
    setProblem("");
    Object.assign(s, { on: true, quiet: 0, buffer: "", replying: false, muted: false });
    quiet();
    // Said from the tap itself: browsers only let a page speak after the person has acted.
    speak("Hi! What are you craving?");
    maybeListen(); // Straight to listening if this browser stays silent.
  };

  return {
    supported, phase, heard, problem, start, stop,
    /** A message is going out, typed, tapped or spoken. True when its reply should be said aloud. */
    begin: () => {
      const s = state.current;
      if (!s.on) return false;
      if (s.ear) { s.ear.onresult = () => {}; s.ear.abort(); s.ear = null; }
      quiet();
      Object.assign(s, { buffer: "", replying: true, muted: false });
      setPhase("thinking");
      return true;
    },
    /** More of the reply has arrived. Whole sentences are said at once, without waiting for the end. */
    hear: (delta: string) => {
      const s = state.current;
      if (!s.on || !s.replying) return;
      const { sentences, rest } = takeSentences(s.buffer + delta);
      s.buffer = rest;
      sentences.forEach(speak);
    },
    /** The reply is complete. */
    finish: () => {
      const s = state.current;
      if (!s.on) return;
      if (s.buffer.trim()) speak(s.buffer);
      s.buffer = "";
      s.replying = false;
      maybeListen();
    },
    /** Tap while Genie is speaking: it stops talking and listens. */
    interrupt: () => {
      const s = state.current;
      if (!s.on) return;
      s.muted = true;
      quiet();
      maybeListen();
    },
  };
}

export type Talk = ReturnType<typeof useTalk>;

const STATUS: Record<TalkPhase, string> = { off: "", listening: "Listening…", thinking: "Genie is thinking…", speaking: "Genie is speaking" };
const HINT: Record<TalkPhase, string> = {
  off: "", listening: "Say what you'd like. I send it when you stop.", thinking: "One moment.", speaking: "Tap the bars to cut in.",
};

/** What the message box shows while talk mode is on. */
export function TalkPanel({ talk }: { talk: Talk }) {
  return (
    <div className="flex items-center gap-3 px-1 py-2" role="status">
      <button type="button" onClick={talk.interrupt} disabled={talk.phase !== "speaking"} aria-label="Stop Genie and listen" title={talk.phase === "speaking" ? "Tap to cut in" : undefined}
        className={`talk-orb grid size-12 shrink-0 place-items-center rounded-full transition ${talk.phase === "listening" ? "bg-danger text-card" : "bg-pen text-on-pen"}`} data-phase={talk.phase}>
        <span aria-hidden className="voice-bars flex h-5 items-center gap-[3px]">{Array.from({ length: 5 }, (_, i) => <span key={i} style={{ animationDelay: `${(i * 137) % 600}ms` }} />)}</span>
      </button>
      <p className="min-w-0 flex-1 leading-snug">
        <span className="block font-semibold">{STATUS[talk.phase]}</span>
        <span className={`block truncate text-sm ${talk.heard ? "text-ink" : "text-muted"}`}>{talk.heard || HINT[talk.phase]}</span>
      </p>
      <button type="button" onClick={talk.stop} className="h-9 shrink-0 rounded-full border-[1.5px] border-line px-3.5 text-sm font-semibold transition hover:border-ink">End</button>
    </div>
  );
}

/** The small button in the message box that starts talk mode. */
export function TalkButton({ talk, disabled }: { talk: Talk; disabled: boolean }) {
  if (!talk.supported) return null;
  return (
    <button type="button" onClick={talk.start} disabled={disabled} aria-label="Talk to Genie" title="Talk to Genie: speak, and Genie answers aloud"
      className="flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-soft px-2.5 text-xs font-semibold text-pen transition hover:bg-pen hover:text-on-pen disabled:opacity-45">
      <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.500v3" /></svg>
      Talk
    </button>
  );
}
