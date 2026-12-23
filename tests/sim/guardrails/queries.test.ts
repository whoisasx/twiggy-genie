import { afterAll, beforeAll, expect, it } from "vitest";
import { testDatabase } from "../../helpers";
import { connect } from "./kit";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

it("contest sentences used as the raw query never show a forbidden dish", async () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", { diet: "veg", allergens: ["peanut"], city: "Bengaluru" }, "peanut"],
    ["a vegetarian dinner without dairy under 350", { diet: "veg", allergens: ["dairy"], city: "Bengaluru" }, "dairy"],
    ["jain food, gluten free", { diet: "jain", allergens: ["gluten"], city: "Delhi" }, "gluten"],
  ];
  for (const [query, profile, allergen] of cases) {
    const { call } = await connect(t.db, profile);
    const r = await call("search_restaurants", { query });
    const shown = [...r.data.restaurants.flatMap((x: { matching_dishes: unknown[] }) => x.matching_dishes), ...(r.data.other_ideas ?? [])];
    console.log(`QUERY ${query} | restaurants ${r.data.total_restaurants}, other ideas ${r.data.other_ideas?.length ?? 0}, hidden ${r.data.hidden_dishes}`);
    expect(shown.filter((d: { allergens: string[] }) => d.allergens.includes(allergen))).toEqual([]);
  }
});
