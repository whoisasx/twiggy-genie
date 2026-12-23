"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { VegType } from "../domain/types";

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

type Look = "main" | "quiet" | "text";
const LOOKS: Record<Look, string> = {
  // The one loud action on a screen: blue ink with a hard shadow, like a stamped label.
  main: "bg-pen text-on-pen shadow-stamp-sm hover:-translate-y-px active:translate-x-0.5 active:translate-y-0.5 active:shadow-none",
  quiet: "border-[1.5px] border-ink text-ink hover:bg-soft",
  text: "text-pen underline decoration-2 underline-offset-4 hover:decoration-stamp",
};

export function Button({ look = "main", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look }) {
  return <button type="button" {...props} className={`min-h-11 rounded-md px-4 py-2 font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 disabled:shadow-none ${LOOKS[look]} ${className}`} />;
}

/** The mark printed on food packets in India: a green dot for veg, a brown triangle for non-veg. Egg gets the yellow dot shops use. */
export function VegMark({ type, big = false }: { type: VegType; big?: boolean }) {
  const [colour, name] = type === "veg" ? ["#1a8f3c", "Veg"] : type === "egg" ? ["#c98a00", "Contains egg"] : ["#8c3a1a", "Non-veg"];
  return (
    <span role="img" aria-label={name} title={name} className={`inline-grid shrink-0 place-items-center border-[1.5px] bg-white ${big ? "size-5" : "size-3.5"}`} style={{ borderColor: colour }}>
      {type === "nonveg"
        ? <svg aria-hidden viewBox="0 0 10 10" className={big ? "size-3" : "size-2"}><path d="M5 1.2 9.2 8.6H.8Z" fill={colour} /></svg>
        : <span className={`rounded-full ${big ? "size-2.5" : "size-1.5"}`} style={{ background: colour }} />}
    </span>
  );
}

/** The brand: the veg mark every Indian shopper knows, with a genie's wisp rising from the dot. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <svg aria-hidden viewBox="0 0 28 28" className="size-7">
        <rect x="2" y="2" width="24" height="24" fill="var(--card)" stroke="var(--pen)" strokeWidth="2.5" />
        <circle cx="14" cy="17" r="4.5" fill="var(--stamp)" />
        <path d="M14 12c-3-3 3-4 0-7.5" fill="none" stroke="var(--stamp)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span className="sign text-2xl">twiggy</span>
    </span>
  );
}

/** Spice from 0 to 5, as filled chillies' worth of dots. */
export function Spice({ level }: { level: number }) {
  if (level <= 0) return null;
  return (
    <span role="img" aria-label={`Spice ${level} of 5`} title={`Spice ${level} of 5`} className="inline-flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => <span key={n} className={`h-2.5 w-1 rounded-full ${n <= level ? "bg-stamp" : "bg-line"}`} />)}
    </span>
  );
}

/** A red rubber stamp, slightly crooked, as on a paid bill. */
export function Stamp({ children, thump = false }: { children: ReactNode; thump?: boolean }) {
  return (
    <span className={`sign inline-block -rotate-[9deg] rounded-sm border-[3px] border-double border-stamp px-2 py-1 text-sm uppercase tracking-wider text-stamp ${thump ? "animate-thump" : ""}`}>
      {children}
    </span>
  );
}

export function Dialog({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog?.open) dialog?.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className="sheet max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-xl bg-card p-5 text-ink shadow-2xl">
      <div className="mb-4 flex items-center justify-between gap-4">
        {/* The heading takes the first focus, so no button opens with a ring around it. */}
        <h2 tabIndex={-1} autoFocus className="sign text-3xl outline-none">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-10 place-items-center rounded-md text-2xl hover:bg-soft">×</button>
      </div>
      {open && children}
    </dialog>
  );
}

const BULLET = /^\s*(?:[-•*]|\d+[.)])\s+/;

/** Shows **bold**, *italic*, lists and headings. Everything else stays plain text, so replies can't inject HTML. */
export function RichText({ text }: { text: string }) {
  const italic = (part: string) => part.split(/(?<![*\w])\*([^*\n]+?)\*(?![*\w])/g).map((piece, i) => (i % 2 ? <em key={i}>{piece}</em> : piece));
  const bold = (line: string) => line.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : <span key={i}>{italic(part)}</span>));
  const blocks: { list: boolean; lines: string[] }[] = [];
  for (const raw of text.trim().split("\n")) {
    // A heading becomes a bold line. The chat is too narrow for real headings.
    const line = raw.replace(/^\s*#{1,6}\s+(.+?)\s*$/, (_, title: string) => (title.includes("**") ? title : `**${title}**`));
    const list = BULLET.test(line);
    const last = blocks.at(-1);
    const content = list ? line.replace(BULLET, "") : line;
    if (!line.trim()) blocks.push({ list: false, lines: [] });
    else if (last && last.list === list && last.lines.length > 0) last.lines.push(content);
    else blocks.push({ list, lines: [content] });
  }
  return (
    <div className="space-y-2 break-words">
      {blocks.filter((block) => block.lines.length > 0).map((block, i) => block.list
        ? <ul key={i} className="list-disc space-y-1 pl-5 marker:text-stamp">{block.lines.map((line, j) => <li key={j}>{bold(line)}</li>)}</ul>
        : <p key={i} className="whitespace-pre-line">{block.lines.map((line, j) => <span key={j}>{j > 0 && "\n"}{bold(line)}</span>)}</p>)}
    </div>
  );
}

/** Switches between the light and dark colours and remembers the choice on this device. */
export function ThemeButton({ className = "" }: { className?: string }) {
  const flip = () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch { /* Private browsing: the choice lasts for this visit only. */ }
  };
  return (
    <button type="button" onClick={flip} aria-label="Switch between light and dark colours" title="Light or dark" className={`grid size-9 place-items-center rounded-full text-muted transition hover:bg-soft hover:text-ink ${className}`}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-[1.125rem]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path className="dark:hidden" d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />
        <g className="hidden dark:block"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></g>
      </svg>
    </button>
  );
}

/** An address or command in a box, with a small button that copies it. */
export function CopyLine({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "selected">("idle");
  const code = useRef<HTMLElement>(null);
  const show = (next: "copied" | "selected") => {
    setState(next);
    setTimeout(() => setState("idle"), 2500);
  };
  // Some browsers refuse to copy for a page. Then the address is selected instead, ready for Ctrl+C.
  const select = () => {
    if (!code.current) return;
    const range = document.createRange();
    range.selectNodeContents(code.current);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    show("selected");
  };
  const copy = () => {
    if (!navigator.clipboard) return select();
    navigator.clipboard.writeText(text).then(() => show("copied"), select);
  };
  const copied = state === "copied";
  return (
    <div className="flex w-fit max-w-full items-center gap-1 rounded-md border border-current/25 py-1 pr-1 pl-3">
      <code ref={code} className="min-w-0 overflow-x-auto py-1 font-mono text-sm whitespace-nowrap">{text}</code>
      <button type="button" onClick={copy} aria-label={label} title={label} className="flex h-8 shrink-0 items-center gap-1.5 rounded px-2 text-sm font-semibold transition hover:bg-current/10">
        <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {copied ? <path d="M5 12.500l4.500 4.500L19 7.500" /> : <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>}
        </svg>
        <span aria-live="polite">{copied ? "Copied" : state === "selected" ? "Press Ctrl+C" : "Copy"}</span>
      </button>
    </div>
  );
}
