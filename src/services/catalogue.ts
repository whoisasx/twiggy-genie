import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { travelMinutes } from "../domain/eta";
import { checkDish, checkRestaurant, safeDescription } from "../domain/safety";
import { parseInput, type User } from "./accounts";
import { AppError } from "./errors";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;

const MAX_RESTAURANTS = 8;
const MAX_DISHES_EACH = 4;

export const searchInput = z.object({
  query: z.string().trim().max(100).optional()
    .describe("Dish, cuisine or restaurant name, for example 'paneer biryani'. Leave out words like spicy or cheap; use the filters."),
  cuisine: z.string().trim().max(50).optional()
    .describe("South Indian, North Indian, Chinese, Biryani, Street Food, Healthy, Desserts or Seafood."),
  veg_only: z.boolean().optional().describe("Only vegetarian dishes. The user's own diet is always applied."),
  max_price: z.number().positive().optional().describe("Highest price of one dish, in rupees."),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating."),
  max_eta_minutes: z.number().positive().optional().describe("Longest delivery time: cooking plus travel."),
  min_spice: z.int().min(0).max(5).optional().describe("Lowest spice level, 0 to 5. Use 3 for 'spicy'."),
  max_spice: z.int().min(0).max(5).optional().describe("Highest spice level, 0 to 5. Use 1 for 'mild'."),
  sort_by: z.enum(["rating", "price", "eta"]).optional().describe("Defaults to rating."),
});

const FILLER = new Set(["a", "an", "the", "some", "any", "and", "or", "with", "for", "of", "me", "food", "dish", "dishes", "restaurant"]);

/** "2 biryanis" and "biryani" should find the same dishes. */
function searchWords(query: string): string[] {
  return query.toLowerCase().split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !FILLER.has(word))
    .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
}

const hasAll = (text: string, words: string[]) => words.every((word) => text.toLowerCase().includes(word));

/** What the AI and the website may see. The restaurant's own description is left out on purpose. */
export function publicRestaurant(restaurant: Restaurant) {
  return {
    id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine, city: restaurant.city,
    description: safeDescription(restaurant), rating: restaurant.rating, price_band: restaurant.priceBand,
    open_hours: restaurant.openHours, is_open: restaurant.isOpen,
  };
}

function publicDish(dish: Dish, travel: number) {
  return {
    id: dish.id, name: dish.name, price: dish.price, veg_type: dish.vegType, jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel, allergens: dish.allergens, rating: dish.rating, eta_minutes: dish.prepMinutes + travel,
  };
}

type Row = { restaurant: Restaurant; dish: Dish };

/** Real alternatives, so the assistant never has to guess what else there is: one good dish from each cuisine. */
function otherIdeas(rows: Row[], user: User, limits: Pick<z.infer<typeof searchInput>, "max_price" | "max_eta_minutes" | "veg_only">) {
  const best = new Map<string, ReturnType<typeof publicDish> & { restaurant_name: string; cuisine: string }>();
  for (const { restaurant, dish } of rows) {
    const item = publicDish(dish, travelMinutes(restaurant, user));
    if (!restaurant.isOpen || checkDish(user, dish).length > 0 || (limits.veg_only && dish.vegType !== "veg")
      || item.price > (limits.max_price ?? Infinity) || item.eta_minutes > (limits.max_eta_minutes ?? Infinity)) continue;
    const current = best.get(restaurant.cuisine);
    if (!current || item.rating > current.rating || (item.rating === current.rating && item.id < current.id)) {
      best.set(restaurant.cuisine, { ...item, restaurant_name: restaurant.name, cuisine: restaurant.cuisine });
    }
  }
  return [...best.values()].sort((a, b) => a.cuisine.localeCompare(b.cuisine));
}

/** The cuisines that can be ordered in a city right now. */
export async function openCuisines(db: Database, city: User["city"]): Promise<string[]> {
  const rows = await db.selectDistinct({ cuisine: restaurants.cuisine }).from(restaurants)
    .where(and(eq(restaurants.city, city), eq(restaurants.isOpen, true)));
  return rows.map((row) => row.cuisine).sort();
}

export async function searchRestaurants(db: Database, user: User, input: unknown) {
  const filters = parseInput(searchInput, input);
  const words = searchWords(filters.query ?? "");
  const cuisine = filters.cuisine?.toLowerCase();

  // One city is 20 restaurants and 500 dishes, so filtering here is quick and reuses the tested safety rules.
  const rows = await db.select({ restaurant: restaurants, dish: dishes }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(restaurants.city, user.city));

  // Prefer dish names. Otherwise "dosa" would also return every dish sold by "Dosa Express".
  const byDishName = rows.some((row) => hasAll(row.dish.name, words));
  const matches = rows.filter(({ restaurant, dish }) => {
    const text = byDishName ? dish.name : `${dish.name} ${restaurant.cuisine} ${restaurant.name}`;
    const eta = dish.prepMinutes + travelMinutes(restaurant, user);
    return hasAll(text, words)
      && (!cuisine || restaurant.cuisine.toLowerCase().includes(cuisine))
      && (!filters.veg_only || dish.vegType === "veg")
      && (filters.max_price === undefined || dish.price <= filters.max_price)
      && (filters.min_rating === undefined || restaurant.rating >= filters.min_rating)
      && (filters.max_eta_minutes === undefined || eta <= filters.max_eta_minutes)
      && (filters.min_spice === undefined || dish.spiceLevel >= filters.min_spice)
      && (filters.max_spice === undefined || dish.spiceLevel <= filters.max_spice);
  });

  const closed = new Map<string, string>();
  const groups = new Map<string, { restaurant: Restaurant; travel: number; dishes: ReturnType<typeof publicDish>[] }>();
  let hiddenForSafety = 0;
  for (const { restaurant, dish } of matches) {
    if (!restaurant.isOpen) {
      closed.set(restaurant.id, restaurant.name);
      continue;
    }
    if (checkDish(user, dish).length > 0) {
      hiddenForSafety += 1;
      continue;
    }
    const group = groups.get(restaurant.id) ?? { restaurant, travel: travelMinutes(restaurant, user), dishes: [] };
    group.dishes.push(publicDish(dish, group.travel));
    groups.set(restaurant.id, group);
  }

  const sortBy = filters.sort_by ?? "rating";
  type Item = ReturnType<typeof publicDish>;
  const compare = (a: Item, b: Item) => (sortBy === "price" ? a.price - b.price
    : sortBy === "eta" ? a.eta_minutes - b.eta_minutes : b.rating - a.rating) || a.id.localeCompare(b.id);

  const sorted = [...groups.values()].map((group) => ({ ...group, dishes: group.dishes.sort(compare) }))
    .sort((a, b) => (sortBy === "rating" ? b.restaurant.rating - a.restaurant.rating : 0) || compare(a.dishes[0], b.dishes[0]));

  return {
    restaurants: sorted.slice(0, MAX_RESTAURANTS).map(({ restaurant, dishes: found }) => ({
      ...publicRestaurant(restaurant),
      matching_dishes: found.slice(0, MAX_DISHES_EACH),
      total_matching_dishes: found.length,
    })),
    total_restaurants: sorted.length,
    /** So the assistant can say why something is missing instead of claiming it doesn't exist. */
    hidden_dishes: hiddenForSafety,
    closed_restaurants: [...closed].map(([id, name]) => ({ id, name })),
    other_ideas: sorted.length > 0 ? undefined : otherIdeas(rows, user, filters),
  };
}

export async function findRestaurant(db: Database, id: string): Promise<Restaurant> {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, id.trim().toUpperCase()));
  if (!restaurant) throw new AppError("NOT_FOUND", "No restaurant has this id. Use search_restaurants to find one.");
  return restaurant;
}

export async function findDishes(db: Database, ids: string[]): Promise<Dish[]> {
  return ids.length === 0 ? [] : db.select().from(dishes).where(inArray(dishes.id, ids));
}

/** The whole menu. Dishes this user can't have stay visible, marked with the reason. */
export async function getMenu(db: Database, user: User, restaurantId: string) {
  const restaurant = await findRestaurant(db, restaurantId);
  const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurant.id)).orderBy(asc(dishes.id));
  const travel = travelMinutes(restaurant, user);
  const problems = checkRestaurant(user, restaurant);
  return {
    restaurant: publicRestaurant(restaurant),
    can_order: problems.length === 0,
    cannot_order_reasons: problems.map((problem) => problem.message),
    dishes: menu.map((dish) => {
      const reasons = checkDish(user, dish).map((problem) => problem.message);
      return { ...publicDish(dish, travel), allowed: reasons.length === 0, blocked_reasons: reasons };
    }),
  };
}
