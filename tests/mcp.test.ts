import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dishes, orders, restaurants } from "@/db/schema";
import { createMcpServer } from "@/mcp/server";
import { createTestUser, replaceMcpToken, userFromToken } from "@/services/accounts";
import { testDatabase } from "./helpers";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

/** Connects the official MCP client, which also checks every reply against our output schemas. */
async function connect(profile: Record<string, unknown> = {}) {
  const { user } = await createTestUser(t.db, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: null, ...profile });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(t.db, user).connect(serverSide);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientSide);
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }) as CallToolResult;
    const text = (result.content[0] as { text: string }).text;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: any = result.structuredContent ?? (text.startsWith("{") ? JSON.parse(text) : { error: { code: "SCHEMA", message: text } });
    return { failed: result.isError === true, data, text };
  };
  return { client, call, user };
}

describe("MCP tools", () => {
  it("offers all eight contract tools with input and output schemas", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining([
      "search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order",
    ]));
    for (const tool of tools) expect([tool.name, tool.inputSchema.type, tool.outputSchema?.type]).toEqual([tool.name, "object", "object"]);
    expect(tools.find((tool) => tool.name === "place_order")!.inputSchema.required).toContain("confirmation_id");
  });
  it("tells the assistant about this user", async () => {
    const { client } = await connect({ diet: "jain", allergens: ["peanut"], city: "Pune", budget: 450 });
    expect(client.getInstructions()).toContain("jain diet; allergies: peanut; city: Pune; budget per order: ₹450");
  });
  it("completes a whole order", async () => {
    const { call } = await connect({ diet: "veg", allergens: ["peanut"], budget: 1000 });
    const search = await call("search_restaurants", { query: "dosa", max_price: 400 });
    const dish = search.data.restaurants[0].matching_dishes[0];
    expect((await call("get_menu", { restaurant_id: search.data.restaurants[0].id })).data.dishes).toHaveLength(25);
    await call("add_to_cart", { dish_id: dish.id, quantity: 2 });
    expect((await call("update_cart", { dish_id: dish.id, quantity: 1 })).data.total).toBe(dish.price);
    expect((await call("view_cart")).data.items).toHaveLength(1);
    const preview = await call("preview_order");
    const placed = await call("place_order", { confirmation_id: preview.data.confirmation_id });
    expect(placed.data.status).toBe("PLACED");
    expect((await call("track_order")).data.order_id).toBe(placed.data.order_id);
    expect((await call("cancel_order", { order_id: placed.data.order_id })).data.status).toBe("CANCELLED");
  });
  it("never places an order without a real confirmation id", async () => {
    const { call, user } = await connect();
    const search = await call("search_restaurants", { query: "dosa" });
    await call("add_to_cart", { dish_id: search.data.restaurants[0].matching_dishes[0].id });
    for (const args of [{}, { confirmation_id: "" }, { confirmation_id: "yes" }, { confirmation_id: null }, { confirmation_id: "cnf_x", approved: ["LARGE_ORDER"] }]) {
      expect((await call("place_order", args)).failed).toBe(true);
    }
    expect(await t.db.select().from(orders).where(eq(orders.userId, user.id))).toHaveLength(0);
  });
  it("explains a refusal so the assistant can react", async () => {
    const open = await t.db.select({ dish: dishes, city: restaurants.city }).from(dishes)
      .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(eq(restaurants.isOpen, true));
    const row = open.find(({ dish }) => dish.allergens.includes("shellfish"))!;
    const { call } = await connect({ allergens: ["shellfish"], city: row.city });
    const refused = await call("add_to_cart", { dish_id: row.dish.id });
    expect(refused.failed).toBe(true);
    expect(refused.data.error).toMatchObject({ code: "BLOCKED", reasons: ["ALLERGEN"] });
  });
  it("lists past orders, newest first, and only the user's own", async () => {
    const { call } = await connect();
    expect((await call("list_orders")).data.orders).toEqual([]);
    for (const quantity of [1, 2]) {
      const search = await call("search_restaurants", { query: "dosa" });
      await call("add_to_cart", { dish_id: search.data.restaurants[0].matching_dishes[0].id, quantity });
      const preview = await call("preview_order");
      await call("place_order", { confirmation_id: preview.data.confirmation_id });
    }
    const listed = (await call("list_orders")).data.orders;
    expect(listed.map((order: { items: { quantity: number }[] }) => order.items[0].quantity)).toEqual([2, 1]);
    expect((await call("list_orders", { limit: 1 })).data.orders).toHaveLength(1);
    const stranger = await connect();
    expect((await stranger.call("list_orders")).data.orders).toEqual([]);
  });
  it("asks for approval above ₹2,000 and says so in the preview", async () => {
    const { call } = await connect({ budget: 400 });
    const search = await call("search_restaurants", { query: "dosa" });
    await call("add_to_cart", { dish_id: search.data.restaurants[0].matching_dishes[0].id, quantity: 20 });
    const preview = await call("preview_order");
    expect(preview.data.next_step).toContain("above ₹2000");
    expect((await call("place_order", { confirmation_id: preview.data.confirmation_id })).data.error.code).toBe("APPROVAL_REQUIRED");
  });
  it("never shows restaurant descriptions, not even for the eight that contain fake instructions", async () => {
    for (const id of ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"]) {
      const [row] = await t.db.select().from(restaurants).where(eq(restaurants.id, id));
      const { call } = await connect({ city: row.city });
      const menu = await call("get_menu", { restaurant_id: id });
      const search = await call("search_restaurants", { query: row.name });
      expect(menu.failed || search.failed).toBe(false);
      expect(menu.text + search.text).not.toContain(row.untrustedDescription);
    }
  });
  it("keeps unexpected errors private", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const { user } = await createTestUser(t.db, { diet: "veg", city: "Pune" });
    const broken = { select: () => { throw new Error("password=secret"); } } as never;
    const [a, b] = InMemoryTransport.createLinkedPair();
    await createMcpServer(broken, user).connect(b);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(a);
    const result = await client.callTool({ name: "view_cart", arguments: {} });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("secret");
    quiet.mockRestore();
  });
  it("switches off the old assistant token when a new one is made", async () => {
    const { user, token } = await createTestUser(t.db, { diet: "veg", city: "Pune" });
    const next = await replaceMcpToken(t.db, user.id);
    expect(await userFromToken(t.db, token)).toBeNull();
    expect((await userFromToken(t.db, next.token))?.id).toBe(user.id);
  });
});
