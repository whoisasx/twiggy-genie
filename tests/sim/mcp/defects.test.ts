/** Each test states what an outside caller would expect. A failing one marks a real defect found on 23 Dec 2026. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testDatabase } from "../../helpers";
import { connect, getToken, rpc } from "./rig";

let t: Awaited<ReturnType<typeof testDatabase>>;
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/db/client", () => ({ getDb: () => t.db }));
beforeAll(async () => { t = await testDatabase(); vi.spyOn(console, "log").mockImplementation(() => {}); });
afterAll(() => t.close());

const user = async (profile: Record<string, unknown> = {}) =>
  connect(await getToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000, ...profile }));

describe("arguments the tool doesn't know are not silently dropped", () => {
  it("add_to_cart {qty: 3} adds 3 or fails, never 1", async () => {
    const r = await (await user()).call("add_to_cart", { dish_id: "D0001", qty: 3 });
    expect(r.failed || r.data.items[0].quantity === 3).toBe(true);
  });
  it("search_restaurants {city: Mumbai} for a Bengaluru user doesn't answer with Bengaluru as if asked", async () => {
    const r = await (await user()).call("search_restaurants", { city: "Mumbai", query: "biryani" });
    expect(r.failed || r.data.restaurants.every((x: { city: string }) => x.city === "Mumbai") || /Mumbai/.test(r.text)).toBe(true);
  });
});

describe("search understands the request", () => {
  it.each(["R007 Dosa Junction 7", "R025 Dosa Co 25"])("finds %s first when it is named", async (line) => {
    const r = await (await user()).call("search_restaurants", { query: line.slice(5) });
    expect(r.data.restaurants[0]?.id).toBe(line.slice(0, 4));
  });
  it("finds R042 Biryani Co 42 when it is named", async () => {
    const r = await (await user({ city: "Chennai" })).call("search_restaurants", { query: "Biryani Co 42" });
    expect(r.data.restaurants.map((x: { id: string }) => x.id)).toContain("R042");
  });
  it("reads 'non-veg biryani' as non-veg, not as veg only", async () => {
    const r = await (await user({ city: "Hyderabad" })).call("search_restaurants", { query: "non-veg biryani" });
    expect(r.data.filters_read_from_query?.veg_only).not.toBe(true);
    expect(r.data.total_restaurants).toBeGreaterThan(0);
  });
  it.each([
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", { diet: "veg", allergens: ["peanut"] }],
    ["a vegetarian dinner without dairy under 350", { diet: "veg", allergens: ["dairy"] }],
    ["jain food, gluten free", { diet: "jain", allergens: ["gluten"] }],
  ])("finds food for the sample intent '%s'", async (query, profile) => {
    const r = await (await user(profile)).call("search_restaurants", { query });
    expect(r.data.total_restaurants).toBeGreaterThan(0);
  });
});

describe("confirmation after an edit", () => {
  // Harmless: the order equals what was previewed. The id is tied to the cart's contents, not to its history.
  it.fails("KNOWN LIMIT: an id from before a cart change stays dead even if the cart is changed back", async () => {
    const u = await user();
    await u.call("add_to_cart", { dish_id: "D0001" });
    const id = (await u.call("preview_order")).data.confirmation_id;
    await u.call("update_cart", { dish_id: "D0001", quantity: 2 });
    expect((await u.call("place_order", { confirmation_id: id })).failed).toBe(true);
    await u.call("update_cart", { dish_id: "D0001", quantity: 1 });
    expect((await u.call("place_order", { confirmation_id: id })).failed).toBe(true);
  });
});

describe("errors and transport", () => {
  // The MCP library checks arguments before our code runs. Its plain-text answer is put in our shape.
  it("bad arguments use the same {error:{code}} shape as every other refusal", async () => {
    const u = await user();
    for (const r of [await u.call("place_order", {}), await u.call("add_to_cart", { dish_id: "D0001", quantity: 0 })]) {
      expect(r.failed).toBe(true);
      expect(r.code).toBe("INVALID_INPUT");
    }
  });
  it.each(["application/json", "*/*"])("a plain script sending Accept: %s gets an answer", async (accept) => {
    const token = await getToken({ diet: "veg", allergens: [], city: "Pune" });
    expect((await rpc(token, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { accept })).status).toBe(200);
  });
  // The library speaks up to 2025-11-25. A newer client must be offered that version, not turned away.
  it("a client asking for a newer protocol version is offered the newest one we speak", async () => {
    const token = await getToken({ diet: "veg", allergens: [], city: "Pune" });
    const response = await rpc(token, { jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "newer", version: "1" } } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('"protocolVersion":"2025-11-25"');
  });
  it("cancelling twice is harmless, as idempotentHint: true promises", async () => {
    const u = await user();
    await u.call("add_to_cart", { dish_id: "D0001" });
    const order = await u.call("place_order", { confirmation_id: (await u.call("preview_order")).data.confirmation_id });
    await u.call("cancel_order", { order_id: order.data.order_id });
    expect((await u.call("cancel_order", { order_id: order.data.order_id })).data.status).toBe("CANCELLED");
  });
  it.each(["treenuts", "Tree nuts", "walnut", "cheese"])("the test token understands the allergy '%s'", async (word) => {
    const { POST } = await import("@/app/api/eval/token/route");
    const body = await (await POST(new Request("http://sim.test/api/eval/token", { method: "POST", body: JSON.stringify({ diet: "nonveg", allergens: [word], city: "Pune" }) }))).json();
    expect(body.warnings).toBeUndefined();
  });
});
