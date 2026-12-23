import { z } from "zod";
import { ORDER_STATUSES } from "../domain/order-status";
import { ALLERGENS, CITIES, VEG_TYPES } from "../domain/types";

/** What each tool returns. MCP clients receive these as JSON Schema and check replies against them. */
const restaurant = z.object({
  id: z.string(), name: z.string(), cuisine: z.string(), city: z.enum(CITIES), description: z.string(),
  rating: z.number(), price_band: z.int().describe("1 is cheapest, 4 is most expensive."),
  open_hours: z.string(), is_open: z.boolean().describe("The live status. Trust this, not open_hours."),
});

const dish = z.object({
  id: z.string(), name: z.string(), price: z.int().describe("Rupees."), veg_type: z.enum(VEG_TYPES), jain_friendly: z.boolean(),
  spice_level: z.int(), allergens: z.array(z.enum(ALLERGENS)), rating: z.number(),
  eta_minutes: z.int().describe("Cooking plus travel to this user."),
});

const split = z.array(z.object({
  person: z.string().describe("'You' is the user."), total: z.int(), items: z.array(z.object({ name: z.string(), quantity: z.int() })),
})).optional().describe("Group orders only: what each person owes. The user pays the whole total.");

const approval = z.object({ code: z.enum(["OVER_BUDGET", "LARGE_ORDER"]), message: z.string() });

export const searchOutput = z.object({
  restaurants: z.array(restaurant.extend({ matching_dishes: z.array(dish), total_matching_dishes: z.int() })),
  total_restaurants: z.int(),
  hidden_dishes: z.int().describe("Matching dishes left out because this user can't have them."),
  closed_restaurants: z.array(z.object({ id: z.string(), name: z.string() })).describe("These matched but can't take orders now."),
  other_ideas: z.array(dish.extend({ restaurant_name: z.string(), cuisine: z.string() })).optional()
    .describe("Given when nothing was found: the best-rated dish this user can order now from each cuisine in the city."),
  note: z.string().optional().describe("Something the user should be told about these results."),
  filters_read_from_query: z.object({
    max_price: z.number(), max_eta_minutes: z.number(), min_spice: z.int(), max_spice: z.int(), min_rating: z.number(),
    veg_only: z.boolean(), non_veg_only: z.boolean(), without: z.array(z.enum(ALLERGENS)), jain_only: z.boolean(), sort_by: z.enum(["rating", "price", "eta"]),
  }).partial().optional().describe("Filters that were understood from words in the query, such as 'spicy' or 'under 300'."),
});

export const menuOutput = z.object({
  restaurant,
  can_order: z.boolean(),
  cannot_order_reasons: z.array(z.string()),
  dishes: z.array(dish.extend({ allowed: z.boolean(), blocked_reasons: z.array(z.string()) })),
});

export const cartOutput = z.object({
  restaurant: z.object({ id: z.string(), name: z.string(), is_open: z.boolean() }).nullable(),
  items: z.array(z.object({
    dish_id: z.string(), name: z.string(), quantity: z.int(), unit_price: z.int(), line_total: z.int(),
    allergens: z.array(z.enum(ALLERGENS)), veg_type: z.enum(VEG_TYPES),
    for_people: z.array(z.object({ person: z.string(), quantity: z.int() })).optional().describe("How many of these are for other people of a group order."),
  })),
  split,
  total: z.int().describe("Rupees. There are no extra fees."),
  budget: z.int().nullable(),
  eta_minutes: z.int().nullable(),
  delivery_address: z.string(),
  problems: z.array(z.object({ code: z.enum(["ALLERGEN", "DIET", "RESTAURANT_CLOSED", "OUT_OF_AREA"]), message: z.string() }))
    .describe("These block the order."),
  approvals_needed: z.array(approval).describe("The user must explicitly agree to each of these."),
});

export const previewOutput = cartOutput.extend({
  confirmation_id: z.string(), expires_at: z.string(), next_step: z.string(),
});

export const profileOutput = z.object({
  not_checked: z.array(z.string()).optional().describe("Allergies that could not be saved, because the menu data has no label for them."),
  warning: z.string().optional(),
  allergens: z.array(z.enum(ALLERGENS)),
  cart_problems: z.array(z.string()).describe("Dishes already in the cart that are no longer allowed."),
});

export const orderOutput = z.object({
  order_id: z.string(),
  status: z.enum([...ORDER_STATUSES, "CANCELLED"]),
  steps: z.array(z.enum(ORDER_STATUSES)),
  restaurant: z.object({ id: z.string(), name: z.string() }),
  items: z.array(z.object({
    dish_id: z.string(), name: z.string(), quantity: z.int(), unit_price: z.int(), line_total: z.int(),
  })),
  split,
  total: z.int(), delivery_address: z.string(), placed_at: z.string(), eta_minutes: z.int(), minutes_left: z.int(), can_cancel: z.boolean(),
});

export const ordersOutput = z.object({ orders: z.array(orderOutput).describe("Newest first.") });
