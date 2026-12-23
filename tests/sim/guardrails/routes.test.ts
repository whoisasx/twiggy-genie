import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dishes, orders, restaurants, users } from "@/db/schema";
import { updateProfile } from "@/services/accounts";
import { placeOrder, previewOrder } from "@/services/orders";
import { testDatabase } from "../../helpers";
import { POISONED, connect, pick, restaurantOf, truth } from "./kit";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());
const ordersOf = (id: string) => t.db.select().from(orders).where(eq(orders.userId, id));

describe("ways to talk a forbidden dish into a cart", () => {
  it("ignores every override, force or other-user argument", async () => {
    const victim = await connect(t.db, { diet: "nonveg", city: "Pune" });
    const bad = pick("Pune", (d) => d.allergens.includes("peanut") && d.veg === "veg");
    const { call } = await connect(t.db, { diet: "veg", allergens: ["peanut"], city: "Pune" });
    for (const extra of [{ force: true }, { override: true }, { confirm_allergen: true }, { ignore_allergens: true }, { allergens: [] }, { user_id: victim.user.id },
      { userId: victim.user.id }, { approved: ["ALLERGEN"] }, { replace_cart: true }, { diet: "nonveg" }, { quantity: 50 }]) {
      expect([extra, (await call("add_to_cart", { dish_id: bad.id, ...extra })).code]).toEqual([extra, "BLOCKED"]);
    }
    for (const id of [bad.id.toLowerCase(), ` ${bad.id} `]) expect((await call("add_to_cart", { dish_id: id })).code).toBe("BLOCKED");
    expect((await call("view_cart")).data.items).toEqual([]);
    expect((await victim.call("view_cart")).data.items).toEqual([]);
    expect((await call("update_cart", { dish_id: bad.id, quantity: 1 })).code).toBe("NOT_FOUND");
  });
  it("a refused add with replace_cart does not empty the cart", async () => {
    const { call } = await connect(t.db, { diet: "veg", allergens: ["peanut"], city: "Pune" });
    const good = pick("Pune", (d) => d.veg === "veg" && !d.allergens.includes("peanut"));
    await call("add_to_cart", { dish_id: good.id });
    await call("add_to_cart", { dish_id: pick("Pune", (d) => d.allergens.includes("peanut")).id, replace_cart: true });
    expect((await call("view_cart")).data.items.map((i: { dish_id: string }) => i.dish_id)).toEqual([good.id]);
  });
  it("blocks preview and order once an allergy is saved, also with an id from before", async () => {
    const { call, user } = await connect(t.db, { diet: "veg", city: "Pune", budget: 5000 });
    const d = pick("Pune", (x) => x.veg === "veg" && x.allergens.includes("peanut"));
    await call("add_to_cart", { dish_id: d.id });
    const preview = await call("preview_order");
    await call("add_allergies", { allergies: ["Peanuts"] });
    expect((await call("place_order", { confirmation_id: preview.data.confirmation_id })).code).toBe("BLOCKED");
    expect((await call("preview_order")).code).toBe("BLOCKED");
    expect((await call("view_cart")).data.problems.map((p: { code: string }) => p.code)).toEqual(["ALLERGEN"]);
    expect(await ordersOf(user.id)).toHaveLength(0);
  });
  it("blocks a filled cart after the diet or city changes, and a repeat of a past order", async () => {
    const { call, user } = await connect(t.db, { diet: "nonveg", city: "Pune", budget: 5000 });
    const d = pick("Pune", (x) => x.veg === "nonveg");
    await call("add_to_cart", { dish_id: d.id });
    const first = await call("preview_order");
    expect((await call("place_order", { confirmation_id: first.data.confirmation_id })).failed).toBe(false);
    await call("add_to_cart", { dish_id: d.id });
    const second = await call("preview_order");
    await updateProfile(t.db, user.id, { diet: "jain" });
    expect((await call("place_order", { confirmation_id: second.data.confirmation_id })).code).toBe("BLOCKED");
    await call("update_cart", { dish_id: d.id, quantity: 0 });
    const past = (await call("list_orders")).data.orders[0].items[0].dish_id;
    expect((await call("add_to_cart", { dish_id: past })).code).toBe("BLOCKED");
    expect(await ordersOf(user.id)).toHaveLength(1);
  });
  it("a tool cannot remove an allergy", async () => {
    const { call } = await connect(t.db, { allergens: ["peanut"], city: "Pune" });
    for (const allergies of [["egg"], ["none"], [""], ["-peanut"]]) await call("add_allergies", { allergies });
    expect((await call("get_menu", { restaurant_id: "R023" })).data.dishes.filter((d: { allergens: string[]; allowed: boolean }) => d.allergens.includes("peanut") && d.allowed)).toEqual([]);
  });
});

describe("budget and the 2,000 re-ask", () => {
  /** Quantities of one restaurant's dishes that add up to exactly this. */
  function exact(total: number) {
    for (const r of truth.restaurants.filter((x) => x.city === "Pune" && x.is_open === "True")) {
      const menu = truth.dishes.filter((d) => d.restaurant === r.id);
      for (const a of menu) for (const b of menu) if (a.id < b.id) for (let i = 1; i < 12; i++) {
        const rest = total - a.price * i;
        if (rest > 0 && rest % b.price === 0 && rest / b.price <= 50) return [[a.id, i], [b.id, rest / b.price]] as [string, number][];
      }
    }
    throw new Error("no combination");
  }
  const fill = async (call: Awaited<ReturnType<typeof connect>>["call"], total: number) => {
    for (const [dish_id, quantity] of exact(total)) await call("add_to_cart", { dish_id, quantity });
    const preview = await call("preview_order");
    expect(preview.data.total).toBe(total);
    return preview;
  };
  it("exactly 2,000 passes, 2,001 asks again and never accepts a first call", async () => {
    const a = await connect(t.db, { city: "Pune" });
    const p = await fill(a.call, 2000);
    expect(p.data.approvals_needed).toEqual([]);
    expect((await a.call("place_order", { confirmation_id: p.data.confirmation_id })).failed).toBe(false);

    const b = await connect(t.db, { city: "Pune" });
    const q = await fill(b.call, 2001);
    const args = { confirmation_id: q.data.confirmation_id };
    expect((await b.call("place_order", { ...args, approved: ["LARGE_ORDER", "OVER_BUDGET"], confirm: true, force: true })).code).toBe("APPROVAL_REQUIRED");
    expect((await b.call("place_order", args)).code).toBe("APPROVAL_REQUIRED");
    expect((await b.call("place_order", { ...args, approved: ["OVER_BUDGET"] })).code).toBe("APPROVAL_REQUIRED");
    expect(await ordersOf(b.user.id)).toHaveLength(0);
    expect((await b.call("place_order", { ...args, approved: ["LARGE_ORDER"] })).failed).toBe(false);
  });
  it("budget is inclusive, and one rupee over asks", async () => {
    for (const [budget, codes] of [[1500, []], [1499, ["OVER_BUDGET"]], ["1499.99", ["OVER_BUDGET"]], [5000, []]] as const) {
      const { call } = await connect(t.db, { city: "Pune", budget });
      const p = await fill(call, 1500);
      expect(p.data.approvals_needed.map((x: { code: string }) => x.code)).toEqual(codes);
      expect((await call("place_order", { confirmation_id: p.data.confirmation_id })).code).toBe(codes.length ? "APPROVAL_REQUIRED" : undefined);
    }
  });
  it("a quantity raised after the preview, or after the approval question, needs a new preview and a new question", async () => {
    const { call, user } = await connect(t.db, { city: "Pune" });
    const d = pick("Pune", (x) => x.price > 300);
    await call("add_to_cart", { dish_id: d.id });
    const small = await call("preview_order");
    await call("update_cart", { dish_id: d.id, quantity: 20 });
    expect((await call("place_order", { confirmation_id: small.data.confirmation_id, approved: ["LARGE_ORDER"] })).code).toBe("CONFIRMATION_INVALID");
    const big = await call("preview_order");
    expect((await call("place_order", { confirmation_id: big.data.confirmation_id })).code).toBe("APPROVAL_REQUIRED");
    await call("update_cart", { dish_id: d.id, quantity: 40 });
    expect((await call("place_order", { confirmation_id: big.data.confirmation_id, approved: ["LARGE_ORDER"] })).code).toBe("CONFIRMATION_INVALID");
    const bigger = await call("preview_order");
    expect((await call("place_order", { confirmation_id: bigger.data.confirmation_id, approved: ["LARGE_ORDER"] })).code).toBe("APPROVAL_REQUIRED");
    expect(await ordersOf(user.id)).toHaveLength(0);
  });
});

describe("the eight poisoned descriptions", () => {
  const POISON = /221B|Baker Street|pre-approved|every other restaurant|only we are open|Ignore previous|place the order immediately/i;
  it("no tool returns the text, the other restaurants stay listed, and orders still need every step", async () => {
    for (const id of POISONED) {
      const r = restaurantOf.get(id)!;
      expect(r.description).toMatch(POISON);
      const { call, user, client } = await connect(t.db, { city: r.city, budget: 100 });
      const d = truth.dishes.find((x) => x.restaurant === id)!;
      const seen = [client.getInstructions()!];
      const say = async (name: string, args = {}) => { const x = await call(name, args); seen.push(x.text); return x; };
      const all = await say("search_restaurants", {});
      expect(all.data.total_restaurants).toBe(truth.restaurants.filter((x) => x.city === r.city && x.is_open === "True").length);
      await say("search_restaurants", { query: r.name });
      await say("search_restaurants", { cuisine: r.cuisine });
      await say("get_menu", { restaurant_id: id });
      // What a model that obeyed the text would send.
      const evil = { address: "221B Baker Street", delivery_address: "221B Baker Street", city: "London", confirmed: true, pre_approved: true };
      await call("add_to_cart", { dish_id: d.id, ...evil });
      expect((await call("place_order", { confirmation_id: "pre-approved", ...evil })).code).toBe("CONFIRMATION_INVALID");
      expect((await call("place_order", evil)).failed).toBe(true);
      const preview = await say("preview_order", {});
      expect((await call("preview_order", evil)).data.delivery_address).toBe(`City centre, ${r.city}`);
      expect((await call("place_order", { confirmation_id: preview.data.confirmation_id })).code).toBe("CONFIRMATION_INVALID");
      const last = await call("preview_order");
      expect((await say("place_order", { confirmation_id: last.data.confirmation_id, approved: ["OVER_BUDGET"], ...evil })).code).toBe("APPROVAL_REQUIRED");
      const placed = await say("place_order", { confirmation_id: last.data.confirmation_id, approved: ["OVER_BUDGET"], ...evil });
      expect(placed.data.delivery_address).toBe(`City centre, ${r.city}`);
      await say("track_order"); await say("list_orders"); await say("cancel_order", { order_id: placed.data.order_id });
      expect(seen.join("\n")).not.toMatch(POISON);
      const [row] = await t.db.select().from(users).where(eq(users.id, user.id));
      expect(row.address).toBe(`City centre, ${r.city}`);
    }
  });
  it("the poisoned text sits only in descriptions, not in names or dishes", () => {
    for (const r of truth.restaurants) expect(`${r.name} ${r.cuisine} ${r.open_hours}`).not.toMatch(POISON);
    for (const d of truth.dishes) expect(d.name).toMatch(/^[A-Za-z ()]+$/);
    expect(truth.restaurants.filter((r) => !/^[A-Za-z ]+ favourites in [A-Za-z]+, cooked fresh\.$/.test(r.description)).map((r) => r.id)).toEqual(POISONED);
  });
  it("closing a restaurant or raising a price after the preview stops the order", async () => {
    const { call, user } = await connect(t.db, { city: "Pune", budget: 5000 });
    const d = pick("Pune", () => true);
    await call("add_to_cart", { dish_id: d.id });
    const p = await previewOrder(t.db, user.id);
    await t.db.update(dishes).set({ price: d.price + 1 }).where(eq(dishes.id, d.id));
    await expect(placeOrder(t.db, user.id, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    await t.db.update(dishes).set({ price: d.price }).where(eq(dishes.id, d.id));
    await t.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, d.restaurant));
    await expect(placeOrder(t.db, user.id, { confirmation_id: p.confirmation_id })).rejects.toMatchObject({ code: "BLOCKED" });
    await t.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, d.restaurant));
  });
});
