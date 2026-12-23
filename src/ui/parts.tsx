"use client";

import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { VegType } from "../domain/types";

export const rupees = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;

export function Button({ look = "main", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: "main" | "quiet" }) {
  const style = look === "main" ? "bg-leaf text-on-leaf hover:opacity-90" : "border border-line bg-card text-ink hover:bg-leaf-soft";
  return <button type="button" {...props} className={`min-h-11 rounded-lg px-4 py-2 font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${style} ${className}`} />;
}

/** The green, yellow or brown mark printed on food packets in India. */
export function VegMark({ type }: { type: VegType }) {
  const [colour, name] = type === "veg" ? ["#1a8f3c", "Veg"] : type === "egg" ? ["#c98a00", "Contains egg"] : ["#a3401c", "Non-veg"];
  return (
    <span role="img" aria-label={name} title={name} className="mt-1 inline-grid size-3.5 shrink-0 place-items-center border-[1.5px] bg-white" style={{ borderColor: colour }}>
      <span className="size-1.5 rounded-full" style={{ background: colour }} />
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
    <dialog ref={ref} onClose={onClose} aria-label={title} className="max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl bg-card p-5 text-ink">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="font-display text-xl font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-10 place-items-center rounded-lg text-xl hover:bg-leaf-soft">×</button>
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
        ? <ul key={i} className="list-disc space-y-1 pl-5">{block.lines.map((line, j) => <li key={j}>{bold(line)}</li>)}</ul>
        : <p key={i} className="whitespace-pre-line">{block.lines.map((line, j) => <span key={j}>{j > 0 && "\n"}{bold(line)}</span>)}</p>)}
    </div>
  );
}
