"use client";

import { useState } from "react";
import { DRAWINGS } from "./drawings";

// The scene's own paints. Fixed, so the drawing looks the same in light and dark; a tint dims it in dark mode.
const WALL = "#1d4a2c", DEEP = "#14351f", LEAF = "#2f8f4e", SUN = "#f6b93b", PAPER = "#f4dc6b", CREAM = "#fffdf2";
const RED = "#d9432f", WOOD = "#c9682a", WOOD_LIGHT = "#e08a3c", SKY = "#bfe3d0", TEA = "#b5651d", STEEL = "#cfd6da";

const steam = (x: number, y: number) => (
  <g className="steam" fill="none" stroke={CREAM} strokeWidth="7" strokeLinecap="round">
    <path d={`M${x - 26} ${y}q-14 -18 0 -36`} /><path d={`M${x} ${y - 6}q-14 -18 0 -36`} /><path d={`M${x + 26} ${y}q-14 -18 0 -36`} />
  </g>
);

/** A hanging lamp that sways from its cord. */
const lamp = (x: number, drop: number) => (
  <g className="sway" key={x}>
    <path d={`M${x} 0v${drop}`} stroke={PAPER} strokeWidth="5" />
    <path d={`M${x - 62} ${drop + 56}a62 56 0 0 1 124 0z`} fill={PAPER} />
    <circle cx={x} cy={drop + 62} r="13" fill={CREAM} />
  </g>
);

/** A building: a block with rows of lit windows. */
const block = (x: number, w: number, h: number, fill: string) => (
  <g key={x}>
    <rect x={x} y={640 - h} width={w} height={h} fill={fill} />
    {Array.from({ length: Math.floor(h / 70) }, (_, row) => Array.from({ length: Math.floor(w / 60) }, (_, col) => (
      <rect key={`${row}-${col}`} x={x + 20 + col * 60} y={660 - h + row * 70} width="26" height="34" fill={(row + col) % 3 === 0 ? SUN : CREAM} opacity="0.85" />
    )))}
  </g>
);

const CARDS: [x: number, y: number, tilt: number, key: string, price: string][] = [
  [120, 150, -7, "dosa", "₹120"], [430, 420, 5, "glass", "₹40"], [720, 130, -3, "pot", "₹220"], [1010, 440, 6, "bun", "₹92"], [1290, 160, -5, "sweet", "₹100"],
];

/**
 * The welcome page's backdrop: our own flat drawing in three scenes that take turns over 15 seconds. A table of food,
 * a delivery rider crossing town, then dish cards rising. It is all drawn in code, so it weighs almost nothing.
 * With reduced motion the first scene stays as a still.
 */
export function WelcomeBackdrop() {
  const [playing, setPlaying] = useState(true);
  return (
    <>
      <div aria-hidden className="fixed inset-0 -z-10" style={{ background: WALL }}>
        <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className={`scene size-full opacity-45 ${playing ? "" : "paused"}`}>
          {/* Scene one: a table laid with food, under swaying lamps. */}
          <g className="act act-a">
            <rect width="1600" height="900" fill={WALL} />
            <rect x="1080" y="130" width="380" height="330" fill={SKY} stroke={PAPER} strokeWidth="14" />
            <circle cx="1370" cy="220" r="46" fill={SUN} />
            <path d="M1270 130v330M1080 295h380" stroke={PAPER} strokeWidth="10" />
            <rect x="90" y="250" width="420" height="16" fill={WOOD_LIGHT} />
            {[[120, 70, RED], [210, 96, SUN], [300, 60, LEAF], [390, 86, CREAM]].map(([x, h, fill]) => <rect key={x} x={x} y={250 - (h as number)} width="62" height={h} rx="8" fill={fill as string} />)}
            {lamp(330, 90)}{lamp(800, 150)}{lamp(1250, 70)}
            <rect y="650" width="1600" height="250" fill={WOOD} />
            <rect y="650" width="1600" height="34" fill={WOOD_LIGHT} />
            {/* A potted plant. */}
            <g className="leaf" fill={LEAF}>
              <path d="M120 600c-70-60-80-150-30-210c40 60 60 130 30 210z" /><path d="M130 600c0-90 40-170 110-200c10 80-30 160-110 200z" /><path d="M125 600c-10-110 0-200 20-260c40 80 30 180-20 260z" />
            </g>
            <path d="M60 590h140l-18 100H78z" fill={RED} />
            {/* A bowl of curry. */}
            {steam(470, 560)}
            <path d="M330 610h280a140 110 0 0 1-280 0z" fill={CREAM} />
            <ellipse cx="470" cy="610" rx="140" ry="26" fill={RED} />
            <circle cx="430" cy="606" r="9" fill={LEAF} /><circle cx="500" cy="614" r="7" fill={SUN} />
            {/* A dosa on a steel plate. */}
            <ellipse cx="830" cy="700" rx="190" ry="40" fill={STEEL} />
            <path d="M680 690c20-70 250-120 310-60c0 50-230 110-310 60z" fill={SUN} />
            <path d="M720 684c70-10 170-40 240-76" stroke={WOOD} strokeWidth="7" fill="none" strokeLinecap="round" />
            <circle cx="960" cy="712" r="24" fill={CREAM} /><circle cx="906" cy="722" r="20" fill={LEAF} />
            {/* Two glasses of chai. */}
            {steam(1180, 540)}
            {[1130, 1230].map((x) => <g key={x}><path d={`M${x - 36} 570h72l-12 120h-48z`} fill={CREAM} opacity="0.92" /><path d={`M${x - 31} 612h62l-8 78h-46z`} fill={TEA} /></g>)}
            {/* A thali. */}
            <circle cx="1440" cy="760" r="120" fill={STEEL} />
            <circle cx="1400" cy="720" r="30" fill={RED} /><circle cx="1480" cy="724" r="30" fill={SUN} /><circle cx="1440" cy="800" r="34" fill={CREAM} />
          </g>

          {/* Scene two: a delivery rider crosses town. */}
          <g className="act act-b">
            <rect width="1600" height="900" fill={SKY} />
            <circle cx="1280" cy="170" r="70" fill={SUN} />
            {[[0, 90], [-14, 210]].map(([delay, y]) => (
              <g key={y} className="cloud" style={{ animationDelay: `${delay}s` }} fill={CREAM}>
                <ellipse cx="120" cy={y} rx="110" ry="34" /><ellipse cx="170" cy={(y as number) - 26} rx="64" ry="34" /><ellipse cx="80" cy={(y as number) - 16} rx="50" ry="26" />
              </g>
            ))}
            {block(40, 220, 300, LEAF)}{block(290, 180, 420, WALL)}{block(500, 260, 240, RED)}{block(800, 200, 380, LEAF)}{block(1030, 240, 280, WALL)}{block(1300, 260, 440, LEAF)}
            <path d="M500 400h260l-20 -40h-220z" fill={PAPER} />
            <rect y="640" width="1600" height="260" fill={DEEP} />
            <path className="lane" d="M0 770h1600" stroke={PAPER} strokeWidth="12" strokeDasharray="90 90" />
            <g className="ride">
              <g transform="translate(0 528)"><g className="bob">
                <rect x="10" y="20" width="96" height="92" rx="10" fill={RED} />
                <path d="M30 66h56" stroke={CREAM} strokeWidth="8" strokeLinecap="round" />
                <path d="M106 150h130l44 -110h52" fill="none" stroke={PAPER} strokeWidth="30" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="188" cy="22" r="32" fill={SUN} /><path d="M158 16a32 32 0 0 1 62 0z" fill={RED} />
                <path d="M178 60l-14 78h70" fill="none" stroke={WALL} strokeWidth="32" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M196 76l70 -18" stroke={WALL} strokeWidth="18" strokeLinecap="round" />
                <circle cx="96" cy="196" r="40" fill={CREAM} stroke={WALL} strokeWidth="16" /><circle cx="306" cy="196" r="40" fill={CREAM} stroke={WALL} strokeWidth="16" />
              </g></g>
            </g>
          </g>

          {/* Scene three: dish cards rise into place. */}
          <g className="act act-c">
            <rect width="1600" height="900" fill={WALL} />
            <circle cx="260" cy="760" r="260" fill={DEEP} /><circle cx="1380" cy="140" r="220" fill={DEEP} /><circle cx="860" cy="470" r="120" fill={LEAF} opacity="0.5" />
            {CARDS.map(([x, y, tilt, key, price], i) => (
              <g key={key} className="rise" style={{ "--d": `${i * 0.18}s` } as React.CSSProperties}>
                <g className="float" style={{ "--d": `${i * 0.4}s` } as React.CSSProperties}>
                  <g transform={`translate(${x} ${y}) rotate(${tilt})`}>
                    <rect x="8" y="8" width="230" height="300" fill={DEEP} />
                    <rect width="230" height="300" fill={i % 2 ? PAPER : CREAM} />
                    <g transform="translate(31 26) scale(3.5)" fill="none" stroke={WALL} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">{DRAWINGS[key]}</g>
                    <path d="M26 214h178" stroke={WALL} strokeWidth="5" />
                    <text x="26" y="270" fontSize="50" fontWeight="800" fill={WALL} style={{ fontStretch: "75%" }}>{price}</text>
                    <rect x="150" y="234" width="58" height="42" rx="6" fill={RED} /><path d="M179 244v22M168 255h22" stroke={CREAM} strokeWidth="6" strokeLinecap="round" />
                  </g>
                </g>
              </g>
            ))}
          </g>
        </svg>
        <div className="absolute inset-0 hidden dark:block" style={{ background: "color-mix(in srgb, var(--shadow) 50%, transparent)" }} />
      </div>
      <button type="button" onClick={() => setPlaying(!playing)} className="fixed right-3 bottom-3 z-10 min-h-11 rounded-md border-2 border-ink bg-card px-3 text-sm font-semibold shadow-stamp-sm hover:bg-soft motion-reduce:hidden">
        {playing ? "Pause animation" : "Play animation"}
      </button>
    </>
  );
}
