import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client";
import { cartItems, carts, dishes } from "../db/schema";
import { etaMinutes } from "../domain/eta";
import { approvalsNeeded, checkDish, checkRestaurant } from "../domain/safety";
import { getUser, parseInput, type User } from "./accounts";
import { findDishes, findRestaurant, type Dish, type Restaurant } from "./catalogue";
import { AppError } from "./errors";

export const MAX_QUANTITY = 50;

export const addToCartInput = z.object({
  dish_id: z.string().trim().toUpperCase().describe("Dish id from search_restaurants or get_menu, for example D0003."),
  quantity: z.int().min(1).max(MAX_QUANTITY).default(1).describe("How many to add."),
  replace_cart: z.boolean().default(false)
    .describe("Empty the cart first. Needed to switch restaurant. Use only after the user agrees."),
  restaurant_id: z.string().trim().toUpperCase().optional().describe("Not needed. If given, it must be the dish's own restaurant."),
});

export const updateCartInput = z.object({
  dish_id: z.string().trim().toUpperCase().describe("A dish that is already in the cart."),
  quantity: z.int().min(0).max(MAX_QUANTITY).describe("The new quantity. 0 removes the dish."),
});

export interface CartContents {
  restaurant: Restaurant | null;
  lines: { dish: Dish; quantity: number }[];
}

/** Takes turns: two changes to one user's cart can't run at the same time and mix up. */
export async function lockCart(tx: Database, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart;
}

export async function readCart(db: Database, userId: string): Promise<CartContents> {
  const lines = await db.select({ dish: dishes, quantity: cartItems.quantity }).from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.userId, userId)).orderBy(asc(dishes.id));
  const restaurant = lines.length > 0 ? await findRestaurant(db, lines[0].dish.restaurantId) : null;
  return { restaurant, lines };
}

/** The cart as shown to the user, always checked against the profile as it is now. */
export function describeCart(user: User, { restaurant, lines }: CartContents) {
  const total = lines.reduce((sum, line) => sum + line.dish.price * line.quantity, 0);
  const problems = restaurant
    ? [...checkRestaurant(user, restaurant), ...lines.flatMap((line) => checkDish(user, line.dish))]
    : [];
  return {
    restaurant: restaurant && { id: restaurant.id, name: restaurant.name, is_open: restaurant.isOpen },
    items: lines.map(({ dish, quantity }) => ({
      dish_id: dish.id, name: dish.name, quantity, unit_price: dish.price, line_total: dish.price * quantity,
      allergens: dish.allergens, veg_type: dish.vegType,
    })),
    total,
    budget: user.budget,
    eta_minutes: restaurant ? etaMinutes(lines.map((line) => line.dish.prepMinutes), restaurant, user) : null,
    delivery_address: user.address,
    /** These block the order. */
    problems: problems.map(({ code, message }) => ({ code, message })),
    /** These need an explicit yes from the user. */
    approvals_needed: approvalsNeeded(user, total),
  };
}

export type CartView = ReturnType<typeof describeCart>;

export async function viewCart(db: Database, userId: string): Promise<CartView> {
  return describeCart(await getUser(db, userId), await readCart(db, userId));
}

export async function addToCart(db: Database, userId: string, input: unknown): Promise<CartView> {
  const data = parseInput(addToCartInput, input);
  return db.transaction(async (tx) => {
    await lockCart(tx, userId);
    const user = await getUser(tx, userId);
    const [dish] = await findDishes(tx, [data.dish_id]);
    if (!dish) throw new AppError("NOT_FOUND", "No dish has this id. Use search_restaurants or get_menu to find one.");
    const restaurant = await findRestaurant(tx, dish.restaurantId);
    if (data.restaurant_id && data.restaurant_id !== restaurant.id) {
      throw new AppError("INVALID_INPUT", `${dish.id} is sold by ${restaurant.name} (${restaurant.id}), not by ${data.restaurant_id}. Use get_menu to find that restaurant's dish ids.`);
    }

    const problems = [...checkRestaurant(user, restaurant), ...checkDish(user, dish)];
    if (problems.length > 0) {
      throw new AppError("BLOCKED", `Not added. ${problems.map((problem) => problem.message).join(" ")}`, {
        reasons: problems.map((problem) => problem.code),
      });
    }

    if (data.replace_cart) await tx.delete(cartItems).where(eq(cartItems.userId, userId));
    const current = await readCart(tx, userId);
    if (current.restaurant && current.restaurant.id !== restaurant.id) {
      throw new AppError("OTHER_RESTAURANT_IN_CART",
        `The cart has dishes from ${current.restaurant.name}, and one order can only come from one restaurant. Ask the user whether to start a new cart from ${restaurant.name}.`);
    }

    const quantity = (current.lines.find((line) => line.dish.id === dish.id)?.quantity ?? 0) + data.quantity;
    if (quantity > MAX_QUANTITY) throw new AppError("INVALID_INPUT", `You can order at most ${MAX_QUANTITY} of one dish.`);
    await tx.update(carts).set({ restaurantId: restaurant.id, updatedAt: new Date() }).where(eq(carts.userId, userId));
    await tx.insert(cartItems).values({ userId, dishId: dish.id, quantity })
      .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity } });
    return describeCart(user, await readCart(tx, userId));
  });
}

export async function updateCart(db: Database, userId: string, input: unknown): Promise<CartView> {
  const data = parseInput(updateCartInput, input);
  return db.transaction(async (tx) => {
    await lockCart(tx, userId);
    const line = and(eq(cartItems.userId, userId), eq(cartItems.dishId, data.dish_id));
    const [before] = await tx.select().from(cartItems).where(line);
    if (before && data.quantity > before.quantity) {
      // More of a dish is an add, so it gets the same checks: the profile may have changed since it went in.
      const user = await getUser(tx, userId);
      const [dish] = await findDishes(tx, [data.dish_id]);
      const problems = [...checkRestaurant(user, await findRestaurant(tx, dish.restaurantId)), ...checkDish(user, dish)];
      if (problems.length > 0) {
        throw new AppError("BLOCKED", `Not changed. ${problems.map((problem) => problem.message).join(" ")} You can lower the quantity or remove the dish.`, {
          reasons: problems.map((problem) => problem.code),
        });
      }
    }
    const changed = data.quantity === 0
      ? await tx.delete(cartItems).where(line).returning()
      : await tx.update(cartItems).set({ quantity: data.quantity }).where(line).returning();
    if (changed.length === 0) throw new AppError("NOT_FOUND", "This dish is not in the cart.");
    return viewCart(tx, userId);
  });
}

export async function emptyCart(db: Database, userId: string): Promise<void> {
  await db.delete(cartItems).where(eq(cartItems.userId, userId));
  await db.update(carts).set({ restaurantId: null, updatedAt: new Date() }).where(eq(carts.userId, userId));
}
