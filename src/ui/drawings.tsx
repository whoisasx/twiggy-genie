import type { ReactNode } from "react";

/** Small pen drawings for dishes. The data has no photos, so a dish gets the drawing that fits its name, or else its cuisine. */
const BOWL = "M7 25h34a17 15 0 0 1-34 0z";
const STEAM = "M19 19c-3-4 3-6 0-10M28 19c-3-4 3-6 0-10";

export const DRAWINGS: Record<string, ReactNode> = {
  dosa: <><path d="M5 31c1-9 29-18 38-11c1 7-27 18-38 11z" /><path d="M12 29c8-1 18-5 25-9" /><circle cx="38" cy="36" r="5" /></>,
  pot: <><path d="M10 23h28v7a10 10 0 0 1-10 10h-8a10 10 0 0 1-10-10z" /><path d="M7 23h34M21 17h6M5 28h5M38 28h5" /><path d="M24 12c-2-3 2-4 0-7" /></>,
  glass: <><path d="M15 15h18l-3 26H18z" /><path d="M16.5 24h15" /><path d="M21 10c-2-3 2-4 0-7M28 10c-2-3 2-4 0-7" /></>,
  noodles: <><path d={BOWL} /><path d="M31 5 23 25M38 8 28 25" /><path d="M12 25c2-5 6-5 8 0M19 25c2-6 7-6 9 0" /></>,
  sweet: <><circle cx="16" cy="32" r="8" /><circle cx="32" cy="32" r="8" /><circle cx="24" cy="18" r="8" /><path d="M22 16h.01M27 19h.01M14 31h.01M33 30h.01" /></>,
  bread: <><path d="M25 6c12 4 17 20 7 31c-11 6-24-5-20-18c2-6 6-11 13-13z" /><path d="M22 17h.01M29 23h.01M20 28h.01M27 32h.01" /></>,
  bun: <><path d="M7 23a17 13 0 0 1 34 0z" /><path d="M6 29h36" /><path d="M9 34h30a5 5 0 0 1-5 7H14a5 5 0 0 1-5-7z" /><path d="M19 15h.01M26 13h.01M31 17h.01" /></>,
  fish: <><path d="M5 24c8-13 23-13 31 0c-8 13-23 13-31 0z" /><path d="M36 24l8-8v16z" /><path d="M14 22h.01M22 17c3 4 3 10 0 14" /></>,
  salad: <><path d={BOWL} /><path d="M24 25c-8-8-2-16 8-17c1 9-2 14-8 17z" /><path d="M24 25c2-5 4-8 7-12M12 25c0-5 3-8 8-8" /></>,
  curry: <><path d={BOWL} /><path d={STEAM} /></>,
};

const BY_NAME: [RegExp, keyof typeof DRAWINGS][] = [
  [/dosa|uttapam|appam|chilla|crepe/i, "dosa"],
  [/biryani|pulao|rice|khichdi|idli|upma|pongal/i, "pot"],
  [/chai|tea|coffee|lassi|juice|shake|smoothie|soda|sharbat|cooler|drink/i, "glass"],
  [/noodle|chow|hakka|ramen|manchurian|momo|thukpa|pasta/i, "noodles"],
  [/gulab|jamun|ladoo|laddu|rasgulla|halwa|kheer|barfi|jalebi|kulfi|ice cream|cake|brownie|sweet|payasam|rasmalai/i, "sweet"],
  [/naan|roti|paratha|kulcha|bhatura|puri|poori|thepla/i, "bread"],
  [/pav|burger|vada|sandwich|roll|frankie|wrap|kachori|samosa|tikki|chaat|bhel/i, "bun"],
  [/fish|prawn|crab|pomfret|surmai|seafood|squid/i, "fish"],
  [/salad|bowl|sprout|quinoa|oats/i, "salad"],
];

const BY_CUISINE: Record<string, keyof typeof DRAWINGS> = {
  "South Indian": "dosa", Chinese: "noodles", Biryani: "pot", "Street Food": "bun", Healthy: "salad", Desserts: "sweet", "North Indian": "curry", Seafood: "fish",
};

export function DishDrawing({ name, cuisine, className = "size-11" }: { name: string; cuisine: string; className?: string }) {
  const key = BY_NAME.find(([pattern]) => pattern.test(name))?.[1] ?? BY_CUISINE[cuisine] ?? "curry";
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={`shrink-0 text-pen ${className}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      {DRAWINGS[key]}
    </svg>
  );
}

/** A delivery scooter, facing right. */
export function Scooter({ className = "" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 64 44" className={className} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="9" width="15" height="14" rx="2" fill="var(--stamp)" />
      <path d="M18 27h21l7-17h8" stroke="var(--pen)" strokeWidth="5" />
      <circle cx="31" cy="8" r="5" fill="var(--ink)" />
      <path d="M29 14l-2 12h10" stroke="var(--ink)" strokeWidth="5" />
      <circle cx="15" cy="34" r="6" fill="var(--card)" stroke="var(--ink)" strokeWidth="3" />
      <circle cx="49" cy="34" r="6" fill="var(--card)" stroke="var(--ink)" strokeWidth="3" />
    </svg>
  );
}
