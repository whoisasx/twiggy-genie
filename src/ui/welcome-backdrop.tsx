"use client";

import { useState, type CSSProperties } from "react";
import { DRAWINGS } from "./drawings";

/** Where each large drawing sits on the page, its tilt, and when in the loop the pen starts on it. */
const SKETCHES: { key: string; place: CSSProperties; tilt: number; delay: number }[] = [
  { key: "dosa", place: { left: "1%", top: "9%" }, tilt: -8, delay: 0 },
  { key: "pot", place: { right: "2%", top: "5%" }, tilt: 6, delay: 2 },
  { key: "glass", place: { left: "44%", top: "58%" }, tilt: -4, delay: 4 },
  { key: "bun", place: { right: "4%", bottom: "4%" }, tilt: 5, delay: 6 },
  { key: "sweet", place: { left: "3%", bottom: "5%" }, tilt: 7, delay: 8 },
  { key: "noodles", place: { left: "40%", top: "2%" }, tilt: 3, delay: 10 },
];

/**
 * The welcome page's backdrop: the app's own dish drawings, large, sketched in one after another by an unseen pen on
 * the plain page. Each fades after a while and is drawn again. With reduced motion the finished drawings stay still.
 */
export function WelcomeBackdrop() {
  const [playing, setPlaying] = useState(true);
  return (
    <>
      <div aria-hidden className={`sketches fixed inset-0 -z-10 overflow-hidden bg-paper ${playing ? "" : "paused"}`}>
        {SKETCHES.map(({ key, place, tilt, delay }) => (
          <svg key={key} viewBox="0 0 48 48" className="absolute size-[clamp(9rem,24vw,20rem)] text-pen opacity-30" fill="none" stroke="currentColor"
            strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" style={{ ...place, rotate: `${tilt}deg`, "--d": `${delay}s` } as CSSProperties}>
            {DRAWINGS[key]}
          </svg>
        ))}
      </div>
      <button type="button" onClick={() => setPlaying(!playing)} className="fixed right-3 bottom-3 z-10 min-h-11 rounded-md border-2 border-ink bg-card px-3 text-sm font-semibold shadow-stamp-sm hover:bg-soft motion-reduce:hidden">
        {playing ? "Pause animation" : "Play animation"}
      </button>
    </>
  );
}
