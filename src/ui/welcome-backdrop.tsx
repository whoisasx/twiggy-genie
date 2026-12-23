"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Street-food footage behind the welcome page. A still picture shows first and stays if the visitor asked for less
 * motion, is saving data, is on a slow connection, or the phone refuses to autoplay. The clips are from Pexels.
 */
export function WelcomeBackdrop() {
  const video = useRef<HTMLVideoElement>(null);
  const [source, setSource] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const wanted = useRef(true); // False once the visitor has pressed Pause, so coming back to the tab does not restart it.

  // The video is fetched only after the page itself has loaded, so it never slows the first paint.
  useEffect(() => {
    const timer = setTimeout(() => {
      const net = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
      if (matchMedia("(prefers-reduced-motion: reduce)").matches || net?.saveData || /2g|3g/.test(net?.effectiveType ?? "")) return;
      setSource(matchMedia("(max-aspect-ratio: 3/4)").matches ? "/welcome/hero-tall.mp4" : "/welcome/hero-wide.mp4");
    }, 300);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    const clip = video.current;
    if (!clip || !source) return;
    // An iPhone in Low Power Mode refuses to autoplay. Dropping the video leaves the still picture, with no play icon.
    clip.play().catch((problem: Error) => { if (problem.name === "NotAllowedError") setSource(null); });
    const onHide = () => { if (document.hidden) clip.pause(); else if (wanted.current) void clip.play().catch(() => {}); };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [source]);

  function toggle() {
    const clip = video.current;
    if (!clip) return;
    if (playing) clip.pause(); else void clip.play().catch(() => {});
    wanted.current = !playing;
    setPlaying(!playing);
  }

  return (
    <>
      <div aria-hidden className="fixed inset-0 -z-10 bg-ink">
        <picture>
          <source media="(max-aspect-ratio: 3/4)" srcSet="/welcome/poster-tall.webp" />
          <img src="/welcome/poster-wide.webp" alt="" className="absolute inset-0 size-full object-cover" />
        </picture>
        {source && <video ref={video} src={source} muted loop playsInline preload="auto" className="absolute inset-0 size-full object-cover" />}
        <div className="absolute inset-0" style={{ background: "color-mix(in srgb, var(--shadow) 45%, transparent)" }} />
      </div>
      {source && (
        <button type="button" onClick={toggle} className="fixed right-3 bottom-3 z-10 min-h-11 rounded-md border-2 border-ink bg-card px-3 text-sm font-semibold shadow-stamp-sm hover:bg-soft">
          {playing ? "Pause video" : "Play video"}
        </button>
      )}
    </>
  );
}
