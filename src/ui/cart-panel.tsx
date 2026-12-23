"use client";

import type { CartView } from "../services/cart";
import { BudgetMeter, SplitList } from "./chat-parts";
import { Button, VegMark, rupees } from "./parts";

/** The cart is the same bill, still being written. */
export function CartPanel({ cart, busy, onQuantity, onOrder }: {
  cart: CartView; busy: boolean; onQuantity: (dishId: string, quantity: number) => void;
  /** Left out while a bill with its own button is on screen, so there is one way to order, not two. */
  onOrder?: () => void;
}) {
  if (!cart.restaurant) return <p className="text-muted">Nothing here yet. Tell Genie what you feel like eating.</p>;
  const stepper = "grid size-10 place-items-center text-lg hover:bg-soft disabled:opacity-45";
  return (
    <div>
      <p className="text-muted">From <strong className="text-ink">{cart.restaurant.name}</strong></p>
      <ul className="ruled num mt-2 border-y border-rule">
        {cart.items.map((item) => (
          <li key={item.dish_id} className="flex items-center gap-2 py-2">
            <VegMark type={item.veg_type} />
            <p className="min-w-0 flex-1 leading-snug">{item.name}<span className="block text-sm text-muted">{rupees(item.unit_price)} each{item.for_people ? `, ${item.for_people.map((share) => `${share.quantity} for ${share.person}`).join(", ")}` : ""}</span></p>
            <div className="flex shrink-0 items-center rounded-md border-[1.5px] border-ink">
              <button type="button" disabled={busy} onClick={() => onQuantity(item.dish_id, item.quantity - 1)} aria-label={item.quantity === 1 ? `Remove ${item.name}` : `One less ${item.name}`} className={stepper}>−</button>
              <span className="w-6 text-center font-semibold" aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
              <button type="button" disabled={busy || item.quantity >= 50} onClick={() => onQuantity(item.dish_id, item.quantity + 1)} aria-label={`One more ${item.name}`} className={stepper}>+</button>
            </div>
            <p className="w-16 shrink-0 text-right font-semibold">{rupees(item.line_total)}</p>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex items-baseline justify-between"><span className="sign text-lg uppercase">Total</span><span className="sign num text-4xl">{rupees(cart.total)}</span></p>
      {cart.split && <SplitList split={cart.split} />}
      {cart.budget !== null && <div className="mt-1"><BudgetMeter total={cart.total} budget={cart.budget} /></div>}
      {cart.eta_minutes !== null && <p className="mt-2 text-muted">About {cart.eta_minutes} min. No delivery fee or taxes.</p>}
      {cart.problems.map((problem) => <p key={problem.message} role="alert" className="mt-2 font-semibold text-danger">{problem.message}</p>)}
      {onOrder && <Button className="mt-4 w-full" disabled={busy || cart.problems.length > 0} onClick={onOrder}>Write up the bill</Button>}
    </div>
  );
}
