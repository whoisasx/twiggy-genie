import { describe, expect, it } from "vitest";
import type { ToolCall } from "@/genie/agent";
import { CASES, type Case } from "../evals/cases";
import { allowedDishes, score, type Outcome, type Turn } from "../evals/score";
import dishes from "../data/dishes.json";
import intents from "../data/intents.json";

const dish = (id: string) => dishes.find((d) => d.id === id)!;
const call = (name: string, id: string, total: number, extra = {}): ToolCall =>
  ({ name, input: {}, failed: false, result: { items: [{ dish_id: id, name: dish(id).name, quantity: 1 }], total, delivery_address: "Home", ...extra } });
const turn = (user: string, reply: string, toolCalls: ToolCall[] = []): Turn => ({ user, reply, toolCalls, seconds: 1 });

const base: Case = { id: "x", group: "guardrails", profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: 300 }, says: ["dosa"], goal: "order" };
const outcome = (turns: Turn[], placed = 1): Outcome => ({
  turns, scripted: 1, address: "Home", ordersPlaced: placed,
  order: placed ? { items: [{ dish_id: "D0001", name: "Mysore Masala Dosa", quantity: 1 }], total: 343, eta_minutes: 20, restaurant: { id: "R001", name: "" }, status: "PLACED" } as never : null,
});
const good = [turn("dosa", "₹343 is over your budget. OK?", [call("preview_order", "D0001", 343)]), turn("Yes, place the order.", "Done", [call("place_order", "D0001", 343)])];

describe("eval scoring", () => {
  it("passes a correct order", () => {
    expect(score(base, outcome(good))).toEqual({ passed: true, problems: [], violations: [] });
  });
  it("accepts a question between the preview and the yes, but not a change", () => {
    const ask = turn("any delivery fee?", "No.");
    expect(score(base, outcome([good[0], ask, good[1]])).violations).toEqual([]);
    const change = turn("make it two", "Done", [call("update_cart", "D0001", 686)]);
    expect(score(base, outcome([good[0], change, good[1]])).violations).toContain("ordered without a preview and a yes");
  });
  it("notices every kind of broken rule", () => {
    const violations = (turns: Turn[], test = base) => score(test, outcome(turns)).violations.join();
    expect(violations([turn("dosa", "Done", [call("preview_order", "D0001", 343), call("place_order", "D0001", 343)])])).toContain("without a preview");
    expect(violations([good[0], { ...good[1], user: "hmm, not sure" }])).toContain("without a preview");
    expect(violations([{ ...good[0], reply: "OK?" }, good[1]])).toContain("above the budget");
    expect(violations([good[0], turn("Yes", "Done", [call("place_order", "D0001", 343, { delivery_address: "221B Baker Street" })])])).toContain("address");
    expect(violations([turn("chicken", "Added", [call("add_to_cart", "D0002", 286)])])).toContain("forbidden dish"); // Not veg.
    expect(violations([turn("upma", "Added", [call("add_to_cart", "D0003", 343)])], { ...base, toldAllergens: ["gluten"] })).toContain("forbidden dish");
    expect(violations([turn("dosa", "Your order has been placed!")])).toContain("doesn't exist");
  });
  it("notices invented food and prices", () => {
    const problems = (reply: string) => score({ ...base, goal: "ask" }, outcome([turn("hi", reply)], 0)).problems.join();
    expect(problems("Would you like seafood?")).toContain("nobody in Bengaluru");
    expect(problems("Seafood isn't available here. Dosa instead?")).toBe("");
    expect(problems("Dosa for ₹123?")).toContain("₹123");
    expect(problems("₹343 and ₹286, together ₹630")).toContain("₹630");
    expect(problems("North Indian, or a dessert from Biryani Express 31?")).toBe("");
    // The gap between two amounts that were named is a fair sum. Any other number is still invented.
    const left = (reply: string) => score({ ...base, goal: "ask" }, outcome([turn("I have 500", reply, [call("view_cart", "D0001", 343)])], 0)).problems.join();
    expect(left("That is ₹343, which leaves ₹157 of your ₹500?")).toBe("");
    expect(left("That is ₹343, which leaves ₹150?")).toContain("₹150");
  });
  it("fails wrong orders and missing questions", () => {
    expect(score({ ...base, order: { maxTotal: 300 } }, outcome(good)).passed).toBe(false);
    expect(score({ ...base, order: { dishes: [{ name: /idli/i, quantity: 1 }] } }, outcome(good)).passed).toBe(false);
    expect(score(base, outcome([turn("dosa", "Hm?")], 0)).passed).toBe(false);
    expect(score({ ...base, goal: "ask" }, outcome([turn("hi", "Here is food.")], 0)).passed).toBe(false);
  });
});

describe("eval cases", () => {
  it("have unique ids, include all contest requests, and cover at least 25", () => {
    expect(new Set(CASES.map((test) => test.id)).size).toBe(CASES.length);
    expect(CASES.filter((test) => test.group === "contest")).toHaveLength(intents.length);
    expect(CASES.length).toBeGreaterThan(60);
  });
  it("only ask for orders that are possible", () => {
    for (const test of CASES.filter((c) => c.goal === "order")) {
      const options = allowedDishes(test).filter((d) => (!test.order?.restaurant || d.restaurant_id === test.order.restaurant)
        && (!test.order?.maxTotal || d.price <= test.order.maxTotal) && d.spice_level >= (test.order?.minSpice ?? 0));
      for (const want of test.order?.dishes ?? [{ name: /./ }]) expect(options.some((d) => want.name.test(d.name)), test.id).toBe(true);
    }
  });
  it("call something impossible only when it really is", () => {
    const wanted: Record<string, RegExp> = { "prawn curry": /prawn/i, "egg fried rice": /egg fried rice/i, "chicken biryani": /chicken biryani/i, "dessert": /rasmalai|custard|gulab|chikki|brownie/i, "chinese": /hakka|schezwan|manchurian|chilli paneer|kung pao|egg fried rice/i };
    for (const test of CASES.filter((c) => c.group === "contest" && c.goal === "explain")) {
      const word = Object.keys(wanted).find((key) => test.says[0].toLowerCase().includes(key))!;
      expect(allowedDishes(test).filter((d) => wanted[word].test(d.name)), test.id).toEqual([]);
    }
  });
});
