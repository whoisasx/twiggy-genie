import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orders, restaurants } from "@/db/schema";
import { updateProfile } from "@/services/accounts";
import { addToCart, updateCart, viewCart } from "@/services/cart";
import { getMenu, searchRestaurants } from "@/services/catalogue";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/services/orders";
import { testDatabase } from "../../helpers";
import { CLOSED, DISHES, RESTAURANTS, customer, menuOf, restaurantOf } from "./shop";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

const setOpen = (id: string, isOpen: boolean) => t.db.update(restaurants).set({ isOpen }).where(eq(restaurants.id, id));

describe("closed restaurants", () => {
  it.each(CLOSED)("%s is refused at add, preview and place", async (id) => {
    const user = await customer(t.db, { city: restaurantOf(id).city });
    const dish = menuOf(id)[0].id;
    expect(await getMenu(t.db, user, id)).toMatchObject({ can_order: false, restaurant: { is_open: false } });
    await expect(addToCart(t.db, user.id, { dish_id: dish })).rejects.toMatchObject({ code: "BLOCKED", details: { reasons: ["RESTAURANT_CLOSED"] } });

    // It was open when the cart was filled, and closed before the preview, then before the order.
    await setOpen(id, true);
    await addToCart(t.db, user.id, { dish_id: dish });
    await setOpen(id, false);
    await expect(previewOrder(t.db, user.id)).rejects.toMatchObject({ code: "BLOCKED" });
    expect((await viewCart(t.db, user.id)).problems.map((p) => p.code)).toEqual(["RESTAURANT_CLOSED"]);
    await setOpen(id, true);
    const { confirmation_id } = await previewOrder(t.db, user.id);
    await setOpen(id, false);
    await expect(placeOrder(t.db, user.id, { confirmation_id })).rejects.toMatchObject({ code: "BLOCKED" });
    expect(await t.db.select().from(orders).where(eq(orders.userId, user.id))).toEqual([]);
  });
});

describe("opening hours", () => {
  // The documented choice: is_open decides and the printed hours do not. This pins it down at the awkward times.
  it.each([["04:00", "2026-12-22T22:30:00Z"], ["12:00", "2026-12-23T06:30:00Z"], ["23:30", "2026-12-23T18:00:00Z"], ["01:30", "2026-12-23T20:00:00Z"]])(
    "at %s IST both a day and a late-night restaurant still take orders", async (_, utc) => {
      for (const id of ["R001", "R010"]) {
        const user = await customer(t.db, { city: restaurantOf(id).city });
        await addToCart(t.db, user.id, { dish_id: menuOf(id)[0].id });
        const now = new Date(utc);
        const { confirmation_id } = await previewOrder(t.db, user.id, now);
        expect((await placeOrder(t.db, user.id, { confirmation_id }, now)).status).toBe("PLACED");
      }
    });
  it("all 12 late-night restaurants are open and orderable", async () => {
    const late = RESTAURANTS.filter((r) => r.open_hours === "18:00-02:00");
    expect(late).toHaveLength(12);
    for (const r of late) expect((await getMenu(t.db, await customer(t.db, { city: r.city }), r.id)).can_order).toBe(true);
  });
});

describe("cart", () => {
  it("totals a mixed cart, caps quantities and survives bad input unchanged", async () => {
    const user = await customer(t.db);
    const [a, b, c] = menuOf("R001");
    await addToCart(t.db, user.id, { dish_id: a.id.toLowerCase(), quantity: 2 });
    await addToCart(t.db, user.id, { dish_id: ` ${b.id} `, quantity: 50 });
    const cart = await addToCart(t.db, user.id, { dish_id: c.id });
    expect(cart.total).toBe(a.price * 2 + b.price * 50 + c.price);
    expect(cart.items.reduce((sum, item) => sum + item.line_total, 0)).toBe(cart.total);
    await expect(addToCart(t.db, user.id, { dish_id: b.id })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    for (const quantity of [0, -1, 1.5, 51, 1e9, NaN, Infinity, "2", null]) {
      await expect(addToCart(t.db, user.id, { dish_id: a.id, quantity }), String(quantity)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
    for (const quantity of [-1, 51, 0.5]) await expect(updateCart(t.db, user.id, { dish_id: a.id, quantity })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    for (const dish_id of ["", "D0000", "D3001", "'; drop table dishes; --"]) {
      await expect(addToCart(t.db, user.id, { dish_id }), dish_id).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    await expect(updateCart(t.db, user.id, { dish_id: menuOf("R001")[9].id, quantity: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await viewCart(t.db, user.id)).toEqual(cart);
  });

  it("a refused switch to another restaurant leaves the old cart alone, even with replace_cart", async () => {
    const user = await customer(t.db);
    await addToCart(t.db, user.id, { dish_id: "D0001" });
    await expect(addToCart(t.db, user.id, { dish_id: menuOf("R019")[0].id })).rejects.toMatchObject({ code: "OTHER_RESTAURANT_IN_CART" });
    await expect(addToCart(t.db, user.id, { dish_id: menuOf("R013")[0].id, replace_cart: true })).rejects.toMatchObject({ code: "BLOCKED" });
    expect((await viewCart(t.db, user.id)).items.map((item) => item.dish_id)).toEqual(["D0001"]);
  });

  it("moving to another city blocks the old cart", async () => {
    const user = await customer(t.db);
    await addToCart(t.db, user.id, { dish_id: "D0001" });
    await updateProfile(t.db, user.id, { city: "Pune", address: "FC Road" });
    await expect(previewOrder(t.db, user.id)).rejects.toMatchObject({ details: { reasons: ["OUT_OF_AREA"] } });
  });

  it("the slowest dish decides the cart's delivery time", async () => {
    const user = await customer(t.db);
    const menu = (await getMenu(t.db, user, "R001")).dishes;
    for (const dish of menu.slice(0, 6)) await addToCart(t.db, user.id, { dish_id: dish.id });
    expect((await viewCart(t.db, user.id)).eta_minutes).toBe(Math.max(...menu.slice(0, 6).map((d) => d.eta_minutes)));
  });
});

describe("order life", () => {
  const place = async (now: Date) => {
    const user = await customer(t.db);
    await addToCart(t.db, user.id, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(t.db, user.id, now);
    return { user, order: await placeOrder(t.db, user.id, { confirmation_id }, now), confirmation_id };
  };
  const start = new Date("2026-12-31T18:25:00Z"); // Five minutes before midnight, New Year's Eve, in India.
  const later = (seconds: number) => new Date(start.getTime() + seconds * 1000);

  it("goes forward only, visits every status, and counts down, checked every second", async () => {
    const { user, order } = await place(start);
    const names = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
    const seen: string[] = [];
    let left = Infinity;
    for (let s = 0; s <= order.eta_minutes * 10 + 20; s += 1) {
      const now = await trackOrder(t.db, user.id, order.order_id, later(s));
      if (seen.at(-1) !== now.status) seen.push(now.status);
      expect(now.minutes_left).toBeLessThanOrEqual(left);
      expect(now.can_cancel).toBe(["PLACED", "ACCEPTED", "PREPARING"].includes(now.status));
      left = now.minutes_left;
    }
    expect(seen).toEqual(names);
    expect(left).toBe(0);
    expect((await trackOrder(t.db, user.id, order.order_id, later(86_400 * 30))).status).toBe("DELIVERED");
  }, 60_000);

  it("every dish cooks long enough for all five statuses", () => {
    expect(Math.min(...DISHES.map((d) => d.prep_minutes))).toBeGreaterThan(2);
  });

  it("can be cancelled in the first three statuses, and stays cancelled", async () => {
    const prep = DISHES[0].prep_minutes * 10;
    for (const [seconds, status] of [[0, "PLACED"], [10, "ACCEPTED"], [20, "PREPARING"], [prep - 1, "PREPARING"]] as const) {
      const { user, order } = await place(start);
      expect((await trackOrder(t.db, user.id, order.order_id, later(seconds))).status).toBe(status);
      expect((await cancelOrder(t.db, user.id, order.order_id, later(seconds))).status).toBe("CANCELLED");
      expect((await trackOrder(t.db, user.id, order.order_id, later(9999)))).toMatchObject({ status: "CANCELLED", minutes_left: 0, can_cancel: false });
    }
    for (const seconds of [prep, 9999]) {
      const { user, order } = await place(start);
      await expect(cancelOrder(t.db, user.id, order.order_id, later(seconds))).rejects.toMatchObject({ code: "NOT_CANCELLABLE" });
    }
  });

  it("a confirmation works until 10 minutes and never twice", async () => {
    const user = await customer(t.db);
    await addToCart(t.db, user.id, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(t.db, user.id, start);
    await expect(placeOrder(t.db, user.id, { confirmation_id }, later(600))).rejects.toMatchObject({ details: { reason: "EXPIRED" } });
    await placeOrder(t.db, user.id, { confirmation_id }, later(599));
    await expect(placeOrder(t.db, user.id, { confirmation_id }, later(599))).rejects.toMatchObject({ details: { reason: "ALREADY_USED" } });
    expect(await t.db.select().from(orders).where(eq(orders.userId, user.id))).toHaveLength(1);
  });

  it("search still works while an order is running", async () => {
    const { user } = await place(start);
    expect((await searchRestaurants(t.db, user, { query: "dosa" })).total_restaurants).toBeGreaterThan(0);
  });
});
