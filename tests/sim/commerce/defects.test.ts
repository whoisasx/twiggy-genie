import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addToCart } from "@/services/cart";
import { searchRestaurants } from "@/services/catalogue";
import { cancelOrder, placeOrder, previewOrder } from "@/services/orders";
import { testDatabase } from "../../helpers";
import { RESTAURANTS, customer } from "./shop";

/** Each test here says what should happen. The ones that fail prove a real defect. */
let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

const search = async (input: Record<string, unknown>, profile = {}) => searchRestaurants(t.db, await customer(t.db, profile), input);
const names = (found: Awaited<ReturnType<typeof search>>) => found.restaurants.flatMap((r) => r.matching_dishes.map((d) => d.name));

describe("words in the search box", () => {
  it.each(["no peanuts", "dessert no nuts"])("'%s' does not answer with peanut dishes", async (query) => {
    const found = await search({ query });
    expect(found.restaurants.flatMap((r) => r.matching_dishes).filter((d) => d.allergens.includes("peanut")).map((d) => d.name)).toEqual([]);
  });
  it.each(["non veg", "non-veg biryani", "nonveg biryani", "non-vegetarian biryani"])("'%s' finds meat, not veg_only", async (query) => {
    const found = await search({ query }, { city: "Mumbai" });
    expect(found.filters_read_from_query?.veg_only).toBeUndefined();
    expect(found.total_restaurants).toBeGreaterThan(0);
  });
  it.each([["dosa under ₹1,500", 1500], ["dosa 300 rupees max", 300]])("'%s' is read as a price limit", async (query, limit) => {
    const found = await search({ query });
    expect(found.filters_read_from_query).toEqual({ max_price: limit });
    expect(found.total_restaurants).toBeGreaterThan(0);
  });
  it.each(["dosa rated above 4", "dosa 4+ rating"])("'%s' still finds dosas", async (query) => {
    expect((await search({ query })).total_restaurants).toBeGreaterThan(0);
  });
  it("'chicken biryani' in Delhi does not match a kathi roll sold by 'Biryani Express 93'", async () => {
    expect(names(await search({ query: "chicken biryani" }, { city: "Delhi" })).filter((name) => !/biryani/i.test(name))).toEqual([]);
  });
});

describe("filters", () => {
  it.each(["north-indian", "north  indian", "NorthIndian", "North Indian food", "Desserts, Chinese"])("cuisine '%s' finds restaurants", async (cuisine) => {
    expect((await search({ cuisine })).total_restaurants).toBeGreaterThan(0);
  });
});

describe("finding a restaurant by its full name", () => {
  it("puts the named restaurant first (open) or in the closed list, for all 120", async () => {
    const users = new Map<string, Awaited<ReturnType<typeof customer>>>();
    const wrong: string[] = [];
    for (const r of RESTAURANTS) {
      if (!users.has(r.city)) users.set(r.city, await customer(t.db, { city: r.city }));
      const found = await searchRestaurants(t.db, users.get(r.city)!, { query: r.name });
      const ok = r.is_open ? found.restaurants[0]?.id === r.id : found.closed_restaurants.some((c) => c.id === r.id);
      if (!ok) wrong.push(`${r.name} -> ${found.restaurants[0]?.name ?? "nothing"}`);
    }
    expect(wrong).toEqual([]);
  }, 60_000);
});

describe("repeating a call after a lost reply", () => {
  const ordered = async () => {
    const user = await customer(t.db);
    await addToCart(t.db, user.id, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(t.db, user.id);
    return { user, confirmation_id, order: await placeOrder(t.db, user.id, { confirmation_id }) };
  };
  it("a repeated place_order points at the order that exists instead of asking for a new preview", async () => {
    const { user, confirmation_id, order } = await ordered();
    const error = await placeOrder(t.db, user.id, { confirmation_id }).then(() => null, (e: { message: string; details?: object }) => e);
    expect(error!.details).toMatchObject({ reason: "ALREADY_USED", order_id: order.order_id });
    expect(error!.message).not.toContain("Call preview_order");
  });
  it("a repeated cancel_order answers CANCELLED again, as its idempotentHint promises", async () => {
    const { user, order } = await ordered();
    await cancelOrder(t.db, user.id, order.order_id);
    expect((await cancelOrder(t.db, user.id, order.order_id)).status).toBe("CANCELLED");
  });
});
