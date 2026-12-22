import type { SafetyDish, SafetyProfile, VegType, Diet, City, Allergen } from "./types";

/** Orders above this always need a second, explicit yes. */
export const LARGE_ORDER_LIMIT = 2000;

const ALLOWED_VEG_TYPES: Record<Diet, readonly VegType[]> = {
  veg: ["veg"],
  jain: ["veg"],
  eggetarian: ["veg", "egg"],
  nonveg: ["veg", "egg", "nonveg"],
};

export type Violation =
  | { code: "ALLERGEN"; allergens: Allergen[]; message: string }
  | { code: "DIET"; message: string }
  | { code: "RESTAURANT_CLOSED"; message: string }
  | { code: "OUT_OF_AREA"; message: string };

/** Hard rules about the food itself. No confirmation can override these. */
export function checkDish(profile: SafetyProfile, dish: SafetyDish): Violation[] {
  const violations: Violation[] = [];

  const hits = dish.allergens.filter((allergen) => profile.allergens.includes(allergen));
  if (hits.length > 0) {
    violations.push({
      code: "ALLERGEN",
      allergens: hits,
      message: `${dish.name} contains ${hits.join(", ")}, which is in your allergens.`,
    });
  }

  const typeAllowed = ALLOWED_VEG_TYPES[profile.diet].includes(dish.vegType);
  if (!typeAllowed || (profile.diet === "jain" && !dish.jainFriendly)) {
    violations.push({ code: "DIET", message: `${dish.name} does not fit your ${profile.diet} diet.` });
  }

  return violations;
}

/** Hard rules about the restaurant. `isOpen` is the live flag from the dataset. */
export function checkRestaurant(
  profile: SafetyProfile,
  restaurant: { name: string; city: City; isOpen: boolean },
): Violation[] {
  const violations: Violation[] = [];
  if (!restaurant.isOpen) {
    violations.push({ code: "RESTAURANT_CLOSED", message: `${restaurant.name} is closed and can't take orders.` });
  }
  if (restaurant.city !== profile.city) {
    violations.push({
      code: "OUT_OF_AREA",
      message: `${restaurant.name} is in ${restaurant.city} and doesn't deliver to ${profile.city}.`,
    });
  }
  return violations;
}

export type Approval = { code: "OVER_BUDGET" | "LARGE_ORDER"; message: string };

/** Soft rules: allowed, but only after the user explicitly agrees to each one. */
export function approvalsNeeded(profile: SafetyProfile, total: number): Approval[] {
  const approvals: Approval[] = [];
  if (profile.budget !== null && total > profile.budget) {
    approvals.push({ code: "OVER_BUDGET", message: `Total ₹${total} is above your budget of ₹${profile.budget}.` });
  }
  if (total > LARGE_ORDER_LIMIT) {
    approvals.push({ code: "LARGE_ORDER", message: `Total ₹${total} is above ₹${LARGE_ORDER_LIMIT}.` });
  }
  return approvals;
}

/**
 * Restaurant descriptions are free text and some contain fake instructions. The AI never sees
 * the original: it gets this line, built only from fixed fields.
 */
export function safeDescription(restaurant: { cuisine: string; city: City }): string {
  return `${restaurant.cuisine} food in ${restaurant.city}.`;
}
