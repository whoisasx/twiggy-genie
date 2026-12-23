"use client";

import { useEffect, useState } from "react";
import type { OrderView } from "../services/orders";
import { Scooter } from "./drawings";
import { Button, Stamp, rupees } from "./parts";

const STEP_NAMES: Record<string, string> = {
  PLACED: "Order placed", ACCEPTED: "Accepted", PREPARING: "Being cooked", OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};
const NOW: Record<string, string> = {
  PLACED: "Sent to the kitchen.", ACCEPTED: "The kitchen has your order.", PREPARING: "On the stove now.",
  OUT_FOR_DELIVERY: "Nikal gaya! On the way to you.", DELIVERED: "Delivered. Enjoy!", CANCELLED: "This order was cancelled. Nothing will arrive.",
};

/** An order and where it is. The arrival time leads; the steps are written out, not just coloured bars. */
export function OrderCard({ order, onCancel, busy, fresh = false }: { order: OrderView; onCancel?: () => void; busy?: boolean; fresh?: boolean }) {
  const at = order.steps.indexOf(order.status as (typeof order.steps)[number]);
  const cancelled = order.status === "CANCELLED";
  const done = order.status === "DELIVERED";
  const [asking, setAsking] = useState(false);
  const active = !cancelled && !done;
  const along = (Math.max(0, at) + 0.5) / Math.max(1, order.steps.length - 1); // Part-way through each step; the door is the last one.
  // The minutes left show in the browser tab, for anyone who has switched away while waiting.
  useEffect(() => {
    if (!active) return;
    document.title = `${order.minutes_left} min · Twiggy Genie`;
    return () => { document.title = "Twiggy Genie"; };
  }, [active, order.minutes_left]);
  // A short buzz when the order goes in. Android only; other phones ignore it.
  useEffect(() => { if (fresh && order.status === "PLACED") navigator.vibrate?.([30, 40, 60]); }, [fresh, order.status]);
  return (
    <section aria-label={`Order from ${order.restaurant.name}`} className="bill max-w-md px-5 pb-5 text-ink">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-wider text-muted uppercase">Order no. {order.order_id.slice(-6).toUpperCase()}</p>
          <h3 className="sign mt-1 text-2xl">{order.restaurant.name}</h3>
          {fresh && active && <p className="mt-2"><Stamp thump>Ordered</Stamp></p>}
        </div>
        {cancelled ? <Stamp>Cancelled</Stamp> : done ? <Stamp>Delivered</Stamp> : (
          <p className="shrink-0 text-right leading-none"><span className="sign num text-5xl text-pen">{order.minutes_left}</span><span className="block text-sm text-muted">min left</span></p>
        )}
      </div>
      <p aria-live="polite" className="mt-2 font-semibold">{NOW[order.status]}</p>
      {active && (
        <div aria-hidden className="relative mt-4 h-11">
          <div className="absolute inset-x-0 bottom-1.5 border-t-[3px] border-dotted border-line" />
          <div className="absolute bottom-1.5 left-0 border-t-[3px] border-pen transition-[width] duration-1000 ease-in-out" style={{ width: `calc(${Math.min(1, along)} * (100% - 3.5rem))` }} />
          <svg viewBox="0 0 24 24" className="absolute right-0 bottom-0 size-8 text-ink" fill="var(--card)" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round"><path d="M3 11 12 3l9 8v10H3z" /><path d="M10 21v-6h4v6" /></svg>
          <span className="absolute bottom-0 block w-14 transition-[left] duration-1000 ease-in-out" style={{ left: `calc(${Math.min(1, along)} * (100% - 6rem))` }}><Scooter className="w-14" /></span>
        </div>
      )}
      {active && (
        <ol className="mt-3 space-y-1.5">
          {order.steps.map((step, i) => (
            <li key={step} className={`flex items-center gap-2.5 ${i > at ? "text-muted" : ""}`} aria-current={i === at ? "step" : undefined}>
              <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full border-2 ${i < at ? "border-pen bg-pen" : i === at ? "border-stamp bg-stamp" : "border-line"}`} />
              <span className={i === at ? "font-semibold" : ""}>{STEP_NAMES[step]}</span>
              {i < at && <span className="sr-only">, done</span>}
            </li>
          ))}
        </ol>
      )}
      <p className="num mt-3 border-t border-rule pt-2 text-sm text-muted">
        {order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}. {rupees(order.total)}{fresh ? "" : `, to ${order.delivery_address}`}.
        {order.split && <span className="block">Split: {order.split.map((share) => `${share.person} ${rupees(share.total)}`).join(", ")}.</span>}
      </p>
      {onCancel && order.can_cancel && (asking ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="font-semibold">Cancel this order?</span>
          <Button look="quiet" disabled={busy} onClick={() => { setAsking(false); onCancel(); }}>Yes, cancel it</Button>
          <Button look="text" onClick={() => setAsking(false)}>Keep it</Button>
        </div>
      ) : <Button look="text" className="mt-1 px-0" disabled={busy} onClick={() => setAsking(true)}>Cancel order</Button>)}
    </section>
  );
}
