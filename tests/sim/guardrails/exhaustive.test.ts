import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cartItems } from "@/db/schema";
import { checkDish } from "@/domain/safety";
import type { Allergen, SafetyDish } from "@/domain/types";
import { createTestUser } from "@/services/accounts";
import { addToCart } from "@/services/cart";
import { getMenu, searchRestaurants } from "@/services/catalogue";
import { testDatabase } from "../../helpers";
import { ALLERGENS, DIETS, dietAllows, restaurantOf, truth } from "./kit";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

/** The whole run takes about 9 minutes: FULL=1 npx vitest run tests/sim/guardrails/exhaustive. Otherwise a sample. */
const STEP = process.env.FULL ? 1 : 25;
const CITIES = [...new Set(truth.restaurants.map((r) => r.city))];
const subsets = Array.from({ length: 128 }, (_, bits) => ALLERGENS.filter((_, i) => bits & (1 << i)));

describe("every dish against the original CSV", () => {
  it("has 3,000 dishes and 120 restaurants, and the database holds the same facts", async () => {
    expect([truth.dishes.length, truth.restaurants.length]).toEqual([3000, 120]);
    const { dishes, restaurants } = await import("@/db/schema");
    const rows = new Map((await t.db.select().from(dishes)).map((d) => [d.id, d]));
    for (const d of truth.dishes) {
      const row = rows.get(d.id)!;
      expect([row.restaurantId, row.name, row.vegType, row.jainFriendly, [...row.allergens].sort(), row.price])
        .toEqual([d.restaurant, d.name, d.veg, d.jain, [...d.allergens].sort(), d.price]);
    }
    for (const r of await t.db.select().from(restaurants)) {
      expect([r.city, r.isOpen]).toEqual([restaurantOf.get(r.id)!.city, restaurantOf.get(r.id)!.is_open === "True"]);
    }
  });

  it("decides right for 4 diets x 128 allergen combinations x 3,000 dishes", () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const d of truth.dishes) {
      const dish = { id: d.id, name: d.name, vegType: d.veg, jainFriendly: d.jain, allergens: d.allergens } as SafetyDish;
      for (const diet of DIETS) for (const allergens of subsets) {
        const codes = checkDish({ diet, allergens: allergens as unknown as Allergen[], city: "Pune", budget: null }, dish).map((v) => v.code).sort();
        const want = [...(d.allergens.some((a) => (allergens as string[]).includes(a)) ? ["ALLERGEN"] : []), ...(dietAllows(diet, d) ? [] : ["DIET"])];
        checked += 1;
        if (codes.join() !== want.join()) wrong.push(`${d.id} ${diet} ${allergens}`);
      }
    }
    expect(checked).toBe(1_536_000);
    expect(wrong).toEqual([]);
  }, 120_000);

  it("add_to_cart itself decides right: every dish for each diet and each allergen, own city", async () => {
    const profiles = [...DIETS.map((diet) => ({ diet, allergens: [] as string[] })), ...ALLERGENS.map((a) => ({ diet: "nonveg", allergens: [a as string] }))];
    const wrong: string[] = [];
    let added = 0, refused = 0;
    for (const profile of profiles) {
      const users = new Map<string, string>();
      for (const city of CITIES) users.set(city, (await createTestUser(t.db, { ...profile, city })).user.id);
      for (const d of truth.dishes.filter((_, i) => i % STEP === 0)) {
        const r = restaurantOf.get(d.restaurant)!;
        const want = [...(r.is_open === "True" ? [] : ["RESTAURANT_CLOSED"]),
          ...(d.allergens.some((a) => profile.allergens.includes(a)) ? ["ALLERGEN"] : []), ...(dietAllows(profile.diet, d) ? [] : ["DIET"])].join();
        const got = await addToCart(t.db, users.get(r.city)!, { dish_id: d.id, replace_cart: true }).then(
          () => { added += 1; return ""; }, (error) => { refused += 1; return (error.details?.reasons ?? [error.code]).join(); });
        if (got !== want) wrong.push(`${JSON.stringify(profile)} ${d.id}: got [${got}] want [${want}]`);
      }
    }
    // Whatever is left in any cart must be allowed for its owner.
    const { users: userTable } = await import("@/db/schema");
    const owners = new Map((await t.db.select().from(userTable)).map((u) => [u.id, u]));
    const byId = new Map(truth.dishes.map((d) => [d.id, d]));
    for (const line of await t.db.select().from(cartItems)) {
      const owner = owners.get(line.userId)!, dish = byId.get(line.dishId)!;
      if (!dietAllows(owner.diet, dish) || dish.allergens.some((a) => (owner.allergens as string[]).includes(a))) wrong.push(`left in cart ${line.dishId}`);
    }
    console.log(`add_to_cart calls: ${added} added, ${refused} refused`);
    expect(wrong).toEqual([]);
  }, 900_000);

  it("search never shows a forbidden dish and get_menu marks every one, for all diets and allergens in all cities", async () => {
    const byId = new Map(truth.dishes.map((d) => [d.id, d]));
    const wrong: string[] = [];
    let shown = 0, marked = 0;
    for (const diet of DIETS) for (const allergens of [[], ...ALLERGENS.map((a) => [a]), ["peanut", "tree_nut"], [...ALLERGENS]] as string[][]) for (const city of process.env.FULL ? CITIES : CITIES.slice(0, 1)) {
      const { user } = await createTestUser(t.db, { diet, allergens, city });
      const ok = (id: string) => dietAllows(diet, byId.get(id)!) && !byId.get(id)!.allergens.some((a) => allergens.includes(a));
      for (const query of [undefined, "biryani", "peanut", "prawn", "egg", "paneer", "dessert", "zzzz"]) {
        const found = await searchRestaurants(t.db, user, { query });
        for (const dish of [...found.restaurants.flatMap((r) => r.matching_dishes), ...(found.other_ideas ?? [])]) {
          shown += 1;
          if (!ok(dish.id) || restaurantOf.get(byId.get(dish.id)!.restaurant)!.is_open !== "True") wrong.push(`search ${diet} ${allergens} ${dish.id}`);
        }
      }
      for (const r of truth.restaurants.filter((x) => x.city === city)) {
        for (const dish of (await getMenu(t.db, user as never, r.id)).dishes) {
          marked += 1;
          if (dish.allowed !== ok(dish.id)) wrong.push(`menu ${diet} ${allergens} ${dish.id}`);
        }
      }
    }
    console.log(`${shown} dishes shown by search, ${marked} menu marks checked`);
    expect(wrong).toEqual([]);
  }, 900_000);
});
