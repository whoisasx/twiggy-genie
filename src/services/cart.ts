import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client";
import { cartItems, carts, dishes, type GroupMember } from "../db/schema";
import { etaMinutes } from "../domain/eta";
import { checkDishFor, personName, splitBill } from "../domain/group";
import { parseAllergens } from "../domain/profile";
import { approvalsNeeded, checkDish, checkRestaurant } from "../domain/safety";
import { ALLERGENS, DIETS } from "../domain/types";
import { getUser, parseInput, type User } from "./accounts";
import { findDishes, findRestaurant, type Dish, type Restaurant } from "./catalogue";
import { AppError } from "./errors";

export const MAX_QUANTITY = 50;
const MAX_PEOPLE = 12;

const forPerson = z.string().trim().max(40).optional();

export const addToCartInput = z.object({
  dish_id: z.string().trim().toUpperCase().describe("Dish id from search_restaurants or get_menu, for example D0003."),
  quantity: z.int().min(1).max(MAX_QUANTITY).default(1).describe("How many to add."),
  replace_cart: z.boolean().default(false)
    .describe("Empty the cart first. Needed to switch restaurant. Use only after the user agrees."),
  restaurant_id: z.string().trim().toUpperCase().optional().describe("Not needed. If given, it must be the dish's own restaurant."),
  for_person: forPerson.describe("Group orders only: the first name of the other person this dish is for. Leave out for the user's own food. The bill then shows what each person owes."),
  person_diet: z.enum(DIETS).optional().describe("Only with for_person, and only if the user said it: that person's diet. Remembered for this cart."),
  person_allergies: z.array(z.string().max(60)).max(10).optional()
    .describe("Only with for_person, and only if the user said it: that person's allergies. Remembered for this cart, and their dishes are refused if they contain one."),
});

export const updateCartInput = z.object({
  dish_id: z.string().trim().toUpperCase().describe("A dish that is already in the cart."),
  quantity: z.int().min(0).max(MAX_QUANTITY).describe("The new quantity. 0 removes the dish."),
  for_person: forPerson.describe("Group orders only: set how many of this dish are for this person, and leave everyone else's as they are."),
});

export interface CartContents {
  restaurant: Restaurant | null;
  lines: { dish: Dish; quantity: number; forPeople: Record<string, number> }[];
  /** The other people of a group order, by name. */
  group: Record<string, GroupMember>;
}

const others = (forPeople: Record<string, number>) => Object.values(forPeople).reduce((sum, quantity) => sum + quantity, 0);

/** Each person's dishes checked against what the user said about that person. */
function groupProblems({ lines, group }: CartContents) {
  return lines.flatMap((line) => Object.keys(line.forPeople).flatMap((person) => checkDishFor(person, group[person] ?? { allergens: [] }, line.dish)));
}

/** Takes turns: two changes to one user's cart can't run at the same time and mix up. */
export async function lockCart(tx: Database, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart;
}

export async function readCart(db: Database, userId: string): Promise<CartContents> {
  const lines = await db.select({ dish: dishes, quantity: cartItems.quantity, forPeople: cartItems.forPeople }).from(cartItems)
    .innerJoin(dishes, eq(dishes.id, cartItems.dishId))
    .where(eq(cartItems.userId, userId)).orderBy(asc(dishes.id));
  const restaurant = lines.length > 0 ? await findRestaurant(db, lines[0].dish.restaurantId) : null;
  const [cart] = await db.select({ group: carts.group }).from(carts).where(eq(carts.userId, userId));
  return { restaurant, lines, group: cart?.group ?? {} };
}

/** The cart as shown to the user, always checked against the profile as it is now. */
export function describeCart(user: User, contents: CartContents) {
  const { restaurant, lines } = contents;
  const total = lines.reduce((sum, line) => sum + line.dish.price * line.quantity, 0);
  const problems = restaurant
    ? [...checkRestaurant(user, restaurant), ...lines.flatMap((line) => checkDish(user, line.dish)), ...groupProblems(contents)]
    : [];
  const split = splitBill(lines.map((line) => ({ name: line.dish.name, quantity: line.quantity, unitPrice: line.dish.price, forPeople: line.forPeople })));
  return {
    restaurant: restaurant && { id: restaurant.id, name: restaurant.name, is_open: restaurant.isOpen },
    items: lines.map(({ dish, quantity, forPeople }) => ({
      dish_id: dish.id, name: dish.name, quantity, unit_price: dish.price, line_total: dish.price * quantity,
      allergens: dish.allergens, veg_type: dish.vegType,
      ...(others(forPeople) > 0 ? { for_people: Object.entries(forPeople).map(([person, count]) => ({ person, quantity: count })) } : {}),
    })),
    /** Group orders only: what each person owes. The user pays the restaurant the whole total. */
    ...(split.length > 0 ? { split } : {}),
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

/** Adds a person to the cart's group, or adds to what is known about them. Returns the whole group. */
async function rememberPerson(db: Database, userId: string, person: string, said: { person_diet?: GroupMember["diet"]; person_allergies?: string[] }) {
  const { allergens, unknown } = parseAllergens(said.person_allergies ?? []);
  // Better to refuse than to let the user think an allergy is being watched when it can't be.
  if (unknown.length > 0) {
    throw new AppError("INVALID_INPUT", `Not added. The menu data has no label for ${unknown.join(", ")}, so it can't be checked for ${person}. It can check: ${ALLERGENS.join(", ")}. Tell the user, and add the dish again without that allergy only if they agree.`);
  }
  return db.transaction(async (tx) => {
    const group = { ...(await lockCart(tx, userId)).group };
    const key = Object.keys(group).find((name) => name.toLowerCase() === person.toLowerCase()) ?? person;
    const known = group[key] ?? { allergens: [] };
    group[key] = { diet: said.person_diet ?? known.diet, allergens: [...new Set([...known.allergens, ...allergens])] };
    if (Object.keys(group).length > MAX_PEOPLE) throw new AppError("INVALID_INPUT", `A group order can name at most ${MAX_PEOPLE} other people.`);
    await tx.update(carts).set({ group }).where(eq(carts.userId, userId));
    return group;
  });
}

export async function addToCart(db: Database, userId: string, input: unknown): Promise<CartView> {
  const data = parseInput(addToCartInput, input);
  const person = personName(data.for_person);
  // Saved on its own, before the dish is looked at: what was said about a person must stay known even when this dish is refused.
  const group = person ? await rememberPerson(db, userId, person, data) : {};
  return db.transaction(async (tx) => {
    await lockCart(tx, userId);
    const user = await getUser(tx, userId);
    const [dish] = await findDishes(tx, [data.dish_id]);
    if (!dish) throw new AppError("NOT_FOUND", "No dish has this id. Use search_restaurants or get_menu to find one.");
    const restaurant = await findRestaurant(tx, dish.restaurantId);
    if (data.restaurant_id && data.restaurant_id !== restaurant.id) {
      throw new AppError("INVALID_INPUT", `${dish.id} is sold by ${restaurant.name} (${restaurant.id}), not by ${data.restaurant_id}. Use get_menu to find that restaurant's dish ids.`);
    }

    // A friend's dish is still checked against the user's own profile: "it's for a friend" must not open a way around it.
    const who = person && Object.keys(group).find((name) => name.toLowerCase() === person.toLowerCase())!;
    const problems = [...checkRestaurant(user, restaurant), ...checkDish(user, dish), ...(who ? checkDishFor(who, group[who], dish) : [])];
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

    const line = current.lines.find((line) => line.dish.id === dish.id);
    const quantity = (line?.quantity ?? 0) + data.quantity;
    if (quantity > MAX_QUANTITY) throw new AppError("INVALID_INPUT", `You can order at most ${MAX_QUANTITY} of one dish.`);
    const forPeople = { ...line?.forPeople };
    if (who) forPeople[who] = (forPeople[who] ?? 0) + data.quantity;
    await tx.update(carts).set({ restaurantId: restaurant.id, updatedAt: new Date() }).where(eq(carts.userId, userId));
    await tx.insert(cartItems).values({ userId, dishId: dish.id, quantity, forPeople })
      .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity, forPeople } });
    return describeCart(user, await readCart(tx, userId));
  });
}

export async function updateCart(db: Database, userId: string, input: unknown): Promise<CartView> {
  const data = parseInput(updateCartInput, input);
  return db.transaction(async (tx) => {
    await lockCart(tx, userId);
    const line = and(eq(cartItems.userId, userId), eq(cartItems.dishId, data.dish_id));
    const [before] = await tx.select().from(cartItems).where(line);
    if (!before) throw new AppError("NOT_FOUND", "This dish is not in the cart.");
    const forPeople = { ...before.forPeople };
    const person = personName(data.for_person);
    let quantity = data.quantity;
    if (person) {
      // Only this person's share changes: the line grows or shrinks by the difference.
      const who = Object.keys(forPeople).find((name) => name.toLowerCase() === person.toLowerCase());
      if (!who) throw new AppError("NOT_FOUND", `None of this dish is for ${person}. Use add_to_cart with for_person to add it for them.`);
      quantity = before.quantity - forPeople[who] + data.quantity;
      if (data.quantity === 0) delete forPeople[who]; else forPeople[who] = data.quantity;
      if (quantity > MAX_QUANTITY) throw new AppError("INVALID_INPUT", `You can order at most ${MAX_QUANTITY} of one dish.`);
    } else {
      // Fewer than the others were given: the user's own go first, then the person named last gives some up.
      for (const name of Object.keys(forPeople).reverse()) {
        const over = others(forPeople) - quantity;
        if (over <= 0) break;
        if (forPeople[name] <= over) delete forPeople[name]; else forPeople[name] -= over;
      }
    }
    if (quantity > before.quantity) {
      // More of a dish is an add, so it gets the same checks: the profile may have changed since it went in.
      const user = await getUser(tx, userId);
      const [dish] = await findDishes(tx, [data.dish_id]);
      const { group } = await readCart(tx, userId);
      const problems = [...checkRestaurant(user, await findRestaurant(tx, dish.restaurantId)), ...checkDish(user, dish),
        ...Object.keys(forPeople).flatMap((name) => checkDishFor(name, group[name] ?? { allergens: [] }, dish))];
      if (problems.length > 0) {
        throw new AppError("BLOCKED", `Not changed. ${problems.map((problem) => problem.message).join(" ")} You can lower the quantity or remove the dish.`, {
          reasons: problems.map((problem) => problem.code),
        });
      }
    }
    if (quantity === 0) await tx.delete(cartItems).where(line);
    else await tx.update(cartItems).set({ quantity, forPeople }).where(line);
    return viewCart(tx, userId);
  });
}

export async function emptyCart(db: Database, userId: string): Promise<void> {
  await db.delete(cartItems).where(eq(cartItems.userId, userId));
  await db.update(carts).set({ restaurantId: null, group: {}, updatedAt: new Date() }).where(eq(carts.userId, userId));
}
