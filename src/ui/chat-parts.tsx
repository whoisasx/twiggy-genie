"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import type { FoundDish, Preview, Step } from "../genie/events";
import type { CartView } from "../services/cart";
import { DishDrawing } from "./drawings";
import { Button, Spice, Stamp, VegMark, rupees } from "./parts";
import { TalkButton, TalkPanel, type Talk } from "./read-aloud";

/** What Genie did. One plain line while it works; afterwards one line that opens to show every step. */
export function Steps({ steps, live }: { steps: Step[]; live: boolean }) {
  const last = steps.at(-1);
  if (!last) return null;
  if (live) {
    const now = steps.find((step) => step.state === "running") ?? last;
    return (
      <p className="flex items-center gap-2 text-muted">
        <span aria-hidden className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-line border-t-pen" />
        <span className="min-w-0 break-words">{now.label}{now.state === "running" ? "…" : ""}</span>
      </p>
    );
  }
  const failed = steps.some((step) => step.state === "failed");
  const mark = (step: Step) => <span aria-hidden className={step.state === "failed" ? "text-danger" : "text-ok"}>{step.state === "failed" ? "✕" : "✓"}</span>;
  if (steps.length === 1) return <p className="flex gap-2 text-sm text-muted">{mark(last)}<span className="min-w-0 break-words">{last.label}</span></p>;
  return (
    <details className="group text-sm text-muted">
      <summary className="flex min-h-8 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className={failed ? "text-danger" : "text-ok"}>{failed ? "!" : "✓"}</span>
        <span className="min-w-0 break-words">{last.label}</span>
        <span className="shrink-0 underline decoration-dotted underline-offset-4 group-open:hidden">and {steps.length - 1} more</span>
      </summary>
      <ol className="mt-1 space-y-1 pl-1">
        {steps.slice(0, -1).map((step) => <li key={step.id} className="flex gap-2">{mark(step)}<span className="min-w-0 break-words">{step.label}</span></li>)}
      </ol>
    </details>
  );
}

/** One honest reason to pick a dish, worked out from the numbers on screen. */
function reasons(dishes: FoundDish[]): Map<string, string> {
  const out = new Map<string, string>();
  if (dishes.length < 2) return out;
  const only = (value: (dish: FoundDish) => number, best: number) => {
    const hits = dishes.filter((dish) => value(dish) === best);
    return hits.length === 1 ? hits[0] : null;
  };
  const picks: [FoundDish | null, string][] = [
    [only((d) => d.rating, Math.max(...dishes.map((d) => d.rating))), "Top rated"],
    [only((d) => d.price, Math.min(...dishes.map((d) => d.price))), "Cheapest"],
    [only((d) => d.eta_minutes, Math.min(...dishes.map((d) => d.eta_minutes))), "Fastest"],
  ];
  for (const [dish, why] of picks) if (dish && !out.has(dish.id)) out.set(dish.id, why);
  return out;
}

/** Dishes from Genie's search, set like a menu board. Add puts one in the cart at once, without waiting for the AI. */
export function FoundList({ dishes, hidden, cart, busy, said, onAdd, onQuantity }: {
  /** Genie's reply next to this list. Dishes it names come first, so the cards match the words. */
  dishes: FoundDish[]; hidden: number; cart: CartView; busy: boolean; said: string;
  onAdd: (dish: FoundDish, replace: boolean) => void; onQuantity: (dishId: string, quantity: number) => void;
}) {
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const why = reasons(dishes);
  // The cards follow Genie's words: a dish it wrote about (same restaurant and price on one line) comes
  // first, in the order it was written, so "the first one" means the same on screen and in the reply.
  const lines = said.split("\n");
  const line = (dish: FoundDish) => {
    const exact = lines.findIndex((text) => text.includes(dish.restaurant) && text.includes(dish.name) && text.includes(rupees(dish.price)));
    if (exact >= 0) return exact;
    const close = lines.findIndex((text) => text.includes(dish.restaurant) && text.includes(rupees(dish.price)));
    return close >= 0 ? close : lines.findIndex((text) => text.includes(dish.name) && text.includes(rupees(dish.price)));
  };
  const mentioned = dishes.filter((dish) => line(dish) >= 0).sort((a, b) => line(a) - line(b));
  // Without a match, fall back to two per restaurant so the cards still show a real choice.
  const perPlace = new Map<string, number>();
  const rest = dishes.filter((dish) => line(dish) < 0).filter((dish) => {
    const count = (perPlace.get(dish.restaurant_id) ?? 0) + 1;
    perPlace.set(dish.restaurant_id, count);
    return count <= 2;
  });
  const sorted = [...mentioned, ...rest].slice(0, 8);
  const shown = all ? sorted : sorted.slice(0, mentioned.length || 3);
  return (
    <section aria-label="Dishes Genie found" className="animate-rise">
      <ul className="ruled border-y-2 border-ink">
        {shown.map((dish) => {
          const inCart = cart.items.find((item) => item.dish_id === dish.id);
          const otherPlace = cart.restaurant && cart.restaurant.id !== dish.restaurant_id;
          return (
            <li key={dish.id} className="py-3">
              <div className="flex items-start gap-3">
                <DishDrawing name={dish.name} cuisine={dish.cuisine} className="size-10 sm:size-12" />
                <span className="mt-1.5"><VegMark type={dish.veg_type} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-lg leading-snug font-semibold">{dish.name}</p>
                  <p className="text-muted">{dish.restaurant}, {dish.cuisine}</p>
                  <p className="num mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span><span aria-hidden className="text-stamp">★</span> <span className="sr-only">Rated </span>{dish.rating.toFixed(1)}</span>
                    <span>{dish.eta_minutes} min</span>
                    <Spice level={dish.spice_level} />
                    {why.has(dish.id) && <span className="sign text-sm tracking-wide text-stamp uppercase">{why.get(dish.id)}</span>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <p className="sign num text-3xl">{rupees(dish.price)}</p>
                  {inCart ? (
                    <div className="flex items-center rounded-md border-[1.5px] border-ink">
                      <button type="button" disabled={busy} onClick={() => onQuantity(dish.id, inCart.quantity - 1)} aria-label={inCart.quantity === 1 ? `Remove ${dish.name}` : `One less ${dish.name}`} className="grid size-10 place-items-center text-lg hover:bg-soft disabled:opacity-45">−</button>
                      <span className="num w-7 text-center font-semibold" aria-label={`Quantity ${inCart.quantity}`}>{inCart.quantity}</span>
                      <button type="button" disabled={busy || inCart.quantity >= 50} onClick={() => onQuantity(dish.id, inCart.quantity + 1)} aria-label={`One more ${dish.name}`} className="grid size-10 place-items-center text-lg hover:bg-soft disabled:opacity-45">+</button>
                    </div>
                  ) : (
                    <Button look="quiet" disabled={busy} aria-label={`Add ${dish.name}`} className="min-w-20" onClick={() => (otherPlace ? setAsking(dish.id) : onAdd(dish, false))}>Add</Button>
                  )}
                </div>
              </div>
              {asking === dish.id && otherPlace && (
                <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-soft p-2">
                  <span className="mr-auto">Your cart has food from {cart.restaurant?.name}. Start a new cart?</span>
                  <Button look="quiet" disabled={busy} onClick={() => { setAsking(null); onAdd(dish, true); }}>Yes, replace it</Button>
                  <Button look="text" onClick={() => setAsking(null)}>Keep it</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 text-sm text-muted">
        {hidden > 0 ? <p>{hidden} {hidden === 1 ? "dish" : "dishes"} left out for your diet or allergies.</p> : <span />}
        {sorted.length > shown.length && <Button look="text" className="min-h-9 px-0" onClick={() => setAll(true)}>Show {sorted.length - shown.length} more</Button>}
      </div>
    </section>
  );
}

/** How much of the budget an amount uses. */
export function BudgetMeter({ total, budget }: { total: number; budget: number }) {
  const over = total > budget;
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-soft" role="img" aria-label={`${rupees(total)} of your ${rupees(budget)} budget`}>
        <div className={`h-full rounded-full ${over ? "bg-danger" : "bg-pen"}`} style={{ width: `${Math.min(100, (total / budget) * 100)}%` }} />
      </div>
      <p className={`num mt-1 text-sm ${over ? "font-semibold text-danger" : "text-muted"}`}>
        {over ? `${rupees(total - budget)} over your ${rupees(budget)} budget` : `${rupees(budget - total)} left of your ${rupees(budget)} budget`}
      </p>
    </div>
  );
}

/** Seconds until a time, null once it has passed, undefined before the first tick. */
function useSecondsLeft(until: string): number | null | undefined {
  const [left, setLeft] = useState<number>();
  useEffect(() => {
    const tick = () => setLeft(Math.floor((new Date(until).getTime() - Date.now()) / 1000));
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [until]);
  return left === undefined ? undefined : left > 0 ? left : null;
}

/** The order summary, written as a page from a bill book. Nothing is ordered until its button is pressed or the user says yes. */
/** A group order: what each person owes. */
export function SplitList({ split }: { split: NonNullable<CartView["split"]> }) {
  return (
    <div className="num mt-3 rounded-md border border-dashed border-rule px-3 py-2">
      <p className="sign text-sm tracking-widest text-pen uppercase">Split by person</p>
      <ul className="mt-1">
        {split.map((share) => (
          <li key={share.person} className="flex items-baseline justify-between gap-3 py-0.5">
            <span className="min-w-0"><strong>{share.person}</strong> <span className="text-sm text-muted">{share.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span></span>
            <span className="shrink-0 font-semibold">{rupees(share.total)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Bill({ preview, allergens, busy, onYes, onChange }: {
  preview: Preview; allergens: string[]; busy: boolean; onYes: (text: string) => void; onChange: () => void;
}) {
  const approvals = preview.approvals_needed.map((approval) => approval.message);
  const left = useSecondsLeft(preview.expires_at);
  const inFood = [...new Set(preview.items.flatMap((item) => item.allergens))];
  const words = (list: string[]) => list.join(", ").replaceAll("_", " ");
  return (
    <section aria-label="Order summary" className="bill animate-rise max-w-md px-5 pb-5 text-ink">
      <div className="flex items-end justify-between gap-3 border-b-2 border-pen pb-2 text-pen">
        <h3 className="sign text-3xl">{preview.restaurant?.name}</h3>
        <p className="sign shrink-0 text-sm tracking-widest uppercase">Bill</p>
      </div>
      <table className="num w-full">
        <thead>
          <tr className="text-left text-xs tracking-wider text-muted uppercase">
            <th scope="col" className="w-10 py-1.5 font-medium">Qty</th><th scope="col" className="py-1.5 font-medium">Item</th><th scope="col" className="py-1.5 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="ruled border-y border-rule">
          {preview.items.map((item) => (
            <tr key={item.dish_id} className="align-top">
              <td className="py-2">{item.quantity}</td>
              <td className="py-2 pr-2"><span className="mr-2 inline-block translate-y-0.5"><VegMark type={item.veg_type} /></span>{item.name}</td>
              <td className="py-2 text-right">{rupees(item.line_total)}</td>
            </tr>
          ))}
          <tr className="text-muted"><td /><td className="py-2">Delivery and taxes</td><td className="py-2 text-right">{rupees(0)}</td></tr>
        </tbody>
      </table>
      <p className="mt-3 flex items-baseline justify-between gap-3">
        <span className="sign text-xl uppercase">Total</span>
        <span className="sign num text-5xl">{rupees(preview.total)}</span>
      </p>
      {preview.split && <SplitList split={preview.split} />}
      {preview.budget !== null && <div className="mt-2"><BudgetMeter total={preview.total} budget={preview.budget} /></div>}
      <p className="mt-4">About <strong>{preview.eta_minutes} min</strong> to {preview.delivery_address}.</p>
      <div className="mt-3 flex items-center gap-4">
        <Stamp>Checked</Stamp>
        <p className="text-sm">
          {allergens.length > 0 ? `Against your allergies: ${words(allergens)}. ` : "No allergies in your profile. "}
          {inFood.length > 0 ? `These dishes list ${words(inFood)}. ` : "These dishes list no allergens. "}
          <span className="text-muted">Labels only: a kitchen can’t promise there are no traces.</span>
        </p>
      </div>
      {approvals.map((message) => (
        <p key={message} className="mt-3 border-l-4 border-stamp bg-soft px-3 py-2 font-semibold">{message} Genie will ask you once more before ordering.</p>
      ))}
      {left === null ? (
        <div className="mt-5">
          <p className="font-semibold">This bill is more than 10 minutes old, so it can’t be ordered.</p>
          <Button look="quiet" className="mt-2" disabled={busy} onClick={() => onYes("Please show me the order summary again")}>Write a fresh bill</Button>
        </div>
      ) : (
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button className="w-full text-lg sm:w-auto" disabled={busy}
            onClick={() => onYes(approvals.length > 0 ? `Yes, place the order. I agree to this: ${approvals.join(" ")}` : "Yes, place the order.")}>
            {approvals.length > 0 ? `Agree and order for ${rupees(preview.total)}` : `Place order for ${rupees(preview.total)}`}
          </Button>
          <Button look="text" className="px-0" disabled={busy} onClick={onChange}>Change something</Button>
          {left !== undefined && left <= 120 && <span className="num w-full text-sm text-danger">Order within {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}, or ask for a fresh bill.</span>}
        </div>
      )}
    </section>
  );
}

/** The part of the browser's speech recognition that we use. It is not in TypeScript's own list yet. */
interface Listener {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onend: () => void; onerror: (event: { error: string }) => void;
  start(): void; stop(): void; abort(): void;
}

const VOICE_PROBLEMS: Record<string, string> = {
  "not-allowed": "The microphone is blocked. Allow it in your browser's site settings.",
  "service-not-allowed": "The microphone is blocked. Allow it in your browser's site settings.",
  "audio-capture": "No microphone was found.",
  network: "Voice needs an internet connection.",
};

/** Speak instead of typing. The words land in the box, so the user still reads and sends them. */
function useVoice(draft: string, onWords: (text: string) => void) {
  // Asked this way so the server, which has no microphone, and the browser draw the same page at first.
  const supported = useSyncExternalStore(() => () => {}, () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window, () => false);
  const [listening, setListening] = useState(false);
  const listener = useRef<Listener | null>(null);
  const wanted = useRef(false); // True from the tap on the mic until the tap on stop.
  const text = useRef(""); // Everything in the box so far, so new words are added after it.
  const [problem, setProblem] = useState("");

  const listen = () => {
    const scope = window as unknown as Record<string, new () => Listener>;
    const heard = new (scope.SpeechRecognition ?? scope.webkitSpeechRecognition)();
    const before = text.current.trim();
    heard.lang = "en-IN"; // Indian English, which also copes with Hinglish food names.
    heard.interimResults = true;
    heard.continuous = true;
    heard.onresult = (event) => {
      const said = Array.from(event.results, (result) => result[0].transcript.trim()).join(" ");
      text.current = [before, said].filter(Boolean).join(" ");
      onWords(text.current);
    };
    heard.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      wanted.current = false;
      setProblem(VOICE_PROBLEMS[event.error] ?? "Voice stopped working. Please type instead.");
    };
    // Browsers end a session after a few seconds of silence. Until the person taps stop, start another.
    heard.onend = () => {
      if (!wanted.current) return setListening(false);
      try { listen(); } catch { wanted.current = false; setListening(false); }
    };
    listener.current = heard;
    heard.start();
  };
  const stop = () => { wanted.current = false; listener.current?.stop(); setListening(false); };
  /** For sending: words that arrive after this must not land in the box that was just emptied. */
  const cancel = () => {
    wanted.current = false;
    if (listener.current) { listener.current.onresult = () => {}; listener.current.abort(); }
    setListening(false);
  };
  const toggle = () => {
    // Firefox and some phones have no speech recognition. Say so, instead of a mic that isn't there.
    if (!supported) return setProblem("Speaking works in Chrome and Edge. Here you can type.");
    if (listening) return stop();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel(); // Genie stops talking, or the mic would hear it.
    setProblem("");
    text.current = draft;
    wanted.current = true;
    setListening(true);
    try { listen(); } catch { stop(); }
  };
  return { supported, listening, problem, toggle, cancel };
}

/** The text box: words on top, and a quiet row under them with the Tab hint, a small mic and a small send. */
export function Composer({ draft, setDraft, busy, onSend, placeholder, fill = false, inputRef, big = false, talk }: {
  draft: string; setDraft: (text: string) => void; busy: boolean; onSend: (text: string) => void; placeholder: string;
  /** When true the placeholder is a real request: Tab writes it into the empty box. */
  fill?: boolean; inputRef?: RefObject<HTMLTextAreaElement | null>; big?: boolean;
  /** Talk mode, where the page offers it: a spoken conversation that takes over this box while it is on. */
  talk?: Talk;
}) {
  const voice = useVoice(draft, setDraft);
  const submit = (event: FormEvent) => { event.preventDefault(); voice.cancel(); onSend(draft); };
  // Tab never writes a yes: one more key would then place an order nobody read.
  const canFill = fill && !draft && !voice.listening && !/^(yes|haan)\b/i.test(placeholder);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Tab" && !event.shiftKey && canFill) {
      event.preventDefault();
      setDraft(placeholder);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      voice.cancel();
      onSend(draft);
    }
  };
  // While the mic is on, a clock counts up beside the moving bars.
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!voice.listening) return;
    const started = Date.now();
    const tick = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 500);
    return () => { clearInterval(tick); setSeconds(0); };
  }, [voice.listening]);
  const round = "grid size-8 shrink-0 place-items-center rounded-full transition";
  if (talk && talk.phase !== "off") {
    return <div className={`rounded-2xl border-[1.5px] bg-card px-3 py-1 shadow-stamp-sm transition-colors ${talk.phase === "listening" ? "border-danger" : "border-pen"}`}><TalkPanel talk={talk} /></div>;
  }
  const trouble = voice.problem || talk?.problem;
  return (
    <form onSubmit={submit} className={`rounded-2xl border-[1.5px] bg-card px-3 pt-2 pb-2 shadow-stamp-sm transition-colors ${voice.listening ? "border-danger" : "border-line focus-within:border-ink"}`}>
      <textarea ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown} rows={1} maxLength={1000} aria-label="Message to Genie"
        placeholder={voice.listening ? "Speak now…" : placeholder}
        className={`field-sizing-content block max-h-32 min-h-9 w-full resize-none bg-transparent px-1 py-1.5 outline-none placeholder:text-muted ${big ? "text-lg" : ""}`} />
      <div className="mt-1 flex h-8 items-center gap-2">
        {voice.listening ? (
          <p className="flex min-w-0 flex-1 items-center gap-2.5 text-sm font-semibold text-danger" role="status">
            <span aria-hidden className="voice-bars flex h-5 items-center gap-[3px]">{Array.from({ length: 14 }, (_, i) => <span key={i} style={{ animationDelay: `${(i * 137) % 900}ms` }} />)}</span>
            <span className="num">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
            <span className="truncate font-normal text-muted">Listening. Tap stop when done.</span>
          </p>
        ) : (
          <p aria-hidden={!trouble} role={trouble ? "alert" : undefined} className={`min-w-0 flex-1 truncate text-xs ${trouble ? "font-semibold text-danger" : "text-muted"}`}>
            {trouble}
            {!trouble && canFill && <span className="hidden sm:inline"><kbd className="mr-1.5 rounded-[5px] border border-line bg-soft px-1.5 py-px font-sans text-[0.6875rem] font-semibold text-ink">Tab</kbd>to use this</span>}
          </p>
        )}
        {(
          <button type="button" onClick={voice.toggle} aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak your order"}
            title={voice.listening ? "Stop listening" : "Speak your order"} className={`${round} ${voice.listening ? "bg-danger text-card" : "text-muted hover:bg-soft hover:text-ink"}`}>
            {voice.listening
              ? <svg aria-hidden viewBox="0 0 24 24" className="size-3.5" fill="currentColor"><rect x="5" y="5" width="14" height="14" rx="2.5" /></svg>
              : <svg aria-hidden viewBox="0 0 24 24" className="size-[1.125rem]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>}
          </button>
        )}
        {talk && !voice.listening && !draft.trim() && <TalkButton talk={talk} disabled={busy} />}
        <button type="submit" disabled={busy || !draft.trim()} aria-label="Send" title="Send" className={`${round} bg-pen text-on-pen disabled:bg-soft disabled:text-muted`}>
          <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
        </button>
      </div>
    </form>
  );
}
