import { parseCity } from "../domain/profile";
import type { User } from "../services/accounts";
import { AppError } from "../services/errors";
import type { Tool } from "./tools";

/**
 * An assistant or test script we have never met has to guess argument names. A wrong guess used
 * to be dropped without a word, so `qty: 3` quietly added one dish. These are the common guesses.
 */
const ALIASES: Record<string, string> = {
  qty: "quantity", count: "quantity", amount: "quantity", number: "quantity",
  dish: "dish_id", item: "dish_id", item_id: "dish_id",
  restaurant: "restaurant_id",
  confirmation: "confirmation_id", confirmation_code: "confirmation_id", confirm_id: "confirmation_id", preview_id: "confirmation_id",
  order: "order_id",
  q: "query", search: "query", text: "query", keyword: "query", keywords: "query", term: "query", dish_name: "query", name: "query",
  price_max: "max_price", max_budget: "max_price", budget: "max_price", price_limit: "max_price", price: "max_price",
  rating: "min_rating", rating_min: "min_rating",
  veg: "veg_only", vegetarian: "veg_only", is_veg: "veg_only",
  max_eta: "max_eta_minutes", eta: "max_eta_minutes", max_delivery_time: "max_eta_minutes", max_time: "max_eta_minutes",
  sort: "sort_by", order_by: "sort_by",
  allergens: "allergies", allergy: "allergies",
};

/** Says nothing about the request, so it is safe to drop. */
const snake = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/[\s-]+/g, "_").toLowerCase();

/** Renames guessed argument names to the real ones. Never overwrites an argument that was given properly. */
export function renameArguments(tool: Pick<Tool, "input">, given: Record<string, unknown>): Record<string, unknown> {
  const known = Object.keys(tool.input.shape);
  const ids = known.filter((name) => name.endsWith("_id"));
  const result: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(given)) {
    if (known.includes(name)) result[name] = value;
  }
  for (const [name, value] of Object.entries(given)) {
    if (known.includes(name)) continue;
    const plain = snake(name);
    const target = known.includes(plain) ? plain : plain === "id" && ids.length === 1 ? ids[0] : ALIASES[plain];
    if (target && known.includes(target) && !(target in result)) result[target] = value;
    else result[name] = value;
  }
  return result;
}

/**
 * Refuses a city that isn't the user's: ignoring it would answer for the wrong city without a word.
 * Other unknown arguments are ignored on purpose. They are mostly attempts such as "force: true",
 * and the caller should get the real refusal (the allergy, the missing yes), not a complaint about a name.
 */
export function refuseUnknownArguments(tool: Pick<Tool, "name" | "input">, user: User, given: Record<string, unknown>): void {
  const known = Object.keys(tool.input.shape);
  for (const [name, value] of Object.entries(given)) {
    if (known.includes(name)) continue;
    if (snake(name) === "city" && tool.name === "search_restaurants") {
      if (typeof value === "string" && parseCity(value) === user.city) continue;
      throw new AppError("INVALID_INPUT", `The city comes from the user's profile, which says ${user.city}. This tool can't search or order in another city.`);
    }
  }
}
