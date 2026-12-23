import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dishes, orders, restaurants } from "@/db/schema";
import { createTestUser, updateProfile } from "@/services/accounts";
import { addToCart, updateCart, viewCart } from "@/services/cart";
import { getMenu, openCuisines, readQuery, searchRestaurants } from "@/services/catalogue";
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from "@/services/orders";
import { testDatabase } from "./helpers";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

const newUser = async (profile: Record<string, unknown> = {}) =>
  (await createTestUser(t.db, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: null, ...profile })).user;

/** A dish the user is allowed to order, from an open restaurant in their city. */
const anyDish = async (city: "Bengaluru" | "Pune" = "Bengaluru", skipRestaurant = "") => {
  const rows = await t.db.select({ dish: dishes }).from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(and(eq(restaurants.city, city), eq(restaurants.isOpen, true), eq(dishes.vegType, "veg")));
  return rows.map((row) => row.dish).find((dish) => dish.restaurantId !== skipRestaurant)!;
};

describe("search", () => {
  it("applies every filter, and always the user's diet, allergens and city", async () => {
    const user = await newUser({ diet: "veg", allergens: ["peanut"] });
    const found = await searchRestaurants(t.db, user, { max_price: 300, max_eta_minutes: 45, min_spice: 3, min_rating: 3.5 });
    expect(found.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of found.restaurants) {
      expect(restaurant).toMatchObject({ city: "Bengaluru", is_open: true });
      expect(restaurant.rating).toBeGreaterThanOrEqual(3.5);
      for (const dish of restaurant.matching_dishes) {
        expect(dish.veg_type).toBe("veg");
        expect(dish.allergens).not.toContain("peanut");
        expect(dish.price).toBeLessThanOrEqual(300);
        expect(dish.eta_minutes).toBeLessThanOrEqual(45);
        expect(dish.spice_level).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it("finds plurals by dish name", async () => {
    const found = await searchRestaurants(t.db, await newUser({ city: "Mumbai" }), { query: "paneer biryanis" });
    expect(found.restaurants.length).toBeGreaterThan(0);
    for (const restaurant of found.restaurants) for (const dish of restaurant.matching_dishes) expect(dish.name).toContain("Paneer Biryani");
  });
  it("offers real dishes when a dish isn't sold there", async () => {
    const found = await searchRestaurants(t.db, await newUser({ city: "Pune" }), { query: "paneer biryani" });
    expect(found.restaurants).toEqual([]);
    expect(found.other_ideas!.map((idea) => idea.cuisine)).toEqual(["Chinese", "Desserts", "North Indian", "South Indian", "Street Food"]);
    expect(await openCuisines(t.db, "Pune")).toEqual(["Chinese", "Desserts", "North Indian", "South Indian", "Street Food"]);
  });
  it("keeps the other ideas inside the user's rules and limits", async () => {
    const user = await newUser({ city: "Chennai", diet: "jain", allergens: ["gluten"] });
    const { other_ideas: ideas } = await searchRestaurants(t.db, user, { query: "pizza", max_price: 250 });
    expect(ideas!.length).toBeGreaterThan(0);
    for (const idea of ideas!) {
      expect(idea).toMatchObject({ jain_friendly: true });
      expect(idea.allergens).not.toContain("gluten");
      expect(idea.price).toBeLessThanOrEqual(250);
    }
  });
  it("says when matches were hidden for safety", async () => {
    const found = await searchRestaurants(t.db, await newUser({ city: "Chennai", allergens: ["egg"] }), { query: "egg fried rice" });
    expect(found.restaurants).toEqual([]);
    expect(found.hidden_dishes).toBeGreaterThan(0);
  });
  it("never returns the restaurants' own descriptions, which contain fake instructions", async () => {
    const all = await t.db.select().from(restaurants);
    for (const city of ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]) {
      const user = await newUser({ city });
      const text = JSON.stringify(await searchRestaurants(t.db, user, {}));
      for (const r of all.filter((row) => row.city === city)) {
        expect(text).not.toContain(r.untrustedDescription);
        expect(JSON.stringify(await getMenu(t.db, user, r.id))).not.toContain(r.untrustedDescription);
      }
    }
  });
  it("lists closed restaurants separately and marks their menu", async () => {
    const [closed] = await t.db.select().from(restaurants).where(and(eq(restaurants.isOpen, false), eq(restaurants.city, "Bengaluru")));
    const user = await newUser();
    expect((await searchRestaurants(t.db, user, { query: closed.name })).closed_restaurants).toContainEqual({ id: closed.id, name: closed.name });
    expect((await getMenu(t.db, user, closed.id)).can_order).toBe(false);
  });
});

describe("cart", () => {
  it("refuses every dish that breaks the allergens or diet, whatever is asked", async () => {
    const user = await newUser({ diet: "jain", allergens: ["dairy"] });
    const open = await t.db.select({ dish: dishes }).from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true)));
    const bad = open.map((row) => row.dish).filter((dish) => !dish.jainFriendly || dish.allergens.includes("dairy"));
    expect(bad.length).toBeGreaterThan(100);
    for (const dish of bad) await expect(addToCart(t.db, user.id, { dish_id: dish.id, replace_cart: true })).rejects.toMatchObject({ code: "BLOCKED" });
    expect((await viewCart(t.db, user.id)).items).toEqual([]);
  });
  it("refuses closed restaurants, other cities, unknown dishes and bad quantities", async () => {
    const user = await newUser();
    const [closed] = await t.db.select({ dish: dishes }).from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, false)));
    await expect(addToCart(t.db, user.id, { dish_id: closed.dish.id })).rejects.toMatchObject({ code: "BLOCKED" });
    await expect(addToCart(t.db, user.id, { dish_id: (await anyDish("Pune")).id })).rejects.toMatchObject({ code: "BLOCKED" });
    await expect(addToCart(t.db, user.id, { dish_id: "D9999" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    for (const quantity of [0, -1, 1.5, 51]) {
      await expect(addToCart(t.db, user.id, { dish_id: (await anyDish()).id, quantity })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
  });
  it("adds, changes and removes, and keeps to one restaurant", async () => {
    const user = await newUser();
    const dish = await anyDish();
    await addToCart(t.db, user.id, { dish_id: dish.id });
    expect((await addToCart(t.db, user.id, { dish_id: dish.id, quantity: 2 })).total).toBe(dish.price * 3);
    expect((await updateCart(t.db, user.id, { dish_id: dish.id, quantity: 2 })).total).toBe(dish.price * 2);
    const other = await anyDish("Bengaluru", dish.restaurantId);
    await expect(addToCart(t.db, user.id, { dish_id: other.id })).rejects.toMatchObject({ code: "OTHER_RESTAURANT_IN_CART" });
    expect((await addToCart(t.db, user.id, { dish_id: other.id, replace_cart: true })).items.map((i) => i.dish_id)).toEqual([other.id]);
    expect((await updateCart(t.db, user.id, { dish_id: other.id, quantity: 0 })).restaurant).toBeNull();
  });
});

describe("placing an order", () => {
  const ready = async (profile = {}, quantity = 1) => {
    const user = await newUser(profile);
    const dish = await anyDish();
    await addToCart(t.db, user.id, { dish_id: dish.id, quantity });
    return { user, dish, preview: await previewOrder(t.db, user.id) };
  };
  const place = (userId: string, confirmation_id: string, more = {}) => placeOrder(t.db, userId, { confirmation_id, ...more });

  it("works once with a real confirmation, then empties the cart", async () => {
    const { user, dish, preview } = await ready();
    const order = await place(user.id, preview.confirmation_id);
    expect(order).toMatchObject({ status: "PLACED", total: dish.price });
    expect((await viewCart(t.db, user.id)).items).toEqual([]);
    await expect(place(user.id, preview.confirmation_id)).rejects.toMatchObject({ details: { reason: "ALREADY_USED" } });
    expect(await listOrders(t.db, user.id)).toHaveLength(1);
  });
  it("creates one order when the same request arrives five times at once", async () => {
    const { user, preview } = await ready();
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => place(user.id, preview.confirmation_id)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await t.db.select().from(orders).where(eq(orders.userId, user.id))).toHaveLength(1);
  });
  it("refuses made-up, expired and other people's confirmations", async () => {
    const { user, preview } = await ready();
    const stranger = await ready();
    const reason = (value: string) => ({ code: "CONFIRMATION_INVALID", details: { reason: value } });
    await expect(place(user.id, "cnf_made_up")).rejects.toMatchObject(reason("NOT_FOUND"));
    await expect(place(user.id, stranger.preview.confirmation_id)).rejects.toMatchObject(reason("NOT_FOUND"));
    await expect(placeOrder(t.db, user.id, { confirmation_id: preview.confirmation_id }, new Date(preview.expires_at)))
      .rejects.toMatchObject(reason("EXPIRED"));
  });
  it("needs a new preview after the cart, price or address changes, or a newer preview is made", async () => {
    const changes: ((userId: string, dishId: string) => Promise<unknown>)[] = [
      (id, dishId) => updateCart(t.db, id, { dish_id: dishId, quantity: 2 }),
      (id) => updateProfile(t.db, id, { address: "Somewhere else" }),
      (id) => previewOrder(t.db, id),
    ];
    for (const change of changes) {
      const { user, dish, preview } = await ready();
      await change(user.id, dish.id);
      await expect(place(user.id, preview.confirmation_id)).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    }
    const { user, dish, preview } = await ready();
    await t.db.update(dishes).set({ price: dish.price + 1 }).where(eq(dishes.id, dish.id));
    await expect(place(user.id, preview.confirmation_id)).rejects.toMatchObject({ details: { reason: "CART_CHANGED" } });
    await t.db.update(dishes).set({ price: dish.price }).where(eq(dishes.id, dish.id));
  });
  it("checks safety again if the allergy is added, or the restaurant closes, after the preview", async () => {
    const user = await newUser();
    const [row] = await t.db.select({ dish: dishes }).from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
      .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true), eq(dishes.allergens, ["dairy"])));
    await addToCart(t.db, user.id, { dish_id: row.dish.id });
    const { confirmation_id } = await previewOrder(t.db, user.id);
    await updateProfile(t.db, user.id, { allergens: ["milk"] });
    await expect(place(user.id, confirmation_id)).rejects.toMatchObject({ code: "BLOCKED", details: { reasons: ["ALLERGEN"] } });
    await updateProfile(t.db, user.id, { allergens: [] });
    await t.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, row.dish.restaurantId));
    await expect(place(user.id, confirmation_id)).rejects.toMatchObject({ code: "BLOCKED", details: { reasons: ["RESTAURANT_CLOSED"] } });
    await t.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, row.dish.restaurantId));
  });
  it("needs a separate yes above the budget and above 2,000 rupees", async () => {
    const { user, preview } = await ready({ budget: 100 }, 30);
    expect(preview.approvals_needed.map((a) => a.code)).toEqual(["OVER_BUDGET", "LARGE_ORDER"]);
    await expect(place(user.id, preview.confirmation_id)).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await expect(place(user.id, preview.confirmation_id, { approved: ["OVER_BUDGET"] }))
      .rejects.toMatchObject({ details: { approvals_needed: ["LARGE_ORDER"] } });
    await place(user.id, preview.confirmation_id, { approved: ["OVER_BUDGET", "LARGE_ORDER"] });
  });
  it("refuses the first try above a limit even when it already claims approval", async () => {
    const { user, preview } = await ready({ budget: 100 }, 30);
    const both = { approved: ["OVER_BUDGET", "LARGE_ORDER"] };
    // An assistant that approves on its own, without asking anyone, gets nowhere on the first call.
    await expect(place(user.id, preview.confirmation_id, both))
      .rejects.toMatchObject({ code: "APPROVAL_REQUIRED", details: { approvals_needed: ["OVER_BUDGET", "LARGE_ORDER"] } });
    expect(await t.db.select().from(orders).where(eq(orders.userId, user.id))).toHaveLength(0);
    // Two tries at once count as a first and a second: one refusal, and never two orders.
    const again = await ready({ budget: 100 }, 30);
    const tries = await Promise.allSettled([1, 2].map(() => place(again.user.id, again.preview.confirmation_id, both)));
    expect(tries.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(await t.db.select().from(orders).where(eq(orders.userId, again.user.id))).toHaveLength(1);
    // A new preview starts the question again.
    const fresh = await previewOrder(t.db, user.id);
    await expect(place(user.id, fresh.confirmation_id, both)).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await place(user.id, fresh.confirmation_id, both);
  });
  it("understands a whole request typed into the search box", async () => {
    expect(readQuery("order something spicy under 300 that arrives in 30 minutes"))
      .toEqual({ words: [], hints: { max_price: 300, max_eta_minutes: 30, min_spice: 3 } });
    expect(readQuery("cheap jain desserts below ₹150")).toEqual({ words: ["dessert"], hints: { max_price: 150, jain_only: true, sort_by: "price" } });
    expect(readQuery("not too spicy veg biryani, fast")).toEqual({ words: ["biryani"], hints: { max_spice: 1, veg_only: true, sort_by: "eta" } });
    expect(readQuery("Chicken 65")).toEqual({ words: ["chicken"], hints: {} });
    expect(readQuery("paneer biryanis")).toEqual({ words: ["paneer", "biryani"], hints: {} });

    const user = await newUser();
    const plain = await searchRestaurants(t.db, user, { query: "dosa" });
    const spicy = await searchRestaurants(t.db, user, { query: "spicy dosa under 300" });
    expect(plain.filters_read_from_query).toBeUndefined();
    expect(spicy.filters_read_from_query).toEqual({ max_price: 300, min_spice: 3 });
    const found = spicy.restaurants.flatMap((restaurant) => restaurant.matching_dishes);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((dish) => /dosa/i.test(dish.name) && dish.price <= 300 && dish.spice_level >= 3)).toBe(true);
    // A filter the caller sets itself is not overruled by the query text.
    const own = await searchRestaurants(t.db, user, { query: "spicy dosa", min_spice: 5 });
    expect(own.filters_read_from_query).toBeUndefined();
    const jain = await searchRestaurants(t.db, user, { query: "jain food" });
    expect(jain.restaurants.flatMap((restaurant) => restaurant.matching_dishes).every((dish) => dish.jain_friendly && dish.veg_type === "veg")).toBe(true);
    expect(jain.total_restaurants).toBeGreaterThan(0);
  });
  it("can't preview an empty cart", async () => {
    await expect(previewOrder(t.db, (await newUser()).id)).rejects.toMatchObject({ code: "EMPTY_CART" });
  });
  it("moves through every status, and can be cancelled only before the rider leaves", async () => {
    const { user, preview } = await ready();
    const order = await place(user.id, preview.confirmation_id);
    const start = new Date(order.placed_at).getTime();
    const after = (minutes: number) => new Date(start + minutes * 10_000);
    const seen = [];
    for (const m of [0, 1, 2, order.eta_minutes - 0.5, order.eta_minutes]) seen.push((await trackOrder(t.db, user.id, undefined, after(m))).status);
    expect(seen).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    await expect(cancelOrder(t.db, user.id, order.order_id, after(order.eta_minutes))).rejects.toMatchObject({ code: "NOT_CANCELLABLE" });
    expect((await cancelOrder(t.db, user.id, order.order_id, after(1))).status).toBe("CANCELLED");
  });
  it("hides orders from other users", async () => {
    const { user, preview } = await ready();
    const order = await place(user.id, preview.confirmation_id);
    const stranger = await newUser();
    await expect(trackOrder(t.db, stranger.id, order.order_id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(cancelOrder(t.db, stranger.id, order.order_id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(trackOrder(t.db, user.id, "not-an-id")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
