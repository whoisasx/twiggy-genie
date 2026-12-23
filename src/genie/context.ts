import type { Database } from "../db/client";
import type { User } from "../services/accounts";
import { viewCart } from "../services/cart";
import { openCuisines } from "../services/catalogue";
import { listOrders } from "../services/orders";

const clock = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", hour: "numeric", minute: "2-digit" });

/** Fresh facts for each message. Past orders are how Genie remembers what this user likes. */
export async function buildContext(db: Database, user: User, now = new Date()): Promise<string> {
  const [cart, orders, cuisines] = await Promise.all([
    viewCart(db, user.id), listOrders(db, user.id, now, 5), openCuisines(db, user.city),
  ]);
  return JSON.stringify({
    time: clock.format(now),
    profile: { diet: user.diet, allergies: user.allergens, city: user.city, address: user.address, budget_per_order: user.budget },
    cuisines_open_in_city: cuisines,
    cart: cart.items.length === 0 ? "empty" : {
      restaurant: cart.restaurant?.name,
      items: cart.items.map((item) => ({ dish_id: item.dish_id, name: item.name, quantity: item.quantity, line_total: item.line_total })),
      total: cart.total,
      problems: cart.problems.map((problem) => problem.message),
    },
    recent_orders: orders.map((order) => ({
      order_id: order.order_id, status: order.status, restaurant: order.restaurant.name, total: order.total,
      items: order.items.map((item) => ({ dish_id: item.dish_id, name: item.name, quantity: item.quantity })),
    })),
  });
}
