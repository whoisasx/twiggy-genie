"use client";

import type { CartView } from "../services/cart";
import { Button, VegMark, rupees } from "./parts";

export function CartPanel({ cart, busy, onQuantity, onOrder }: {
  cart: CartView; busy: boolean; onQuantity: (dishId: string, quantity: number) => void; onOrder: () => void;
}) {
  if (!cart.restaurant) {
    return <p className="text-muted">Your cart is empty. Tell Genie what you feel like eating.</p>;
  }
  const over = cart.budget !== null && cart.total > cart.budget;
  return (
    <div>
      <p className="font-semibold">{cart.restaurant.name}</p>
      <ul className="mt-2 divide-y divide-line">
        {cart.items.map((item) => (
          <li key={item.dish_id} className="py-3">
            <div className="flex gap-2">
              <VegMark type={item.veg_type} />
              <p className="flex-1">{item.name}</p>
              <p className="tabular-nums">{rupees(item.line_total)}</p>
            </div>
            <div className="mt-1 flex items-center gap-1 pl-4">
              <button type="button" disabled={busy} onClick={() => onQuantity(item.dish_id, item.quantity - 1)} aria-label={item.quantity === 1 ? `Remove ${item.name}` : `One less ${item.name}`}
                className="grid size-10 place-items-center rounded-lg border border-line text-lg hover:bg-leaf-soft disabled:opacity-50">−</button>
              <span className="w-9 text-center font-semibold tabular-nums" aria-label={`Quantity ${item.quantity}`}>{item.quantity}</span>
              <button type="button" disabled={busy || item.quantity >= 50} onClick={() => onQuantity(item.dish_id, item.quantity + 1)} aria-label={`One more ${item.name}`}
                className="grid size-10 place-items-center rounded-lg border border-line text-lg hover:bg-leaf-soft disabled:opacity-50">+</button>
            </div>
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-[1fr_auto] gap-y-1 border-t border-line pt-3">
        <dt className="font-semibold">Total</dt><dd className="font-semibold tabular-nums">{rupees(cart.total)}</dd>
        {cart.budget !== null && <><dt className="text-muted">Your budget</dt><dd className={`tabular-nums ${over ? "font-semibold text-danger" : "text-muted"}`}>{rupees(cart.budget)}</dd></>}
        <dt className="text-muted">Delivery time</dt><dd className="text-muted">{cart.eta_minutes} min</dd>
      </dl>
      {cart.problems.map((problem) => <p key={problem.message} role="alert" className="mt-2 font-semibold text-danger">{problem.message}</p>)}
      <Button className="mt-4 w-full" disabled={busy || cart.problems.length > 0} onClick={onOrder}>Review order</Button>
    </div>
  );
}
