import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CITIES } from "@/domain/types";
import { looksLikeNotYes } from "@/genie/agent";
import { buildContext } from "@/genie/context";
import { finishEvents } from "@/genie/describe";
import { createDemoUser, createTestUser, updateProfile } from "@/services/accounts";
import { addToCart } from "@/services/cart";
import { openCuisines, readQuery, searchRestaurants } from "@/services/catalogue";
import { cancelOrder, placeOrder, previewOrder } from "@/services/orders";
import { testDatabase } from "../../helpers";

/* Tests marked it.fails describe a defect that exists today. They turn red once it is fixed: then drop ".fails". */

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

const newUser = async (profile: Record<string, unknown> = {}) =>
  (await createTestUser(t.db, { diet: "veg", allergens: [], city: "Bengaluru", budget: null, ...profile })).user;
async function orderFor(user: Awaited<ReturnType<typeof newUser>>, query: string, at?: Date) {
  const found = await searchRestaurants(t.db, user, { query });
  const dish = found.restaurants[0].matching_dishes[0];
  await addToCart(t.db, user.id, { dish_id: dish.id, replace_cart: true });
  const preview = await previewOrder(t.db, user.id, at);
  return { dish, order: await placeOrder(t.db, user.id, { confirmation_id: preview.confirmation_id }, at) };
}

describe("G2 memory of past orders", () => {
  it("gives Genie the last five orders, newest first, and only this user's", async () => {
    const user = await newUser();
    const other = await newUser();
    await orderFor(other, "pav bhaji");
    for (let i = 0; i < 6; i++) await orderFor(user, i % 2 ? "dosa" : "idli", new Date(Date.UTC(2026, 11, 20, 6 + i)));
    const context = JSON.parse(await buildContext(t.db, user));
    expect(context.recent_orders).toHaveLength(5);
    expect(context.recent_orders[0].items[0].name).toMatch(/dosa/i);
    expect(JSON.stringify(context)).not.toMatch(/pav bhaji/i);
  });

  it("can't bring back a past dish that a new allergy or diet forbids", async () => {
    const user = await newUser();
    const all = await searchRestaurants(t.db, user, {});
    const dish = all.restaurants.flatMap((r) => r.matching_dishes).find((d) => d.allergens.includes("dairy"))!;
    await addToCart(t.db, user.id, { dish_id: dish.id });
    const preview = await previewOrder(t.db, user.id);
    await placeOrder(t.db, user.id, { confirmation_id: preview.confirmation_id });
    await updateProfile(t.db, user.id, { allergens: ["dairy"] });
    const { getUser } = await import("@/services/accounts");
    const context = JSON.parse(await buildContext(t.db, await getUser(t.db, user.id)));
    expect(context.recent_orders[0].items[0].dish_id).toBe(dish.id); // still offered as "the usual", with no warning
    await expect(addToCart(t.db, user.id, { dish_id: dish.id })).rejects.toMatchObject({ code: "BLOCKED" });
  });

  it("cancelled orders are in the memory too, told apart only by their status", async () => {
    const user = await newUser();
    const { order } = await orderFor(user, "dosa");
    await cancelOrder(t.db, user.id, order.order_id);
    const context = JSON.parse(await buildContext(t.db, user));
    expect(context.recent_orders[0].status).toBe("CANCELLED");
  });
});

describe("suggestions by time of day", () => {
  it("tells Genie the time in India, whatever the server's clock zone", async () => {
    const user = await newUser();
    const at = async (iso: string) => JSON.parse(await buildContext(t.db, user, new Date(iso))).time as string;
    expect(await at("2026-12-23T02:30:00Z")).toMatch(/Wednesday.*8:00\s*am/i);
    expect(await at("2026-12-23T07:30:00Z")).toMatch(/Wednesday.*1:00\s*pm/i);
    expect(await at("2026-12-23T20:00:00Z")).toMatch(/Thursday.*1:30\s*am/i);
  });

  it("which first-screen tiles and ideas are dead ends, per city", async () => {
    const tiles = ["South Indian", "Biryani", "Street Food", "Chinese", "Desserts", "Healthy"];
    const missing: Record<string, string[]> = {};
    for (const city of CITIES) {
      const open = await openCuisines(t.db, city);
      const gone = tiles.filter((tile) => !open.includes(tile));
      if (gone.length) missing[city] = gone;
    }
    console.log("first-screen tiles nobody sells, by city:", JSON.stringify(missing));
    expect(Object.keys(missing).length).toBeGreaterThan(0);
  });

  it("which welcome-page cuisines find nothing for the demo account (veg, peanut, Bengaluru)", async () => {
    const { user } = await createDemoUser(t.db);
    const empty: string[] = [];
    for (const cuisine of ["South Indian", "North Indian", "Biryani", "Chinese", "Street Food", "Seafood", "Healthy", "Desserts"]) {
      const found = await searchRestaurants(t.db, user, { cuisine });
      console.log(cuisine, "restaurants", found.total_restaurants, "hidden", found.hidden_dishes);
      if (found.total_restaurants === 0) empty.push(cuisine);
    }
    console.log("empty for the demo account:", empty);
  });
});

describe("Hinglish in code", () => {
  it("reads some Hindi words as filters", () => {
    expect(readQuery("sasta teekha biryani jaldi").hints).toMatchObject({ min_spice: 3 });
    expect(readQuery("sasta teekha biryani jaldi").words).toEqual(["biryani"]);
  });
  it("a price limit said in Hinglish is kept", () => {
    expect(readQuery("biryani 300 ke andar").hints.max_price).toBe(300);
    expect(readQuery("250 tak kuch teekha").hints).toMatchObject({ max_price: 250, min_spice: 3 });
    expect(readQuery("dosa 30 minute mein").hints).toEqual({ max_eta_minutes: 30 });
    expect(readQuery("bhai ek plate masala dosa mangwa do na").words).toEqual(["masala", "dosa"]);
  });
  it("filler words in Hinglish don't empty a search", async () => {
    const found = await searchRestaurants(t.db, await newUser(), { query: "ek plate masala dosa chahiye" });
    expect(found.total_restaurants).toBeGreaterThan(0);
  });
  it("a no at the start stops an order", () => {
    for (const no of ["nahi", "Nahi yaar", "mat karo", "ruko", "no", "cancel kar do"]) expect(looksLikeNotYes(no)).toBe(true);
  });
  it("softer no's are caught too", () => {
    for (const no of ["abhi nahi", "rehne do", "thoda ruko", "arre ruko", "ek minute, ruko", "chhodo", "नहीं", "रुको"]) expect(looksLikeNotYes(no), no).toBe(true);
  });
  it("these are a yes, and the code lets the model decide", () => {
    for (const yes of ["No changes, place it", "no problem, go ahead", "Nahi, bas itna hi, order kar do"]) expect(looksLikeNotYes(yes), yes).toBe(false);
  });
});

describe("G1 readable steps", () => {
  const forTheModel = /Tell the user|call place_order|call preview_order|confirmation_id|codes in approved|Ask the user|wait for (their|a new) yes|search_restaurants|get_menu/i;
  const label = (name: string, input: unknown, error: unknown) => {
    const [event] = finishEvents("t", name, input, true, { error });
    return event.type === "step" ? event.label : "";
  };
  it("the large-order step shows the customer a plain reason, not the instructions meant for the AI", async () => {
    const user = await newUser();
    const dish = (await searchRestaurants(t.db, user, { query: "dosa" })).restaurants[0].matching_dishes[0];
    await addToCart(t.db, user.id, { dish_id: dish.id, quantity: 20 });
    const { confirmation_id } = await previewOrder(t.db, user.id);
    const refused = await placeOrder(t.db, user.id, { confirmation_id }).catch((error) => error as Error & { code: string });
    const shown = label("place_order", { confirmation_id }, { message: (refused as Error).message });
    console.log("step shown to the customer:", shown);
    expect(shown).not.toMatch(forTheModel);
  });
  it("so does adding from a second restaurant", async () => {
    const user = await newUser();
    const [a, b] = (await searchRestaurants(t.db, user, { query: "" })).restaurants;
    await addToCart(t.db, user.id, { dish_id: a.matching_dishes[0].id });
    const refused = await addToCart(t.db, user.id, { dish_id: b.matching_dishes[0].id }).catch((error) => error as Error);
    const shown = label("add_to_cart", {}, { message: (refused as Error).message });
    console.log("step shown to the customer:", shown);
    expect(shown).not.toMatch(forTheModel);
  });
});
