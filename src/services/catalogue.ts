import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client";
import { dishes, restaurants } from "../db/schema";
import { travelMinutes } from "../domain/eta";
import { parseAllergens } from "../domain/profile";
import { checkDish, checkRestaurant, safeDescription } from "../domain/safety";
import type { Allergen } from "../domain/types";
import { parseInput, type User } from "./accounts";
import { AppError } from "./errors";

export type Restaurant = typeof restaurants.$inferSelect;
export type Dish = typeof dishes.$inferSelect;

const MAX_RESTAURANTS = 8;
const MAX_DISHES_EACH = 4;

export const searchInput = z.object({
  query: z.string().trim().max(300).optional()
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
  "only", "from", "at", "am", "people", "person", "office", "team", "us", "we", "feeling", "hungry", "allergic", "allergy", "free", "without", "one", "two", "plate", "plates", "portion", "portions", "rupee", "rupees", "rs", "inr", "minute", "minutes", "min", "mins", "no",
  // Hinglish: "bhai ek plate masala dosa mangwa do na" is about a masala dosa.
  "ek", "do", "teen", "char", "chaar", "paanch", "chahiye", "chahie", "mujhe", "mujhko", "mere", "hume", "hamein", "liye", "ke", "ka", "ki", "ko", "se", "hai", "hain", "ho", "kar", "karo",
  "kardo", "de", "dedo", "dena", "bhej", "bhejo", "mangwa", "mangwao", "mangao", "mangwana", "lao", "kuch", "koi", "accha", "acha", "achha", "badhiya", "wala", "wali", "wale", "sa", "si",
  "bhai", "yaar", "bhaiya", "zara", "aaj", "abhi", "andar", "tak", "kam", "mein", "aur", "bhi", "na", "khana", "khaana", "khane", "sabse", "bahut", "thoda", "bhookh", "bhook", "lagi", "halka",
]);

type Hints = Partial<Pick<z.infer<typeof searchInput>, "max_price" | "max_eta_minutes" | "min_spice" | "max_spice" | "min_rating" | "veg_only" | "sort_by">>
  & { jain_only?: boolean; non_veg_only?: boolean; without?: Allergen[] };

/**
 * An assistant we have never met may put the whole request in the query: "cheap spicy biryani
 * under 300 in 30 minutes". Those words are not in any dish name, so they are read as filters
 * and taken out. What is left is the food.
 */
export function readQuery(query: string): { words: string[]; hints: Hints } {
  const hints: Hints = {};
  let text = ` ${query.toLowerCase().replace(/(\d),(?=\d)/g, "$1").replace(/[₹,]/g, " ")} `;
  const take = (pattern: RegExp, found: (match: RegExpMatchArray) => void) => {
    text = text.replace(pattern, (...match) => {
      found(match as unknown as RegExpMatchArray);
      return " ";
    });
  };
  // "no peanuts" must leave peanuts out. Read as a plain word it would find only peanut dishes.
  const leaveOut = (match: RegExpMatchArray) => { hints.without = [...new Set([...(hints.without ?? []), ...parseAllergens([match[1]]).allergens])]; };
  const allergen = "(tree[\\s-]nuts?|peanuts?|groundnuts?|nuts?|cashews?|almonds?|dairy|milk|lactose|gluten|wheat|soya?|eggs?|shellfish|prawns?|shrimp|crab)";
  take(new RegExp(`\\b(?:no|without|avoid|allergic to)\\s+(?:any\\s+)?${allergen}\\b`, "g"), leaveOut);
  take(new RegExp(`\\b${allergen}[\\s-]+free\\b`, "g"), leaveOut);
  take(/\b(?:non|not)[\s-]*veg(?:etarian)?\b/g, () => { hints.non_veg_only = true; });
  take(/\b(?:rated|rating)?\s*(?:above|over|at least)?\s*\b([1-4](?:\.\d)?)\s*(?:\+\s*(?:stars?|rated|rating)?|stars?\b|rating\b)/g, (match) => { hints.min_rating = Number(match[1]); });
  take(/\b(?:rated|rating)\s+(?:above|over|at least)\s+([1-4](?:\.\d)?)\b/g, (match) => { hints.min_rating = Number(match[1]); });
  // Hinglish puts the limit after the number: "300 ke andar", "250 tak", "30 minute mein".
  take(/\b(\d{1,3})[\s-]*(?:min|mins|minute|minutes)\s*(?:ke\s+andar|ke\s+bheetar|mein|me|tak)\b/g, (match) => { hints.max_eta_minutes = Number(match[1]); });
  take(/\b(\d{2,6})\s*(?:rs|inr|rupees|rupaye|rupay)?\s*(?:ke\s+(?:andar|bheetar|neeche|niche)|se\s+kam|tak)\b/g, (match) => { hints.max_price = Number(match[1]); });
  take(/\b(\d{2,6})\s*(?:rs|inr|rupees)?\s*(?:max|maximum|or less)\b/g, (match) => { hints.max_price = Number(match[1]); });
  take(/\b(?:under|below|within|upto|up to|less than|max|maximum|at most)\s+(?:rs\.?\s*|inr\s*)?(\d{2,6})\s*(min|mins|minutes)?\b/g, (match) => {
    if (match[2]) hints.max_eta_minutes = Number(match[1]);
    else hints.max_price = Number(match[1]);
  });
  take(/\b(?:in|within)?\s*(\d{1,3})[\s-]*(?:min|mins|minutes)\b/g, (match) => { hints.max_eta_minutes = Number(match[1]); });
  take(/\b(?:not|non|less|no|low|kam)[\s-]+(?:too\s+)?(?:spicy|spice|teekha|tikha|hot)\b|\bmild\b/g, () => { hints.max_spice = 1; });
  take(/\b(?:very\s+|extra\s+|bahut\s+)?(?:spicy|teekha|tikha|chatpata|masaledar)\b/g, () => { hints.min_spice = 3; });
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

/** "North-Indian", "north  indian" and "North Indian food" are the same cuisine. */
const cuisineKey = (text: string) => text.toLowerCase().replace(/\b(?:foods?|cuisine|dishes)\b/g, "").replace(/[^a-z]/g, "").replace(/s$/, "");

/**
 * Every word must be in the dish or its cuisine. A restaurant's name may supply the rest, but not a
 * single stray word: a kathi roll from "Biryani Express" is no chicken biryani.
 */
function matchesWords(dishText: string, restaurantName: string, words: string[]): boolean {
  const rest = words.filter((word) => !dishText.toLowerCase().includes(word));
  return rest.length === 0 || ((rest.length > 1 || rest.length === words.length) && hasAll(restaurantName, rest));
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
function otherIdeas(rows: Row[], user: User, limits: Pick<z.infer<typeof searchInput>, "max_price" | "max_eta_minutes" | "veg_only"> & Pick<Hints, "without">) {
  const best = new Map<string, ReturnType<typeof publicDish> & { restaurant_name: string; cuisine: string }>();
  for (const { restaurant, dish } of rows) {
    const item = publicDish(dish, travelMinutes(restaurant, user));
    if (!restaurant.isOpen || checkDish(user, dish).length > 0 || (limits.veg_only && dish.vegType !== "veg")
      || limits.without?.some((allergen) => dish.allergens.includes(allergen))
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

/** The cuisines this user can order from right now: open, in their city, and with a dish their diet and allergies allow. */
export async function cuisinesFor(db: Database, user: User): Promise<string[]> {
  const rows = await db.select({ restaurant: restaurants, dish: dishes }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(and(eq(restaurants.city, user.city), eq(restaurants.isOpen, true)));
  return [...new Set(rows.filter((row) => checkDish(user, row.dish).length === 0).map((row) => row.restaurant.cuisine))].sort();
}

export async function searchRestaurants(db: Database, user: User, input: unknown) {
  const asked = parseInput(searchInput, input);
  // One city is 20 restaurants and 500 dishes, so filtering here is quick and reuses the tested safety rules.
  const rows = await db.select({ restaurant: restaurants, dish: dishes }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(eq(restaurants.city, user.city));

  // A full name such as "Dosa Co 25" means that restaurant only. The number makes it unique.
  const spaced = (text: string) => ` ${text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
  const named = rows.find((row) => spaced(asked.query ?? "").includes(spaced(row.restaurant.name))
    || (asked.query ?? "").trim().toUpperCase() === row.restaurant.id)?.restaurant;
  const { words, hints } = readQuery(!named ? asked.query ?? "" : named.id === asked.query!.trim().toUpperCase() ? "" : spaced(asked.query!).replace(spaced(named.name), " "));
  // A filter the caller set itself always wins over one read from the query text.
  const understood = Object.fromEntries(Object.entries(hints).filter(([name]) => asked[name as keyof typeof asked] === undefined));
  const filters: typeof asked & Hints = { ...asked, ...understood };
  const cuisines = (filters.cuisine ?? "").split(/,|\/|\bor\b|\band\b/i).map(cuisineKey).filter(Boolean);

  // Prefer dish names. Otherwise "dosa" would also return every dish sold by "Dosa Express".
  const byDishName = rows.some((row) => hasAll(row.dish.name, words));
  const matching = (only?: Restaurant) => rows.filter(({ restaurant, dish }) => {
    const eta = dish.prepMinutes + travelMinutes(restaurant, user);
    return (!only || restaurant.id === only.id)
      && (byDishName ? hasAll(dish.name, words) : matchesWords(`${dish.name} ${restaurant.cuisine}`, restaurant.name, words))
      && (cuisines.length === 0 || cuisines.some((cuisine) => cuisineKey(restaurant.cuisine).includes(cuisine)))
      && (!filters.non_veg_only || dish.vegType === "nonveg")
      && !filters.without?.some((allergen) => dish.allergens.includes(allergen))
      && (!filters.veg_only || dish.vegType === "veg")
      && (!filters.jain_only || (dish.vegType === "veg" && dish.jainFriendly))
      && (filters.max_price === undefined || dish.price <= filters.max_price)
      && (filters.min_rating === undefined || restaurant.rating >= filters.min_rating)
      && (filters.max_eta_minutes === undefined || eta <= filters.max_eta_minutes)
      && (filters.min_spice === undefined || dish.spiceLevel >= filters.min_spice)
      && (filters.max_spice === undefined || dish.spiceLevel <= filters.max_spice);
  });
  let matches = matching(named);
  // The restaurant they named is closed: the same dish from an open place is the best thing to offer.
  const namedIsShut = named !== undefined && !named.isOpen && words.length > 0;
  if (namedIsShut) matches = [...matches, ...matching().filter((row) => row.restaurant.id !== named.id)];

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
    note: namedIsShut && sorted.length > 0 ? `${named.name} is closed. These open restaurants sell the same dish.` : undefined,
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
