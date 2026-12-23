"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent } from "react";
import type { Allergen } from "../domain/types";
import { applyEvent, type ChatItem, type GenieEvent, type Preview, type Step } from "../genie/events";
import type { CartView } from "../services/cart";
import type { OrderView } from "../services/orders";
import { api, sendMessage } from "./api";
import { CartPanel } from "./cart-panel";
import { ConnectAssistant, ProfileEditor } from "./dialogs";
import { OrderCard } from "./order-card";
import { Button, Dialog, RichText, rupees } from "./parts";
import type { ProfileForm } from "./profile-fields";

const ANY_TIME = ["Something spicy under ₹300, within 45 minutes", "Kuch meetha khana hai"];

/** A greeting and ideas that fit the hour, on the visitor's own clock. */
function forHour(hour: number): { greeting: string; ideas: string[] } {
  if (hour >= 5 && hour < 11) return { greeting: "Good morning. Breakfast?", ideas: ["A quick South Indian breakfast", "Something light under ₹200", ...ANY_TIME] };
  if (hour >= 11 && hour < 16) return { greeting: "What’s for lunch?", ideas: ["A light lunch for two", "A filling lunch under ₹250", ...ANY_TIME] };
  if (hour >= 16 && hour < 19) return { greeting: "Time for a snack?", ideas: ["Chai-time street food snacks", "Something sweet under ₹150", ...ANY_TIME] };
  if (hour >= 19 && hour < 23) return { greeting: "What do you feel like for dinner?", ideas: ["Dinner for two under ₹600", "What’s good near me tonight?", ...ANY_TIME] };
  return { greeting: "Late-night cravings?", ideas: ["Whatever gets here fastest", "A late-night dessert", ...ANY_TIME] };
}

const isActive = (order: OrderView) => order.status !== "DELIVERED" && order.status !== "CANCELLED";
const sameItems = (preview: Preview, cart: CartView) =>
  JSON.stringify(preview.items.map((i) => [i.dish_id, i.quantity])) === JSON.stringify(cart.items.map((i) => [i.dish_id, i.quantity]));

export function GenieApp(initial: { profile: ProfileForm; cart: CartView; orders: OrderView[]; items: ChatItem[] }) {
  const [profile, setProfile] = useState(initial.profile);
  const [cart, setCart] = useState(initial.cart);
  const [orders, setOrders] = useState(initial.orders);
  const [items, setItems] = useState(initial.items);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [open, setOpen] = useState<"profile" | "connect" | "cart" | null>(null);
  const [retry, setRetry] = useState("");
  const [spoken, setSpoken] = useState("");
  // The server doesn't know the visitor's clock, so it renders no greeting and the browser fills it in.
  const hour = useSyncExternalStore(() => () => {}, () => new Date().getHours(), () => -1);
  const moment = hour < 0 ? null : forHour(hour);
  const end = useRef<HTMLDivElement>(null);
  /** False while the user has scrolled up to read, so a streaming reply doesn't pull them back down. */
  const following = useRef(true);

  const saveOrder = (order: OrderView) => setOrders((all) => [order, ...all.filter((o) => o.order_id !== order.order_id)]
    .sort((a, b) => b.placed_at.localeCompare(a.placed_at)));
  const current = orders.find(isActive);
  const trackedId = current?.order_id;

  // The server pushes every status change, so tracking needs no refresh.
  useEffect(() => {
    if (!trackedId) return;
    const source = new EventSource(`/api/orders/${trackedId}/events`);
    source.onmessage = (event) => {
      const order = JSON.parse(event.data) as OrderView;
      saveOrder(order);
      if (!isActive(order)) source.close();
    };
    return () => source.close();
  }, [trackedId]);

  useEffect(() => { if (following.current) end.current?.scrollIntoView({ block: "end" }); }, [items]);

  const showProblem = (problem: unknown) => setItems((all) => applyEvent(all, { type: "error", message: (problem as Error).message }));

  function onEvent(event: GenieEvent) {
    if (event.type === "cart") setCart(event.cart);
    if (event.type === "order") saveOrder(event.order);
    if (event.type === "allergens") setProfile((p) => ({ ...p, allergens: event.allergens as Allergen[] }));
    setItems((all) => applyEvent(all, event));
  }

  async function send(text: string) {
    if (busy || !text.trim()) return;
    setBusy(true);
    setDraft("");
    setOpen(null);
    setRetry("");
    following.current = true;
    setItems((all) => applyEvent(all, { type: "user", text: text.trim() }));
    let reply = "";
    let failed = false;
    try {
      await sendMessage(text.trim(), (event) => {
        if (event.type === "text") reply += event.delta;
        if (event.type === "error") failed = true;
        onEvent(event);
      });
      setCart(await api<CartView>("GET", "/api/cart"));
    } catch (problem) {
      failed = true;
      showProblem(problem);
    }
    if (failed) setRetry(text.trim());
    else setSpoken(reply.replaceAll("*", "")); // Read out by screen readers once, when the reply is complete.
    setBusy(false);
  }

  /** For small changes that don't need the AI. */
  async function change(work: () => Promise<void>) {
    setChanging(true);
    try {
      await work();
    } catch (problem) {
      showProblem(problem);
      setOpen(null);
    }
    setChanging(false);
  }

  const locked = busy || changing;
  const lastPreview = items.findLastIndex((item) => item.kind === "preview");
  const ordered = items.findLastIndex((item) => item.kind === "order") > lastPreview;
  const count = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const past = orders.filter((order) => !isActive(order)).slice(0, 3);
  const history = past.length > 0 && (
    <section>
      <h2 className="mb-3 font-display text-xl font-bold">Past orders</h2>
      <ul className="space-y-3">
        {past.map((order) => {
          const what = order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ");
          return (
            <li key={order.order_id} className="rounded-2xl border border-line bg-card p-3">
              <p className="font-semibold">{order.restaurant.name} <span className="font-normal text-muted">· {rupees(order.total)}{order.status === "CANCELLED" ? " · cancelled" : ""}</span></p>
              <p className="text-sm text-muted">{what}</p>
              <Button look="quiet" className="mt-2" disabled={locked} onClick={() => send(`Order again: ${what} from ${order.restaurant.name}`)}>Order again</Button>
            </li>
          );
        })}
      </ul>
    </section>
  );

  const cartPanel = (
    <CartPanel cart={cart} busy={locked} onOrder={() => send("Please show me the order summary")}
      onQuantity={(dish_id, quantity) => change(async () => setCart(await api("PATCH", "/api/cart", { dish_id, quantity })))} />
  );
  // Shown at the side on a big screen and in a dialog on a phone.
  const panel = (
    <>
      {current && (
        <OrderCard order={current} busy={locked}
          onCancel={() => change(async () => saveOrder(await api("POST", `/api/orders/${current.order_id}/cancel`)))} />
      )}
      <section>
        <h2 className="mb-3 font-display text-xl font-bold">Your cart</h2>
        {cartPanel}
      </section>
      {history}
    </>
  );
  return (
    <div className="mx-auto grid h-dvh max-w-7xl grid-rows-[auto_1fr] lg:grid-cols-[1fr_23rem]">
      <header className="flex items-center border-b border-line px-3 py-2 sm:gap-x-1 sm:px-4 lg:col-span-2">
        <h1 className="mr-auto font-display text-lg font-bold text-leaf sm:text-xl"><span className="max-sm:sr-only">Twiggy </span>Genie</h1>
        <HeaderButton disabled={locked || items.length === 0} onClick={() => change(async () => { await api("POST", "/api/chat/new"); setItems([]); })}>New chat</HeaderButton>
        <HeaderButton onClick={() => setOpen("connect")}>Connect<span className="max-sm:hidden"> AI</span></HeaderButton>
        <HeaderButton onClick={() => setOpen("profile")}>Profile</HeaderButton>
        <HeaderButton onClick={() => change(async () => { await api("POST", "/api/auth/logout"); window.location.reload(); })}>Log out</HeaderButton>
      </header>

      <main className="flex min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6"
          onScroll={(event) => { const box = event.currentTarget; following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80; }}>
          <div className="mx-auto max-w-2xl space-y-4">
            {items.length === 0 && (
              <div className="py-8">
                <h2 className="font-display text-3xl font-bold text-balance">{moment?.greeting ?? "What do you feel like eating?"}</h2>
                <p className="mt-2 text-muted">Delivering to {profile.address}, {profile.city}.</p>
                <div className="mt-6 flex min-h-24 flex-wrap content-start gap-2">
                  {moment?.ideas.map((idea) => <Button key={idea} look="quiet" className="text-left font-normal" onClick={() => send(idea)}>{idea}</Button>)}
                </div>
                <button type="button" onClick={() => setOpen("connect")} className="mt-8 block w-full rounded-2xl border border-line bg-card p-4 text-left hover:bg-leaf-soft">
                  <strong className="block">Order from Claude, Cursor or your own AI assistant</strong>
                  <span className="text-muted">Twiggy is also an MCP server. Connect it and the same safety rules follow you there.</span>
                </button>
              </div>
            )}
            {items.map((item, i) => {
              switch (item.kind) {
                case "user": return <p key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-leaf px-4 py-2.5 break-words whitespace-pre-wrap text-on-leaf">{item.text}</p>;
                case "genie": return <RichText key={i} text={item.text} />;
                case "steps": return <Steps key={i} steps={item.steps} />;
                case "error": return (
                  <div key={i} role="alert" className="font-semibold text-danger">
                    <p>{item.text}</p>
                    {retry && !busy && i === items.length - 1 && <Button look="quiet" className="mt-2" onClick={() => send(retry)}>Try again</Button>}
                  </div>
                );
                case "order": return <OrderCard key={i} order={orders.find((o) => o.order_id === item.order.order_id) ?? item.order} />;
                case "preview": return i === lastPreview && !ordered && sameItems(item.preview, cart)
                  ? <PreviewCard key={i} preview={item.preview} allergens={profile.allergens} busy={locked} onYes={send} /> : null;
              }
            })}
            {busy && items.at(-1)?.kind !== "genie" && <p className="animate-pulse text-muted">Genie is working on it…</p>}
            <div ref={end} />
            <p aria-live="polite" className="sr-only">{spoken}</p>
          </div>
        </div>

        {(count > 0 || current) && (
          <button type="button" onClick={() => setOpen("cart")} className="mx-4 mb-2 flex min-h-11 items-center justify-between rounded-lg bg-leaf-soft px-4 font-semibold lg:hidden">
            <span>{count > 0 ? `${count} ${count === 1 ? "item" : "items"} · ${rupees(cart.total)}` : `Order arriving in ${current?.minutes_left} min`}</span>
            <span className="text-leaf">{count > 0 ? "View cart" : "View order"}</span>
          </button>
        )}
        <Composer draft={draft} setDraft={setDraft} busy={busy} onSend={send} />
      </main>

      <aside className="hidden min-h-0 space-y-6 overflow-y-auto border-l border-line p-5 lg:block">
        {panel}
      </aside>

      <Dialog title="Your food" open={open === "cart"} onClose={() => setOpen(null)}><div className="space-y-6">{panel}</div></Dialog>
      <Dialog title="Your profile" open={open === "profile"} onClose={() => setOpen(null)}>
        <ProfileEditor profile={profile} onSaved={(saved) => { setProfile(saved); setOpen(null); change(async () => setCart(await api("GET", "/api/cart"))); }} />
      </Dialog>
      <Dialog title="Connect your AI assistant" open={open === "connect"} onClose={() => setOpen(null)}><ConnectAssistant /></Dialog>
    </div>
  );
}

function HeaderButton(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className="min-h-11 rounded-lg px-2 text-sm whitespace-nowrap font-semibold hover:bg-leaf-soft disabled:opacity-40 sm:px-3 sm:text-base" />;
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ul className="space-y-1 border-l-2 border-line pl-3 text-sm text-muted">
      {steps.map((step) => (
        <li key={step.id} className="flex gap-2">
          {step.state === "running"
            ? <span aria-hidden className="mt-1 size-3 shrink-0 animate-spin rounded-full border-2 border-line border-t-leaf" />
            : <span aria-hidden className={step.state === "failed" ? "text-danger" : "text-leaf"}>{step.state === "ok" ? "✓" : "✕"}</span>}
          <span className="min-w-0 break-words">{step.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** Minutes and seconds until a time, or null once it has passed. Ticks every second. */
function useCountdown(until: string): string | null {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setLeft(Math.floor((new Date(until).getTime() - Date.now()) / 1000));
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [until]);
  if (left === null) return "";
  return left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : null;
}

function PreviewCard({ preview, allergens, busy, onYes }: { preview: Preview; allergens: string[]; busy: boolean; onYes: (text: string) => void }) {
  const approvals = preview.approvals_needed.map((approval) => approval.message);
  const timeLeft = useCountdown(preview.expires_at);
  const inFood = [...new Set(preview.items.flatMap((item) => item.allergens))];
  return (
    <section aria-label="Order summary" className="rounded-2xl border-2 border-leaf bg-card p-4">
      <h3 className="font-display text-lg font-bold">Ready to order from {preview.restaurant?.name}</h3>
      <ul className="mt-2">
        {preview.items.map((item) => (
          <li key={item.dish_id} className="flex justify-between gap-3"><span>{item.quantity} × {item.name}</span><span className="tabular-nums">{rupees(item.line_total)}</span></li>
        ))}
      </ul>
      <p className="mt-2 flex justify-between border-t border-line pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{rupees(preview.total)}</span></p>
      <p className="mt-1 text-muted">{preview.eta_minutes} min to {preview.delivery_address}</p>
      <p className="mt-2 text-sm">
        {allergens.length > 0
          ? `Checked against your allergies: ${allergens.join(", ").replaceAll("_", " ")}. `
          : "No allergies in your profile. "}
        {inFood.length > 0 ? `These dishes list: ${inFood.join(", ").replaceAll("_", " ")}. ` : "These dishes list no allergens. "}
        <span className="text-muted">Labels only: a kitchen can’t promise there are no traces.</span>
      </p>
      {approvals.map((message) => <p key={message} className="mt-2 rounded-lg bg-turmeric px-3 py-2 font-semibold text-[#17211b]">{message} Genie will ask you once more before ordering.</p>)}
      {timeLeft === null ? (
        <div className="mt-4">
          <p className="font-semibold">This summary has expired, so it can’t be ordered.</p>
          <Button look="quiet" className="mt-2" disabled={busy} onClick={() => onYes("Please show me the order summary again")}>Show a fresh summary</Button>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button className="w-full sm:w-auto" disabled={busy}
            onClick={() => onYes(approvals.length > 0 ? `Yes, place the order. I agree to this: ${approvals.join(" ")}` : "Yes, place the order.")}>
            {approvals.length > 0 ? `Agree and order for ${rupees(preview.total)}` : `Place order for ${rupees(preview.total)}`}
          </Button>
          {timeLeft && <span className="text-sm text-muted tabular-nums">Valid for {timeLeft}</span>}
        </div>
      )}
    </section>
  );
}

/** The part of the browser's speech recognition that we use. It is not in TypeScript's own list yet. */
interface Listener {
  lang: string; interimResults: boolean;
  onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onend: () => void; onerror: () => void;
  start(): void; stop(): void;
}

/** Speak instead of typing. The words land in the box, so the user still reads and sends them. */
function useVoice(onWords: (text: string) => void) {
  // Asked this way so the server, which has no microphone, renders no button and the page still matches.
  const supported = useSyncExternalStore(() => () => {}, () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window, () => false);
  const [listening, setListening] = useState(false);
  const listener = useRef<Listener | null>(null);
  const toggle = () => {
    if (listening) return listener.current?.stop();
    const scope = window as unknown as Record<string, new () => Listener>;
    const heard = new (scope.SpeechRecognition ?? scope.webkitSpeechRecognition)();
    heard.lang = "en-IN"; // Indian English, which also copes with Hinglish food names.
    heard.interimResults = true;
    heard.onresult = (event) => onWords(Array.from(event.results, (result) => result[0].transcript).join(" "));
    heard.onend = heard.onerror = () => setListening(false);
    listener.current = heard;
    setListening(true);
    heard.start();
  };
  return { supported, listening, toggle };
}

function Composer({ draft, setDraft, busy, onSend }: { draft: string; setDraft: (text: string) => void; busy: boolean; onSend: (text: string) => void }) {
  const voice = useVoice(setDraft);
  const submit = (event: FormEvent) => { event.preventDefault(); onSend(draft); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSend(draft);
    }
  };
  return (
    <form onSubmit={submit} className="border-t border-line px-4 py-3">
      <div className="mx-auto flex max-w-2xl items-end gap-2">
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKeyDown} rows={1} maxLength={1000} aria-label="Message to Genie"
          placeholder={voice.listening ? "Listening…" : "Tell Genie what you want"} className="field-sizing-content max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-line bg-card px-3 py-2.5" />
        {voice.supported && (
          <Button look="quiet" onClick={voice.toggle} aria-pressed={voice.listening} aria-label={voice.listening ? "Stop listening" : "Speak your order"}
            title={voice.listening ? "Stop listening" : "Speak your order"} className={`px-3 ${voice.listening ? "animate-pulse border-danger text-danger" : ""}`}>
            <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </Button>
        )}
        <Button type="submit" disabled={busy || !draft.trim()}>Send</Button>
      </div>
    </form>
  );
}
