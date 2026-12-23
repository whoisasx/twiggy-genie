"use client";

import { useState } from "react";
import type { OrderView } from "../services/orders";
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
  return (
    <section aria-label={`Order from ${order.restaurant.name}`} className="bill max-w-md px-5 pb-5 text-ink">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs tracking-wider text-muted uppercase">Order no. {order.order_id.slice(-6).toUpperCase()}</p>
          <h3 className="sign mt-1 text-2xl">{order.restaurant.name}</h3>
        </div>
        {cancelled ? <Stamp>Cancelled</Stamp> : done ? <Stamp>Delivered</Stamp> : (
          <p className="shrink-0 text-right leading-none"><span className="sign num text-5xl text-pen">{order.minutes_left}</span><span className="block text-sm text-muted">min left</span></p>
        )}
      </div>
      <p aria-live="polite" className="mt-2 font-semibold">{NOW[order.status]}</p>
      {!cancelled && !done && (
        <ol className="mt-3 space-y-1.5">
          {order.steps.map((step, i) => (
            <li key={step} className={`flex items-center gap-2.5 ${i > at ? "text-muted" : ""}`} aria-current={i === at ? "step" : undefined}>
              <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-full border-2 ${i < at ? "border-pen bg-pen" : i === at ? "animate-pulse border-stamp bg-stamp" : "border-line"}`} />
              <span className={i === at ? "font-semibold" : ""}>{STEP_NAMES[step]}</span>
              {i < at && <span className="sr-only">, done</span>}
            </li>
          ))}
        </ol>
      )}
      <p className="num mt-3 border-t border-rule pt-2 text-sm text-muted">
        {order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}. {rupees(order.total)}{fresh ? "" : `, to ${order.delivery_address}`}.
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
