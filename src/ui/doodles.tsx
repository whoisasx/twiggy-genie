import type { CSSProperties } from "react";

/** Small pen marks, each drawn in a 40 by 40 box. */
const MARKS = {
  squiggle: <path d="M3 22c3-9 6-9 8.500 0s5.500 9 8.500 0 5.500-9 8.500 0 5 8 8 1" />,
  zigzag: <path d="M4 29l6-16 6 13 6-15 6 13 7-13" />,
  ring: <circle cx="20" cy="20" r="7" />,
  dot: <circle cx="20" cy="20" r="5" fill="currentColor" stroke="none" />,
  arc: <path d="M5 13c5 14 25 14 30 0" />,
  dash: <path d="M11 31L29 9" />,
  cross: <path d="M12 12l16 16M28 12L12 28" />,
} as const;

const GREEN = "var(--pen)";
const RED = "var(--stamp)";
const GOLD = "#d99a1c";

type Mark = [shape: keyof typeof MARKS, left: number, top: number, size: number, turn: number, colour: string];

/**
 * Where each mark sits, in percent of the layer. They keep to the sides and the gaps, so the middle
 * column, where the words are, stays calm.
 */
const HERO: Mark[] = [
  ["squiggle", 4, 12, 58, -8, GREEN], ["ring", 9, 34, 22, 0, GOLD], ["dot", 15, 22, 14, 0, RED], ["arc", 3, 52, 40, 10, GOLD],
  ["zigzag", 8, 72, 52, -14, RED], ["dash", 17, 60, 30, 0, GREEN], ["dot", 21, 80, 12, 0, GREEN], ["ring", 2, 84, 18, 0, RED],
  ["zigzag", 88, 10, 50, 12, GOLD], ["dot", 82, 24, 14, 0, GREEN], ["ring", 94, 30, 20, 0, RED], ["dash", 86, 42, 32, 90, GOLD],
  ["squiggle", 90, 58, 56, 6, RED], ["arc", 80, 70, 40, -12, GREEN], ["dot", 95, 80, 12, 0, GOLD], ["cross", 96, 66, 18, 8, GREEN],
  ["ring", 30, 6, 16, 0, GREEN], ["dot", 70, 8, 11, 0, RED],
];
// The chat is full of words, so its marks are fewer and sit where lines of text usually end.
const CHAT: Mark[] = [
  ["squiggle", 46, 9, 48, -8, GREEN], ["dot", 57, 30, 12, 0, RED], ["arc", 52, 52, 36, 10, GOLD], ["ring", 58, 72, 18, 0, GREEN],
  ["zigzag", 48, 88, 42, 12, RED], ["dot", 40, 20, 10, 0, GOLD], ["dash", 44, 66, 26, 0, GREEN],
  ["zigzag", 90, 12, 44, -10, RED], ["dot", 95, 50, 12, 0, GOLD], ["arc", 88, 68, 36, -10, GREEN], ["ring", 93, 90, 18, 0, RED],
  ["squiggle", 78, 82, 44, 6, GOLD],
];

/**
 * A faded layer of small pen marks that drift a little, behind the page. Decoration only:
 * hidden from screen readers, never in the way of a click, and still when the device asks for less motion.
 */
export function Doodles({ where }: { where: "hero" | "chat" }) {
  const marks = where === "hero" ? HERO : CHAT;
  return (
    <div aria-hidden className={`doodles pointer-events-none absolute inset-x-0 top-0 -z-10 overflow-hidden ${where === "hero" ? "h-[43rem] opacity-45 dark:opacity-30" : "bottom-0 opacity-25 dark:opacity-15"}`}>
      {marks.map(([shape, left, top, size, turn, colour], i) => (
        <svg key={i} viewBox="0 0 40 40" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={shape === "ring" ? 3.4 : 3} strokeLinecap="round" strokeLinejoin="round"
          // Small screens have no free sides, so only a few of the small marks are kept there.
          className={`absolute ${i % 2 || size > 40 ? "hidden sm:block" : ""}`}
          style={{ left: `${left}%`, top: `${top}%`, color: colour, "--turn": `${turn}deg`, animationDuration: `${7 + (i % 5)}s`, animationDelay: `${-(i * 1.3) % 9}s` } as CSSProperties}>
          {MARKS[shape]}
        </svg>
      ))}
    </div>
  );
}
