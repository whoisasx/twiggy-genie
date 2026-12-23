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
    .describe("Dish, cuisine or restaurant name, for example 'paneer biryani'. Prefer the filters for spice, price and time. Words like 'spicy' or 'under 300' in here are turned into filters for you."),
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

/** Words that say nothing about which dish is wanted. */
const FILLER = new Set([
  "a", "an", "the", "some", "any", "and", "or", "with", "for", "of", "me", "my", "i", "to", "in", "is", "it", "that", "this", "please",
  "food", "dish", "dishes", "item", "items", "restaurant", "restaurants", "place", "places", "order", "get", "want", "need", "find", "show",
  "give", "have", "like", "something", "anything", "good", "nice", "best", "tasty", "great", "light", "heavy", "meal", "lunch", "dinner",
  "breakfast", "snack", "snacks", "tonight", "today", "now", "near", "nearby", "delivery", "deliver", "delivered", "arrive", "arrives",
  "only", "one", "two", "plate", "plates", "portion", "portions", "rupee", "rupees", "rs", "inr", "minute", "minutes", "min", "mins", "no",
]);

type Hints = Partial<Pick<z.infer<typeof searchInput>, "max_price" | "max_eta_minutes" | "min_spice" | "max_spice" | "veg_only" | "sort_by">>
  & { jain_only?: boolean };

/**
 * An assistant we have never met may put the whole request in the query: "cheap spicy biryani
 * under 300 in 30 minutes". Those words are not in any dish name, so they are read as filters
 * and taken out. What is left is the food.
 */
export function readQuery(query: string): { words: string[]; hints: Hints } {
  const hints: Hints = {};
  let text = ` ${query.toLowerCase().replace(/[₹,]/g, " ")} `;
  const take = (pattern: RegExp, found: (match: RegExpMatchArray) => void) => {
    text = text.replace(pattern, (...match) => {
      found(match as unknown as RegExpMatchArray);
      return " ";
    });
  };
  take(/\b(?:under|below|within|upto|up to|less than|max|maximum|at most)\s+(?:rs\.?\s*|inr\s*)?(\d{2,6})\s*(min|mins|minutes)?\b/g, (match) => {
    if (match[2]) hints.max_eta_minutes = Number(match[1]);
    else hints.max_price = Number(match[1]);
  });
  take(/\b(?:in|within)?\s*(\d{1,3})\s*(?:min|mins|minutes)\b/g, (match) => { hints.max_eta_minutes = Number(match[1]); });
  take(/\b(?:not|non|less|no|low)[\s-]+(?:too\s+)?(?:spicy|spice|teekha|hot)\b|\bmild\b/g, () => { hints.max_spice = 1; });
  take(/\b(?:very\s+|extra\s+)?(?:spicy|teekha|tikha)\b/g, () => { hints.min_spice = 3; });
  take(/\b(?:pure\s+)?(?:veg|vegetarian)\b/g, () => { hints.veg_only = true; });
  take(/\bjain\b/g, () => { hints.jain_only = true; });
  take(/\b(?:cheap|cheapest|budget|affordable|sasta|inexpensive)\b/g, () => { hints.sort_by = "price"; });
  take(/\b(?:quick|quickest|fast|fastest|jaldi|asap)\b/g, () => { hints.sort_by = "eta"; });
  const words = text.split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !FILLER.has(word) && !/^\d+$/.test(word))
    // "2 biryanis" and "biryani" should find the same dishes.
    .map((word) => (word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word));
  return { words, hints };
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
  const asked = parseInput(searchInput, input);
  const { words, hints } = readQuery(asked.query ?? "");
  // A filter the caller set itself always wins over one read from the query text.
  const understood = Object.fromEntries(Object.entries(hints).filter(([name]) => asked[name as keyof typeof asked] === undefined));
  const filters: typeof asked & Hints = { ...asked, ...understood };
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
      && (!filters.jain_only || (dish.vegType === "veg" && dish.jainFriendly))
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
    filters_read_from_query: Object.keys(understood).length > 0 ? understood : undefined,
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
