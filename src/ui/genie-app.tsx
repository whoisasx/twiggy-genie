"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import type { Allergen } from "../domain/types";
import { applyEvent, type ChatItem, type FoundDish, type GenieEvent, type Preview } from "../genie/events";
import type { CartView } from "../services/cart";
import type { OrderView } from "../services/orders";
import type { Weather } from "../services/weather";
import { api, sendMessage } from "./api";
import { CartPanel } from "./cart-panel";
import { Bill, Composer, FoundList, Steps } from "./chat-parts";
import { Doodles } from "./doodles";
import { DRAWINGS } from "./drawings";
import { ConnectAssistant, ProfileEditor } from "./dialogs";
import { OrderCard } from "./order-card";
import { Button, Dialog, Logo, RichText, ThemeButton, rupees } from "./parts";
import type { ProfileForm } from "./profile-fields";
import { useTalk } from "./read-aloud";

const ANY_TIME = ["Something spicy under ₹300, within 45 minutes", "Kuch meetha khana hai"];

/** A greeting and ideas that fit the hour, on the visitor's own clock. */
function forHour(hour: number): { greeting: string; ideas: string[] } {
  if (hour >= 5 && hour < 11) return { greeting: "Good morning. Nashta?", ideas: ["A quick South Indian breakfast", "Something light under ₹200", ...ANY_TIME] };
  if (hour >= 11 && hour < 16) return { greeting: "Lunch time. Kya khayenge?", ideas: ["A light lunch for two", "A filling lunch under ₹250", ...ANY_TIME] };
  if (hour >= 16 && hour < 19) return { greeting: "Chai time. Something with it?", ideas: ["Chai-time street food snacks", "Something sweet under ₹150", ...ANY_TIME] };
  if (hour >= 19 && hour < 23) return { greeting: "Dinner time. Kya khayenge?", ideas: ["Dinner for two under ₹600", "What’s good near me tonight?", ...ANY_TIME] };
  return { greeting: "Still up? Bhookh lagi hai?", ideas: ["Whatever gets here fastest", "A late-night dessert", ...ANY_TIME] };
}

/** Where the welcome page leaves what the visitor typed before they had an account. */
/**
 * The first screen's tiles: a drawing, the cuisine as the data spells it, and what tapping it asks Genie.
 * Only cuisines this user can order from are shown: Bengaluru, for one, has no biryani restaurant.
 */
const CRAVINGS: [drawing: string, cuisine: string, ask: string][] = [
  ["dosa", "South Indian", "South Indian, best rated"], ["pot", "Biryani", "A good biryani"], ["bun", "Street Food", "Street food, something filling"],
  ["noodles", "Chinese", "Chinese, not too spicy"], ["sweet", "Desserts", "Kuch meetha khana hai"], ["salad", "Healthy", "Something light and healthy"],
  ["bread", "North Indian", "North Indian, something filling"], ["fish", "Seafood", "Seafood, best rated"],
];

export const FIRST_MESSAGE = "twiggy:first-message";

const isActive = (order: OrderView) => order.status !== "DELIVERED" && order.status !== "CANCELLED";
const sameItems = (preview: Preview, cart: CartView) =>
  JSON.stringify(preview.items.map((i) => [i.dish_id, i.quantity])) === JSON.stringify(cart.items.map((i) => [i.dish_id, i.quantity]));

export function GenieApp(initial: { profile: ProfileForm; cart: CartView; orders: OrderView[]; items: ChatItem[]; cuisines: string[]; weather?: Weather | null }) {
  const [profile, setProfile] = useState(initial.profile);
  const [cart, setCart] = useState(initial.cart);
  const [orders, setOrders] = useState(initial.orders);
  const [items, setItems] = useState(initial.items);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [open, setOpen] = useState<"profile" | "connect" | "cart" | "menu" | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [retry, setRetry] = useState("");
  const [spoken, setSpoken] = useState("");
  // The server doesn't know the visitor's clock, so it renders no greeting and the browser fills it in.
  const hour = useSyncExternalStore(() => () => {}, () => new Date().getHours(), () => -1);
  const byHour = hour < 0 ? null : forHour(hour);
  // Rain, heat or cold puts one fitting idea first. The list stays four long.
  const weatherIdea = initial.weather?.idea;
  const moment = byHour && weatherIdea ? { ...byHour, ideas: [weatherIdea, ...byHour.ideas.slice(0, 3)] } : byHour;
  const end = useRef<HTMLDivElement>(null);
  /** False while the user has scrolled up to read, so a streaming reply doesn't pull them back down. */
  const following = useRef(true);

  const saveOrder = (order: OrderView) => setOrders((all) => [order, ...all.filter((o) => o.order_id !== order.order_id)]
    .sort((a, b) => b.placed_at.localeCompare(a.placed_at)));
  const current = orders.find(isActive);

  // The server pushes every status change, so tracking needs no refresh. Every order under way is followed, not only the newest.
  const underWay = orders.filter(isActive).map((order) => order.order_id).sort().join(",");
  useEffect(() => {
    const sources = underWay.split(",").filter(Boolean).map((id) => {
      const source = new EventSource(`/api/orders/${id}/events`);
      source.onmessage = (event) => {
        const order = JSON.parse(event.data) as OrderView;
        saveOrder(order);
        if (!isActive(order)) source.close();
      };
      return source;
    });
    return () => sources.forEach((source) => source.close());
  }, [underWay]);

  useEffect(() => { if (following.current) end.current?.scrollIntoView({ block: "end" }); }, [items, cart]);
  // A chat opened again starts at its newest message, also after the fonts have loaded and moved the lines.
  useEffect(() => { void document.fonts.ready.then(() => end.current?.scrollIntoView({ block: "end" })); }, []);

  // A craving typed on the welcome page is sent as the first message.
  const sendRef = useRef<(text: string) => void>(() => {});
  useEffect(() => {
    // Read and cleared inside the timer, so React's double run of effects in development can't lose it.
    const timer = setTimeout(() => {
      const first = sessionStorage.getItem(FIRST_MESSAGE);
      sessionStorage.removeItem(FIRST_MESSAGE);
      if (first) sendRef.current(first);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const showProblem = (problem: unknown) => setItems((all) => applyEvent(all, { type: "error", message: (problem as Error).message }));

  function onEvent(event: GenieEvent) {
    if (event.type === "cart") setCart(event.cart);
    if (event.type === "order") saveOrder(event.order);
    if (event.type === "allergens") setProfile((p) => ({ ...p, allergens: event.allergens as Allergen[] }));
    setItems((all) => applyEvent(all, event));
  }

  // Talk mode sends what it heard through here. A ref, because send is made anew on every render.
  const ask = useRef<(text: string) => void>(() => {});
  const talk = useTalk(ask);
  useEffect(() => { ask.current = (text) => { void send(text); }; });

  async function send(text: string) {
    if (busy || !text.trim()) return;
    const spoken = talk.begin(); // In talk mode every reply is said aloud, also after a tap on a button.
    setBusy(true);
    setDraft("");
    setOpen(null);
    setRetry("");
    following.current = true;
    setItems((all) => applyEvent(all, { type: "user", text: text.trim() }));
    let reply = "";
    let failed = false;
    try {
      await sendMessage(text.trim(), spoken, (event) => {
        if (event.type === "text") { reply += event.delta; talk.hear(event.delta); }
        if (event.type === "error") failed = true;
        onEvent(event);
      });
      setCart(await api<CartView>("GET", "/api/cart"));
    } catch (problem) {
      failed = true;
      showProblem(problem);
    }
    if (failed) setRetry(text.trim());
    else {
      setSpoken(reply.replaceAll("*", "")); // Read out by screen readers once, when the reply is complete.
    }
    talk.finish();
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
  useEffect(() => { sendRef.current = send; });
  const lastPreview = items.findLastIndex((item) => item.kind === "preview");
  const ordered = items.findLastIndex((item) => item.kind === "order") > lastPreview;
  const lastItem = lastPreview >= 0 ? items[lastPreview] : null;
  // A bill is only good while the cart behind it is: an allergy added since then closes it.
  const billOpen = lastItem?.kind === "preview" && !ordered && sameItems(lastItem.preview, cart) && cart.problems.length === 0;
  // "Change something" on the bill opens a row of common changes above the text box.
  const [editing, setEditing] = useState(false);
  const changeOpen = editing && billOpen && !busy;
  const count = cart.items.reduce((sum, item) => sum + item.quantity, 0);
  const past = orders.filter((order) => !isActive(order)).slice(0, 3);
  const usual = orders.find((order) => order.status === "DELIVERED");
  const again = (order: OrderView) => send(`Order again: ${order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")} from ${order.restaurant.name}`);
  const setQuantity = (dish_id: string, quantity: number) => change(async () => setCart(await api("PATCH", "/api/cart", { dish_id, quantity })));
  const add = (dish: FoundDish, replace: boolean) => change(async () => setCart(await api("POST", "/api/cart", { dish_id: dish.id, quantity: 1, replace_cart: replace })));
  const fresh = items.length === 0;
  const lastTurn = items.findLastIndex((item) => item.kind === "user");
  // Only the newest list of dishes stays on screen, and only until an order is placed: older ones are no longer a question.
  const lastFound = items.findLastIndex((item) => item.kind === "found");
  const foundOpen = lastFound > items.findLastIndex((item) => item.kind === "order");
  const choosing = !busy && foundOpen && lastFound > lastTurn;
  const hasSide = count > 0 || Boolean(current) || past.length > 0;

  // The text of a reply comes first and its card after it, so the button to press ends up nearest the thumb.
  const view = items.map((item, at) => ({ item, at }));
  for (let i = 0; i < view.length - 1; i++) {
    const kind = view[i].item.kind;
    if ((kind === "found" || kind === "preview") && view[i + 1].item.kind === "genie") { [view[i], view[i + 1]] = [view[i + 1], view[i]]; i++; }
  }

  const history = past.length > 0 && (
    <section>
      <h2 className="sign mb-1 text-2xl">Past orders</h2>
      <ul className="ruled border-y border-rule">
        {past.map((order) => (
          <li key={order.order_id} className="flex items-center gap-3 py-2.5">
            <p className="min-w-0 flex-1 leading-snug">
              <span className="font-semibold">{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span>
              <span className="num block text-sm text-muted">{order.restaurant.name}, {rupees(order.total)}{order.status === "CANCELLED" ? ", cancelled" : ""}</span>
            </p>
            <Button look="quiet" className="shrink-0" disabled={locked} onClick={() => again(order)}>Again</Button>
          </li>
        ))}
      </ul>
    </section>
  );

  // Shown at the side on a big screen and in a sheet on a phone.
  const panel = (
    <>
      {current && (
        <OrderCard order={current} busy={locked}
          onCancel={() => change(async () => saveOrder(await api("POST", `/api/orders/${current.order_id}/cancel`)))} />
      )}
      <section>
        <h2 className="sign mb-1 text-2xl">Your cart</h2>
        <CartPanel cart={cart} busy={locked} onQuantity={setQuantity} onOrder={billOpen ? undefined : () => send("Please show me the order summary")} />
      </section>
      {history}
    </>
  );

  const menuItem = "flex min-h-11 w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-sm font-semibold hover:bg-soft disabled:opacity-40";
  const icon = "size-[1.125rem]";
  const line = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <div className={`relative isolate mx-auto grid h-dvh max-w-7xl grid-rows-[auto_1fr] ${hasSide ? "lg:grid-cols-[1fr_24rem]" : ""}`}>
      <Doodles where="chat" />
      <header className="flex flex-wrap items-center gap-x-1 border-b border-line px-3 py-2 sm:px-5 lg:col-span-2">
        <h1 className="mr-auto"><Logo /><span className="sr-only"> Genie</span></h1>
        <button type="button" onClick={() => setOpen("profile")} className="mr-1 hidden h-9 max-w-64 items-center gap-1.5 rounded-full px-3 text-left text-sm hover:bg-soft sm:flex" title="Change your address, diet, allergies or budget">
          <svg aria-hidden viewBox="0 0 24 24" className={`${icon} shrink-0 text-muted`} {...line}><path d="M12 21s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.4 12 21 12 21z" /><circle cx="12" cy="10.5" r="2.25" /></svg>
          <span className="truncate font-semibold">{profile.address}, {profile.city}</span>
        </button>
        {!fresh && (
          <button type="button" disabled={locked} onClick={() => change(async () => { await api("POST", "/api/chat/new"); setItems([]); })} aria-label="New chat" title="New chat"
            className="flex h-9 items-center gap-1.5 rounded-full px-2.5 text-sm font-semibold text-muted transition hover:bg-soft hover:text-ink disabled:opacity-40">
            <svg aria-hidden viewBox="0 0 24 24" className={icon} {...line}><path d="M12 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" /><path d="M17.5 3.500a1.8 1.8 0 0 1 2.6 2.600L12.5 13.6 9.5 14.500l.9-3z" /></svg>
            <span className="hidden sm:inline">New chat</span>
          </button>
        )}
        <ThemeButton />
        <div className="relative">
          <button type="button" aria-label="Menu" aria-expanded={open === "menu"} onClick={() => setOpen(open === "menu" ? null : "menu")}
            className={`grid size-9 place-items-center rounded-full border border-line bg-card text-pen transition hover:border-ink ${open === "menu" ? "border-ink" : ""}`}>
            <svg aria-hidden viewBox="0 0 24 24" className={icon} {...line}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.500c1-3.5 4-5 7-5s6 1.5 7 5" /></svg>
          </button>
          {open === "menu" && (
            <>
              <button type="button" aria-label="Close menu" className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(null)} />
              <div className="animate-rise absolute right-0 z-20 mt-2 w-72 overflow-hidden rounded-xl border border-line bg-card shadow-[0_12px_32px_-8px_color-mix(in_srgb,var(--shadow)_35%,transparent)]" onKeyDown={(event) => { if (event.key === "Escape") setOpen(null); }}>
                <div className="border-b border-line bg-soft px-4 py-3">
                  <p className="text-xs text-muted">Delivering to</p>
                  <p className="truncate font-semibold">{profile.address}, {profile.city}</p>
                  <p className="num mt-0.5 text-xs text-muted capitalize">{profile.diet}{profile.budget ? ` · ${rupees(profile.budget)} budget` : ""}{profile.allergens.length ? ` · ${profile.allergens.length} ${profile.allergens.length === 1 ? "allergy" : "allergies"}` : ""}</p>
                </div>
                <div className="p-1.5">
                  <button type="button" autoFocus className={menuItem} onClick={() => setOpen("profile")}>
                    <svg aria-hidden viewBox="0 0 24 24" className={`${icon} text-muted`} {...line}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 19.500c1-3.5 4-5 7-5s6 1.5 7 5" /></svg>
                    <span>Your profile<span className="block text-xs font-normal text-muted">Address, diet, allergies, budget</span></span>
                  </button>
                  <button type="button" className={menuItem} onClick={() => setOpen("connect")}>
                    <svg aria-hidden viewBox="0 0 24 24" className={`${icon} text-muted`} {...line}><path d="M9 3v5M15 3v5M6.5 8h11v3.500a5.5 5.5 0 0 1-11 0zM12 17v4" /></svg>
                    <span>Order from Claude or Cursor<span className="block text-xs font-normal text-muted">Connect Genie over MCP</span></span>
                  </button>
                </div>
                <div className="border-t border-line p-1.5">
                  <button type="button" className={`${menuItem} text-danger`} onClick={() => change(async () => { await api("POST", "/api/auth/logout"); window.location.reload(); })}>
                    <svg aria-hidden viewBox="0 0 24 24" className={icon} {...line}><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h9" /></svg>
                    <span>Log out</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
        {!fresh && (
          <button type="button" onClick={() => setOpen("profile")} className="order-last -mt-1 w-full truncate pb-1 text-left text-sm sm:hidden">
            <span className="text-muted">Delivering to </span><span className="font-semibold underline decoration-dotted underline-offset-4">{profile.address}, {profile.city}</span>
          </button>
        )}
      </header>

      <main className="flex min-h-0 flex-col">
        <div className="relative min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6"
          onScroll={(event) => { const area = event.currentTarget; following.current = area.scrollHeight - area.scrollTop - area.clientHeight < 80; }}>
          <div className={`mx-auto max-w-2xl space-y-3 ${fresh ? "flex min-h-full flex-col justify-center" : ""}`}>
            {fresh && (
              <div className="pb-2">
                <h2 className="sign min-h-[2em] text-6xl text-balance sm:text-7xl">{moment?.greeting ?? ""}</h2>
                {initial.weather && <p className="mt-3 text-sm text-muted">{initial.weather.label} in {profile.city} right now</p>}
                <button type="button" onClick={() => setOpen("profile")} className="mt-4 text-left text-muted sm:hidden">
                  Delivering to <span className="font-semibold text-ink underline decoration-dotted underline-offset-4">{profile.address}, {profile.city}</span>
                </button>
                <ul className="mt-8 grid grid-cols-3 gap-2 sm:gap-3" aria-label="Pick a craving">
                  {CRAVINGS.filter(([, cuisine]) => initial.cuisines.includes(cuisine)).slice(0, 6).map(([key, label, ask], i) => (
                    <li key={key}><button type="button" disabled={locked} onClick={() => send(ask)} className="group flex w-full flex-col items-center gap-2 rounded-lg border-[1.5px] border-line bg-card px-2 py-4 font-semibold transition hover:-translate-y-0.5 hover:border-ink hover:shadow-stamp-sm sm:py-5">
                      <svg aria-hidden viewBox="0 0 48 48" className="sketch-once size-12 text-pen sm:size-16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ "--d": `${i * 0.15}s` } as CSSProperties}>{DRAWINGS[key]}</svg>
                      <span className="text-sm sm:text-base">{label}</span>
                    </button></li>
                  ))}
                </ul>
                {usual && (
                  <div className="mt-8 flex items-center gap-4 border-y-2 border-ink py-3">
                    <p className="min-w-0 flex-1 leading-snug">
                      <span className="sign block text-sm tracking-wide text-stamp uppercase">Your usual?</span>
                      <span className="font-semibold">{usual.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</span>
                      <span className="num block text-sm text-muted">{usual.restaurant.name}, {rupees(usual.total)}</span>
                    </p>
                    <Button className="shrink-0" disabled={locked} onClick={() => again(usual)}>Order again</Button>
                  </div>
                )}
              </div>
            )}
            {view.map(({ item, at }) => {
              const turnStart = item.kind === "user" && at > 0;
              switch (item.kind) {
                case "user": return (
                  <p key={at} className={`ml-auto w-fit max-w-[85%] -rotate-[0.6deg] rounded-sm bg-pen px-4 py-2.5 break-words whitespace-pre-wrap text-on-pen shadow-stamp-sm ${turnStart ? "!mt-10" : ""}`}>{item.text}</p>
                );
                case "genie": return <div key={at} className="text-[1.0625rem] leading-relaxed"><RichText text={item.text} /></div>;
                case "steps": return <Steps key={at} steps={item.steps} live={busy && at > lastTurn && !items.slice(at + 1).some((later) => later.kind === "genie")} />;
                case "found": return at !== lastFound || !foundOpen ? null : <FoundList key={at} said={items.slice(at + 1).find((later) => later.kind === "genie" || later.kind === "user")?.text ?? ""} dishes={item.dishes} hidden={item.hidden} cart={cart} busy={locked} onAdd={add} onQuantity={setQuantity} />;
                case "error": return (
                  <div key={at} role="alert" className="border-l-4 border-danger bg-soft px-3 py-2 font-semibold">
                    <p>{item.text}</p>
                    {retry && !busy && at === items.length - 1 && <Button look="quiet" className="mt-2" onClick={() => send(retry)}>Try again</Button>}
                  </div>
                );
                case "order": return <OrderCard key={at} fresh order={orders.find((o) => o.order_id === item.order.order_id) ?? item.order} />;
                case "preview": return at === lastPreview && billOpen
                  ? <Bill key={at} preview={item.preview} allergens={profile.allergens} busy={locked} onYes={send} onChange={() => { setEditing(true); box.current?.focus({ preventScroll: true }); requestAnimationFrame(() => end.current?.scrollIntoView({ block: "nearest" })); }} />
                  : at > lastTurn || ordered ? null : <p key={at} className="text-sm text-muted">An earlier bill was here. The cart changed, so it no longer counts.</p>;
              }
            })}
            {busy && !items.slice(lastTurn + 1).some((item) => item.kind === "steps" || item.kind === "genie") && <p className="animate-pulse text-muted">Genie is reading your order…</p>}
            <div ref={end} className="h-3" />
            <p aria-live="polite" className="sr-only">{spoken}</p>
          </div>
        </div>

        <div className="px-3 pb-3 sm:px-6">
          <div className="mx-auto max-w-2xl">
            {fresh && moment && (
              <ul className="mb-2 grid gap-x-6 sm:grid-cols-2" aria-label="Ideas to start with">
                {moment.ideas.map((idea) => (
                  <li key={idea}><button type="button" disabled={locked} onClick={() => send(idea)} className="flex min-h-11 w-full items-center justify-between gap-3 border-b border-line text-left hover:border-ink hover:text-pen">
                    <span>{idea}</span><span aria-hidden>→</span>
                  </button></li>
                ))}
              </ul>
            )}
            {changeOpen && (
              <div className="animate-rise mb-2">
                <p className="mb-1.5 text-sm font-semibold">What should change?</p>
                <div className="flex flex-wrap gap-2">
                  {["Make it 2", "Add a dessert", "Something cheaper", "Another restaurant", "Empty the cart"].map((ask) => <Button key={ask} look="quiet" className="min-h-10 rounded-full px-3.5 text-sm" disabled={locked} onClick={() => { setEditing(false); send(ask); }}>{ask}</Button>)}
                  <Button look="text" className="min-h-10 px-2 text-sm" onClick={() => setEditing(false)}>Never mind</Button>
                </div>
              </div>
            )}
            {choosing && (
              <div className="mb-2 flex flex-wrap gap-2">
                {["Something cheaper", "Anything faster?", "Less spicy"].map((ask) => <Button key={ask} look="quiet" className="min-h-10 rounded-full px-3.5 text-sm" disabled={locked} onClick={() => send(ask)}>{ask}</Button>)}
              </div>
            )}
            {(count > 0 || current) && !billOpen && (
              <button type="button" onClick={() => setOpen("cart")} className={`num mb-2 flex min-h-11 w-full items-center justify-between rounded-md bg-ink px-4 font-semibold text-paper ${hasSide ? "lg:hidden" : ""}`}>
                <span>{count > 0 ? `${count} ${count === 1 ? "item" : "items"}, ${rupees(cart.total)}` : `Arriving in ${current?.minutes_left} min`}</span>
                <span className="underline underline-offset-4">{count > 0 ? "View cart" : "Track order"}</span>
              </button>
            )}
            <Composer draft={draft} setDraft={setDraft} busy={busy} onSend={send} talk={talk} inputRef={box} big={fresh} fill={!changeOpen && !billOpen}
              placeholder={fresh ? "Masala dosa under ₹300, jaldi" : changeOpen ? "Or type the change, like: make it 3" : billOpen ? "Yes, place the order" : choosing ? "Add the first one" : "Kuch spicy, ₹300 ke andar"} />
          </div>
        </div>
      </main>

      {hasSide && (
        <aside className="hidden min-h-0 space-y-8 overflow-y-auto border-l-2 border-ink p-5 lg:block">
          {panel}
        </aside>
      )}

      <Dialog title="Cart and orders" open={open === "cart"} onClose={() => setOpen(null)}><div className="space-y-8">{panel}</div></Dialog>
      <Dialog title="Your profile" open={open === "profile"} onClose={() => setOpen(null)}>
        <ProfileEditor profile={profile} onSaved={(saved) => { setProfile(saved); setOpen(null); change(async () => setCart(await api("GET", "/api/cart"))); }} />
      </Dialog>
      <Dialog title="Order from your own AI" open={open === "connect"} onClose={() => setOpen(null)}><ConnectAssistant /></Dialog>
    </div>
  );
}
