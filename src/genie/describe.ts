import type { FoundDish, GenieEvent, Preview } from "./events";
import type { CartView } from "../services/cart";
import type { OrderView } from "../services/orders";

/* eslint-disable @typescript-eslint/no-explicit-any -- tool input comes from the AI, so its shape is unknown here. */

/** Turns a tool call into one line a person can read. */
function label(name: string, input: any, result?: any): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  switch (name) {
    case "search_restaurants": {
      const filters = [
        input?.query && `“${input.query}”`, input?.cuisine, input?.veg_only && "veg",
        input?.max_price && `under ₹${input.max_price}`, input?.max_eta_minutes && `within ${input.max_eta_minutes} min`,
        input?.min_rating && `rated ${input.min_rating}+`, input?.min_spice && "spicy", input?.max_spice !== undefined && "mild",
      ].filter(Boolean).join(", ");
      const hidden = result?.hidden_dishes;
      const found = result && `: ${plural(result.total_restaurants, "restaurant")}${hidden ? `, ${plural(hidden, "dish").replace("dishs", "dishes")} left out for your diet or allergies` : ""}`;
      return `Searched ${filters || "all restaurants"}${found ?? ""}`;
    }
    case "get_menu": return result ? `Read the menu of ${result.restaurant.name}` : "Reading a menu";
    case "add_to_cart": return result ? `Added to the cart${input?.for_person ? ` for ${input.for_person}` : ""}, total ₹${result.total}` : input?.for_person ? `Adding to the cart for ${input.for_person}` : "Adding to the cart";
    case "update_cart": return result ? `Changed the cart, total ₹${result.total}` : "Changing the cart";
    case "view_cart": return "Checked the cart";
    case "preview_order": return result ? `Prepared the order summary, total ₹${result.total}` : "Preparing the order summary";
    case "place_order": return result ? "Placed the order" : "Placing the order";
    case "track_order": return result ? `Checked the order: ${result.status.toLowerCase().replaceAll("_", " ")}` : "Checking the order";
    case "list_orders": return result ? `Looked at your past orders: ${result.orders.length} found` : "Looking at your past orders";
    case "cancel_order": return result ? "Cancelled the order" : "Cancelling the order";
    case "add_allergies": return result ? `Saved your allergies: ${result.allergens.join(", ")}` : "Saving an allergy";
    default: return name;
  }
}

/**
 * A refusal's message is written for the assistant ("tell the user exactly this..."). The person
 * reading the steps gets a plain reason instead.
 */
const WHY_NOT: Record<string, string> = {
  USER_HAS_NOT_CONFIRMED: "waiting for your yes",
  APPROVAL_REQUIRED: "needs your OK first",
  CONFIRMATION_INVALID: "the bill changed, so a new one is needed",
  OTHER_RESTAURANT_IN_CART: "your cart is from another restaurant",
  BLOCKED: "doesn't fit your diet or allergies, or the restaurant is closed",
  EMPTY_CART: "the cart is empty",
  NOT_FOUND: "not found",
  NOT_CANCELLABLE: "too late to cancel",
  INVALID_INPUT: "that didn't work",
  RATE_LIMITED: "too many requests, one moment",
};

/** Every dish of a search, up to four from one restaurant. The screen picks which to show once Genie's words are known. */
function foundDishes(result: any): FoundDish[] {
  const card = (dish: any, place: any): FoundDish => ({
    id: dish.id, name: dish.name, price: dish.price, veg_type: dish.veg_type, spice_level: dish.spice_level, rating: dish.rating,
    eta_minutes: dish.eta_minutes, restaurant_id: place.id, restaurant: place.name, cuisine: place.cuisine,
  });
  const found: FoundDish[] = (result?.restaurants ?? []).flatMap((place: any) => (place.matching_dishes ?? []).map((dish: any) => card(dish, place)));
  return found.slice(0, 32);
}

export function startEvent(id: string, name: string, input: unknown): GenieEvent {
  return { type: "step", id, label: label(name, input), state: "running" };
}

/** What the screen should show once a tool has finished. */
export function finishEvents(id: string, name: string, input: unknown, failed: boolean, result: any): GenieEvent[] {
  if (failed) {
    return [{ type: "step", id, label: `${label(name, input)}: ${WHY_NOT[result?.error?.code] ?? "didn't work"}`, state: "failed" }];
  }
  const events: GenieEvent[] = [{ type: "step", id, label: label(name, input, result), state: "ok" }];
  if (name === "search_restaurants") {
    const dishes = foundDishes(result);
    if (dishes.length > 0) events.push({ type: "found", dishes, hidden: result?.hidden_dishes ?? 0 });
  }
  if (name === "preview_order") events.push({ type: "preview", preview: result as Preview }, { type: "cart", cart: result as CartView });
  if (["add_to_cart", "update_cart", "view_cart"].includes(name)) events.push({ type: "cart", cart: result as CartView });
  if (["place_order", "cancel_order"].includes(name)) events.push({ type: "order", order: result as OrderView });
  if (name === "add_allergies") events.push({ type: "allergens", allergens: result.allergens });
  return events;
}
