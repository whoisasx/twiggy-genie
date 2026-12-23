import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { config } from "../config";
import type { Database } from "../db/client";
import { confirmations, orderItems, orders, restaurants } from "../db/schema";
import {
  CONFIRMATION_MINUTES, cartFingerprint, confirmationProblem, newConfirmationId, type ConfirmationProblem,
} from "../domain/confirmation";
import { splitBill } from "../domain/group";
import { ORDER_STATUSES, canCancel, orderStatus } from "../domain/order-status";
import { getUser, parseInput, type User } from "./accounts";
import { describeCart, emptyCart, lockCart, readCart, type CartContents } from "./cart";
import { AppError } from "./errors";

export const placeOrderInput = z.object({
  confirmation_id: z.string().trim().max(200).describe("The id returned by preview_order. Never make one up."),
  approved: z.array(z.enum(["OVER_BUDGET", "LARGE_ORDER"])).default([])
    .describe("Codes the user agreed to after place_order answered APPROVAL_REQUIRED. Leave empty on the first call."),
});

const CONFIRMATION_HELP: Record<ConfirmationProblem, string> = {
  NOT_FOUND: "This confirmation id is not valid.",
  ALREADY_USED: "This confirmation id was already used. The order was not placed again.",
  EXPIRED: "This confirmation has expired.",
  CART_CHANGED: "The cart, prices or address changed after the preview.",
};

function fingerprint(user: User, cart: CartContents): string {
  return cartFingerprint({
    restaurantId: cart.restaurant?.id ?? "",
    items: cart.lines.map((line) => ({ dishId: line.dish.id, quantity: line.quantity, unitPrice: line.dish.price, forPeople: line.forPeople })),
    address: user.address,
    location: { lat: user.lat, lng: user.lng },
  });
}

/** Refuses to go on if the cart is empty or breaks a hard rule. */
function orderableCart(user: User, cart: CartContents) {
  const view = describeCart(user, cart);
  if (!cart.restaurant) throw new AppError("EMPTY_CART", "The cart is empty.");
  if (view.problems.length > 0) {
    throw new AppError("BLOCKED", `This cart can't be ordered. ${view.problems.map((problem) => problem.message).join(" ")}`, {
      reasons: view.problems.map((problem) => problem.code),
    });
  }
  return { cart, view, restaurant: cart.restaurant };
}

export async function previewOrder(db: Database, userId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    await lockCart(tx, userId);
    const user = await getUser(tx, userId);
    const { cart, view } = orderableCart(user, await readCart(tx, userId));

    // Only the newest preview can be used, because that is the one the user is looking at.
    await tx.update(confirmations).set({ expiresAt: now })
      .where(and(eq(confirmations.userId, userId), isNull(confirmations.usedAt)));
    const id = newConfirmationId();
    const expiresAt = new Date(now.getTime() + CONFIRMATION_MINUTES * 60_000);
    await tx.insert(confirmations).values({ id, userId, fingerprint: fingerprint(user, cart), total: view.total, expiresAt });
    return { confirmation_id: id, expires_at: expiresAt.toISOString(), ...view };
  });
}

/**
 * The only way to create an order. Every rule is checked again here, whatever the AI claims.
 *
 * Above the budget or the large-order limit, the first call is always refused, even if it
 * already carries the approval codes. An assistant can't approve an order in advance: it has
 * to come back a second time, after this server has told it what to ask the user.
 */
export async function placeOrder(db: Database, userId: string, input: unknown, now = new Date()) {
  const data = parseInput(placeOrderInput, input);
  const outcome = await db.transaction(async (tx) => {
    await lockCart(tx, userId);
    const user = await getUser(tx, userId);
    const [confirmation] = await tx.select().from(confirmations).where(eq(confirmations.id, data.confirmation_id));
    const current = await readCart(tx, userId);
    const problem = confirmationProblem(confirmation, { userId, fingerprint: fingerprint(user, current), now });
    if (problem === "ALREADY_USED") {
      const [done] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.confirmationId, data.confirmation_id));
      throw new AppError("CONFIRMATION_INVALID", `${CONFIRMATION_HELP[problem]} The order exists: use track_order to see it.`, { reason: problem, order_id: done?.id });
    }
    if (problem) {
      throw new AppError("CONFIRMATION_INVALID",
        `${CONFIRMATION_HELP[problem]} Call preview_order, show the result to the user and wait for a new yes.`, { reason: problem });
    }

    // The same cart that the fingerprint was checked against, so nothing can change in between.
    const { cart, view, restaurant } = orderableCart(user, current);
    const firstAsk = view.approvals_needed.length > 0 && !confirmation.approvalAskedAt;
    const missing = firstAsk ? view.approvals_needed : view.approvals_needed.filter((approval) => !data.approved.includes(approval.code));
    if (missing.length > 0) {
      // Returned, not thrown: the note that we asked must be saved, and a throw would undo it.
      if (firstAsk) await tx.update(confirmations).set({ approvalAskedAt: now }).where(eq(confirmations.id, confirmation.id));
      return { missing, orderId: null };
    }

    await tx.update(confirmations).set({ usedAt: now }).where(eq(confirmations.id, confirmation.id));
    const [order] = await tx.insert(orders).values({
      userId, restaurantId: restaurant.id, confirmationId: confirmation.id, address: user.address, total: view.total,
      prepMinutes: Math.max(...cart.lines.map((line) => line.dish.prepMinutes)), etaMinutes: view.eta_minutes!, placedAt: now,
    }).returning();
    await tx.insert(orderItems).values(cart.lines.map((line) => ({
      orderId: order.id, dishId: line.dish.id, name: line.dish.name, unitPrice: line.dish.price, quantity: line.quantity, forPeople: line.forPeople,
    })));
    await emptyCart(tx, userId);
    return { missing: null, orderId: order.id };
  });
  if (outcome.missing) {
    throw new AppError("APPROVAL_REQUIRED",
      `Not ordered yet. ${outcome.missing.map((approval) => approval.message).join(" ")} Tell the user exactly this and ask if they still want it. `
      + "Only after they say yes, call place_order again with the same confirmation_id and these codes in approved.",
      { approvals_needed: outcome.missing.map((approval) => approval.code) });
  }
  console.log(JSON.stringify({ event: "order_placed", order_id: outcome.orderId, user_id: userId, approved: data.approved }));
  return trackOrder(db, userId, outcome.orderId, now);
}

type OrderRow = typeof orders.$inferSelect;
type ItemRow = typeof orderItems.$inferSelect;

function describeOrder(order: OrderRow, restaurantName: string, items: ItemRow[], now: Date) {
  const status = orderStatus(order, now, config.SIM_SECONDS_PER_MINUTE);
  const passed = (now.getTime() - order.placedAt.getTime()) / 1000 / config.SIM_SECONDS_PER_MINUTE;
  const finished = status === "DELIVERED" || status === "CANCELLED";
  const split = splitBill(items);
  return {
    order_id: order.id,
    status,
    steps: [...ORDER_STATUSES],
    restaurant: { id: order.restaurantId, name: restaurantName },
    items: items.map((item) => ({
      dish_id: item.dishId, name: item.name, quantity: item.quantity, unit_price: item.unitPrice, line_total: item.unitPrice * item.quantity,
    })),
    ...(split.length > 0 ? { split } : {}),
    total: order.total,
    delivery_address: order.address,
    placed_at: order.placedAt.toISOString(),
    eta_minutes: order.etaMinutes,
    minutes_left: finished ? 0 : Math.max(1, Math.ceil(order.etaMinutes - passed)),
    can_cancel: canCancel(status),
  };
}

export type OrderView = ReturnType<typeof describeOrder>;

/** Newest first. */
export async function listOrders(db: Database, userId: string, now = new Date(), limit = 20): Promise<OrderView[]> {
  const rows = await db.select({ order: orders, restaurantName: restaurants.name }).from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(limit);
  if (rows.length === 0) return [];
  const items = await db.select().from(orderItems).where(inArray(orderItems.orderId, rows.map((row) => row.order.id)));
  return rows.map(({ order, restaurantName }) =>
    describeOrder(order, restaurantName, items.filter((item) => item.orderId === order.id), now));
}

const isUuid = (value: string) => z.uuid().safeParse(value).success;

/** Without an id, returns the newest order. Someone else's order looks the same as one that doesn't exist. */
export async function trackOrder(db: Database, userId: string, orderId?: string, now = new Date()): Promise<OrderView> {
  if (orderId === undefined) {
    const [latest] = await listOrders(db, userId, now, 1);
    if (!latest) throw new AppError("NOT_FOUND", "You have no orders yet.");
    return latest;
  }
  const [row] = !isUuid(orderId) ? [] : await db.select({ order: orders, restaurantName: restaurants.name }).from(orders)
    .innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));
  if (!row) throw new AppError("NOT_FOUND", "You have no order with this id.");
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, row.order.id));
  return describeOrder(row.order, row.restaurantName, items, now);
}

export async function cancelOrder(db: Database, userId: string, orderId: string, now = new Date()): Promise<OrderView> {
  const order = await trackOrder(db, userId, orderId, now);
  if (order.status === "CANCELLED") return order; // Asking twice is harmless.
  if (!order.can_cancel) {
    throw new AppError("NOT_CANCELLABLE", `This order can't be cancelled because its status is ${order.status}.`, { status: order.status });
  }
  await db.update(orders).set({ cancelledAt: now })
    .where(and(eq(orders.id, order.order_id), eq(orders.userId, userId), isNull(orders.cancelledAt)));
  return trackOrder(db, userId, orderId, now);
}
