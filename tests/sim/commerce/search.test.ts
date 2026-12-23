import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { updateProfile } from "@/services/accounts";
import { getMenu, searchRestaurants } from "@/services/catalogue";
import { testDatabase } from "../../helpers";
import { CITY_NAMES, CLOSED, DISHES, RESTAURANTS, customer, flatKm, menuOf, restaurantOf } from "./shop";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

type Filters = { cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number; max_eta_minutes?: number };
const travel = (id: string) => Math.max(1, Math.ceil((flatKm(restaurantOf(id)) * 1.3 * 60) / 25));

/** What search should find, straight from the dataset, for a user who may eat everything. */
function expected(city: string, f: Filters) {
  const found = new Map<string, number>();
  for (const dish of DISHES) {
    const r = restaurantOf(dish.restaurant_id);
    if (r.city !== city || !r.is_open) continue;
    if (f.cuisine && r.cuisine !== f.cuisine) continue;
    if (f.veg_only && dish.veg_type !== "veg") continue;
    if (f.max_price !== undefined && dish.price > f.max_price) continue;
    if (f.min_rating !== undefined && r.rating < f.min_rating) continue;
    if (f.max_eta_minutes !== undefined && dish.prep_minutes + travel(r.id) > f.max_eta_minutes) continue;
    found.set(r.id, (found.get(r.id) ?? 0) + 1);
  }
  return found;
}

async function compare(city: string, f: Filters) {
  const got = await searchRestaurants(t.db, await customer(t.db, { city }), f);
  const want = expected(city, f);
  const label = `${city} ${JSON.stringify(f)}`;
  expect(got.total_restaurants, label).toBe(want.size);
  expect(got.restaurants.length, label).toBe(Math.min(8, want.size));
  for (const r of got.restaurants) expect(r.total_matching_dishes, `${label} ${r.id}`).toBe(want.get(r.id));
}

describe("filters, checked against the raw dataset", () => {
  it("each one alone, in every city, including exact limits", async () => {
    for (const city of CITY_NAMES) {
      const price = DISHES.find((d) => restaurantOf(d.restaurant_id).city === city)!.price;
      const rating = RESTAURANTS.find((r) => r.city === city && r.is_open)!.rating;
      const cuisines = [...new Set(RESTAURANTS.filter((r) => r.city === city).map((r) => r.cuisine))];
      for (const f of [
        {}, { veg_only: true }, { veg_only: false }, { max_price: price }, { max_price: price - 1 }, { max_price: 91 }, { max_price: 0.5 },
        { min_rating: rating }, { min_rating: rating + 0.01 }, { min_rating: 5 }, { min_rating: 0 },
        { max_eta_minutes: 14 }, { max_eta_minutes: 25 }, { max_eta_minutes: 30 }, { max_eta_minutes: 45 }, { max_eta_minutes: 500 },
        ...cuisines.map((cuisine) => ({ cuisine })),
      ]) await compare(city, f);
    }
  }, 120_000);

  it("200 random combinations", async () => {
    let state = 42;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    const maybe = <T,>(value: T) => (random() < 0.6 ? value : undefined);
    const cuisines = [...new Set(RESTAURANTS.map((r) => r.cuisine))];
    for (let i = 0; i < 200; i += 1) {
      await compare(CITY_NAMES[Math.floor(random() * 6)], {
        cuisine: maybe(cuisines[Math.floor(random() * cuisines.length)]), veg_only: maybe(true),
        max_price: maybe(100 + Math.floor(random() * 500)), min_rating: maybe(3 + Math.round(random() * 20) / 10),
        max_eta_minutes: maybe(15 + Math.floor(random() * 45)),
      });
    }
  }, 120_000);

  it("refuses impossible values with a clear error", async () => {
    const user = await customer(t.db);
    for (const f of [{ max_price: 0 }, { max_price: -1 }, { min_rating: 5.1 }, { min_rating: -1 }, { max_eta_minutes: 0 }, { min_spice: 6 }, { max_price: "300" }, { max_price: NaN }]) {
      await expect(searchRestaurants(t.db, user, f), JSON.stringify(f)).rejects.toMatchObject({ code: "INVALID_INPUT" });
    }
  });

  it("sorts by rating, price and time", async () => {
    const user = await customer(t.db);
    const byRating = (await searchRestaurants(t.db, user, {})).restaurants.map((r) => r.rating);
    expect(byRating).toEqual([...byRating].sort((a, b) => b - a));
    const byPrice = (await searchRestaurants(t.db, user, { sort_by: "price" })).restaurants.map((r) => r.matching_dishes[0].price);
    expect(byPrice).toEqual([...byPrice].sort((a, b) => a - b));
    const byEta = (await searchRestaurants(t.db, user, { sort_by: "eta" })).restaurants.map((r) => r.matching_dishes[0].eta_minutes);
    expect(byEta).toEqual([...byEta].sort((a, b) => a - b));
  });
});

describe("delivery time", () => {
  it("is cooking plus travel for all 3,000 dishes, and sane in all six cities", async () => {
    for (const city of CITY_NAMES) {
      const user = await customer(t.db, { city });
      for (const r of RESTAURANTS.filter((row) => row.city === city)) {
        const menu = await getMenu(t.db, user, r.id);
        expect(menu.dishes.map((d) => d.id).sort()).toEqual(menuOf(r.id).map((d) => d.id).sort());
        for (const dish of menu.dishes) {
          const minutes = dish.eta_minutes - DISHES.find((d) => d.id === dish.id)!.prep_minutes;
          expect(Math.abs(minutes - travel(r.id)), `${r.id} ${dish.id}`).toBeLessThanOrEqual(1);
          expect(dish.eta_minutes).toBeGreaterThanOrEqual(15);
          expect(dish.eta_minutes).toBeLessThanOrEqual(75);
        }
      }
    }
  }, 60_000);

  it("changes when the user moves", async () => {
    const user = await customer(t.db);
    const r = restaurantOf("R001");
    const before = (await getMenu(t.db, user, "R001")).dishes[0].eta_minutes;
    const near = await updateProfile(t.db, user.id, { address: "Next door", location: { lat: r.lat, lng: r.lng } });
    const after = (await getMenu(t.db, near, "R001")).dishes[0].eta_minutes;
    expect(after).toBe(DISHES.find((d) => d.id === "D0001")!.prep_minutes + 1);
    expect(after).toBeLessThan(before);
  });
});

describe("dataset ids and cities", () => {
  it("keeps R001-R120 and D0001-D3000", async () => {
    expect(RESTAURANTS.map((r) => r.id)).toEqual(Array.from({ length: 120 }, (_, i) => `R${String(i + 1).padStart(3, "0")}`));
    expect(DISHES.map((d) => d.id)).toEqual(Array.from({ length: 3000 }, (_, i) => `D${String(i + 1).padStart(4, "0")}`));
    const user = await customer(t.db);
    expect((await getMenu(t.db, user, " r001 ")).restaurant.id).toBe("R001");
    await expect(getMenu(t.db, user, "R121")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("accepts city names in any case or spacing and refuses others", async () => {
    for (const city of ["bengaluru", " BENGALURU ", "Bangalore"]) expect((await customer(t.db, { city })).city).toBe("Bengaluru");
    for (const city of ["Kolkata", "", "Ben galuru"]) await expect(customer(t.db, { city })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("never offers the nine closed restaurants, and names them separately", async () => {
    expect(RESTAURANTS.filter((r) => !r.is_open).map((r) => r.id)).toEqual(CLOSED);
    for (const city of CITY_NAMES) {
      const found = await searchRestaurants(t.db, await customer(t.db, { city }), {});
      expect(found.closed_restaurants.map((r) => r.id).sort()).toEqual(CLOSED.filter((id) => restaurantOf(id).city === city));
      expect(found.restaurants.every((r) => r.is_open)).toBe(true);
    }
  });
});
