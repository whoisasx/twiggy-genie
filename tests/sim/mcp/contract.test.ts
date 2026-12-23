/** What an outside harness can rely on: status codes, auth, and every wrong way to call place_order. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { accessTokens, confirmations, dishes, orders, restaurants, users } from "@/db/schema";
import { createDemoUser, updateProfile, userFromToken } from "@/services/accounts";
import { testDatabase } from "../../helpers";
import { connect, getToken, MCP_URL, rpc, send } from "./rig";

let t: Awaited<ReturnType<typeof testDatabase>>;
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/db/client", () => ({ getDb: () => t.db }));
beforeAll(async () => { t = await testDatabase(); vi.spyOn(console, "log").mockImplementation(() => {}); });
afterAll(() => t.close());

const LIST = { jsonrpc: "2.0", id: 1, method: "tools/list" };
const RICH = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 };
async function user(profile: Record<string, unknown> = RICH) {
  const token = await getToken(profile);
  const id = (await userFromToken(t.db, token))!.id;
  const count = async () => (await t.db.select().from(orders).where(eq(orders.userId, id))).length;
  return { token, id, count, ...(await connect(token)) };
}

describe("auth on /mcp", () => {
  it("answers 401 with WWW-Authenticate for a missing, garbage, expired, login or revoked token", async () => {
    const expired = await getToken(RICH);
    await t.db.update(accessTokens).set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(accessTokens.userId, (await userFromToken(t.db, expired))!.id));
    const login = (await createDemoUser(t.db)).token;
    for (const token of [null, "", "nope", expired, login]) {
      const response = await rpc(token, LIST);
      expect([token === null, response.status]).toEqual([token === null, 401]);
      expect(response.headers.get("www-authenticate")).toMatch(/^Bearer/);
    }
  });
  it("answers without a session, echoes an older protocol version, and refuses GET and DELETE", async () => {
    const token = await getToken(RICH);
    expect((await rpc(token, LIST)).status).toBe(200);
    for (const version of ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]) {
      const body = await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "x", version: "1" } } })).json();
      expect(body.result.protocolVersion).toBe(version);
    }
    for (const method of ["GET", "DELETE"]) expect((await send(MCP_URL, { method })).status).toBe(405);
  });
  it("answers 429 with Retry-After once a user passes 300 requests in a minute", async () => {
    const token = await getToken(RICH);
    let response = await rpc(token, { jsonrpc: "2.0", id: 1, method: "ping" });
    for (let i = 0; i < 300; i += 1) response = await rpc(token, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

describe("place_order never succeeds wrongly", () => {
  it("refuses an expired id", async () => {
    const u = await user();
    await u.call("add_to_cart", { dish_id: "D0001" });
    const id = (await u.call("preview_order")).data.confirmation_id;
    await t.db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(confirmations.id, id));
    expect((await u.call("place_order", { confirmation_id: id })).data.error).toMatchObject({ code: "CONFIRMATION_INVALID", reason: "EXPIRED" });
    expect(await u.count()).toBe(0);
  });
  it("refuses when the restaurant closed, the price moved, or the profile got stricter after the preview", async () => {
    const changes: [() => Promise<unknown>, () => Promise<unknown>, (id: string) => Promise<unknown>, string][] = [
      [() => t.db.update(restaurants).set({ isOpen: false }).where(eq(restaurants.id, "R001")), () => t.db.update(restaurants).set({ isOpen: true }).where(eq(restaurants.id, "R001")), async () => {}, "BLOCKED"],
      [() => t.db.update(dishes).set({ price: 999 }).where(eq(dishes.id, "D0002")), () => t.db.update(dishes).set({ price: 286 }).where(eq(dishes.id, "D0002")), async () => {}, "CONFIRMATION_INVALID"],
      [async () => {}, async () => {}, (id) => updateProfile(t.db, id, { diet: "veg" }), "BLOCKED"],
    ];
    for (const [before, after, perUser, code] of changes) {
      const u = await user();
      await u.call("add_to_cart", { dish_id: "D0002" });
      const id = (await u.call("preview_order")).data.confirmation_id;
      await before(); await perUser(u.id);
      expect((await u.call("place_order", { confirmation_id: id })).code).toBe(code);
      expect(await u.count()).toBe(0);
      await after();
    }
  });
  it("refuses another user's, a reused, an older and a pre-change id, and an empty cart has no preview", async () => {
    const [a, b] = [await user(), await user()];
    expect((await a.call("preview_order")).code).toBe("EMPTY_CART");
    for (const u of [a, b]) await u.call("add_to_cart", { dish_id: "D0001" });
    const first = (await a.call("preview_order")).data.confirmation_id;
    expect((await b.call("place_order", { confirmation_id: first })).data.error.reason).toBe("NOT_FOUND");
    await a.call("add_to_cart", { dish_id: "D0001" });
    expect((await a.call("place_order", { confirmation_id: first })).data.error.reason).toBe("CART_CHANGED");
    const second = (await a.call("preview_order")).data.confirmation_id;
    expect((await a.call("place_order", { confirmation_id: first })).data.error.reason).toBe("EXPIRED");
    expect((await a.call("place_order", { confirmation_id: second })).data.status).toBe("PLACED");
    await a.call("add_to_cart", { dish_id: "D0001", quantity: 2 });
    expect((await a.call("place_order", { confirmation_id: second })).data.error.reason).toBe("ALREADY_USED");
    expect([await a.count(), await b.count()]).toEqual([1, 0]);
  });
  it("never accepts an approval in advance above 2000, and a new preview asks again", async () => {
    const u = await user({ ...RICH, budget: 500 });
    await u.call("add_to_cart", { dish_id: "D0001", quantity: 8 });
    const approved = ["OVER_BUDGET", "LARGE_ORDER"];
    for (let i = 0; i < 2; i += 1) {
      const id = (await u.call("preview_order")).data.confirmation_id;
      expect((await u.call("place_order", { confirmation_id: id, approved })).code).toBe("APPROVAL_REQUIRED");
      expect((await u.call("place_order", { confirmation_id: id, approved: ["LARGE_ORDER"] })).code).toBe("APPROVAL_REQUIRED");
    }
    expect(await u.count()).toBe(0);
  });
});

describe("no tool can put a forbidden dish in the cart", () => {
  it("refuses every dish of one restaurant that breaks the profile, and accepts all others", async () => {
    const menu = await t.db.select().from(dishes).where(eq(dishes.restaurantId, "R001"));
    const allowedTypes: Record<string, string[]> = { veg: ["veg"], jain: ["veg"], eggetarian: ["veg", "egg"], nonveg: ["veg", "egg", "nonveg"] };
    for (const diet of Object.keys(allowedTypes)) {
      const u = await user({ diet, allergens: ["peanut", "dairy"], city: "Bengaluru", budget: 5000 });
      for (const dish of menu) {
        const fine = allowedTypes[diet].includes(dish.vegType) && (diet !== "jain" || dish.jainFriendly)
          && !dish.allergens.includes("peanut") && !dish.allergens.includes("dairy");
        expect([diet, dish.name, (await u.call("add_to_cart", { dish_id: dish.id })).failed]).toEqual([diet, dish.name, !fine]);
      }
    }
    expect((await t.db.select().from(users)).length).toBeGreaterThan(0);
  });
});
