"use client";

import type { OrderView } from "../services/orders";
import { Button, rupees } from "./parts";

const STEP_NAMES: Record<string, string> = {
  PLACED: "Order placed", ACCEPTED: "Accepted", PREPARING: "Being cooked", OUT_FOR_DELIVERY: "Out for delivery", DELIVERED: "Delivered", CANCELLED: "Cancelled",
};

export function OrderCard({ order, onCancel, busy }: { order: OrderView; onCancel?: () => void; busy?: boolean }) {
  const at = order.steps.indexOf(order.status as (typeof order.steps)[number]);
  const cancelled = order.status === "CANCELLED";
  return (
    <section aria-label={`Order from ${order.restaurant.name}`} className="rounded-2xl border border-line bg-card p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h3 aria-live="polite" className={`font-display text-lg font-bold ${cancelled ? "text-danger" : "text-leaf"}`}>{STEP_NAMES[order.status]}</h3>
        {order.minutes_left > 0 && <p className="shrink-0 font-semibold tabular-nums">{order.minutes_left} min left</p>}
      </div>
      {!cancelled && (
        <div className="my-3 grid grid-cols-5 gap-1" aria-hidden>
          {order.steps.map((step, i) => <span key={step} className={`h-1.5 rounded-full ${i <= at ? "bg-turmeric" : "bg-line"}`} />)}
        </div>
      )}
      <p className="text-muted">{order.restaurant.name} · {rupees(order.total)}</p>
      <p className="text-sm text-muted">{order.items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}</p>
      {onCancel && order.can_cancel && <Button look="quiet" className="mt-3" disabled={busy} onClick={onCancel}>Cancel order</Button>}
    </section>
  );
}
