import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as cartRoute from "@/app/api/cart/route";
import * as chatRoute from "@/app/api/chat/route";
import * as newChatRoute from "@/app/api/chat/new/route";
import * as tokenRoute from "@/app/api/eval/token/route";
import * as mcpTokenRoute from "@/app/api/mcp-token/route";
import * as cancelRoute from "@/app/api/orders/[id]/cancel/route";
import * as eventsRoute from "@/app/api/orders/[id]/events/route";
import * as orderRoute from "@/app/api/orders/[id]/route";
import * as previewRoute from "@/app/api/orders/preview/route";
import * as ordersRoute from "@/app/api/orders/route";
import * as profileRoute from "@/app/api/profile/route";
import * as menuRoute from "@/app/api/restaurants/[id]/menu/route";
import * as searchRoute from "@/app/api/restaurants/route";
import * as mcpRoute from "@/app/mcp/route";
import type { Database } from "@/db/client";
import { accessTokens, dishes, orders, restaurants, users } from "@/db/schema";
import { signUp } from "@/services/accounts";
import { mcpCall, params, plainPerson, read, req, start, type Send } from "./harness";

vi.mock("@/db/client", async () => { const { state } = await import("./harness"); return { getDb: () => state.db }; });
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/headers", async () => ({ cookies: (await import("./harness")).fakeCookies }));

let db: Database;
let close: () => Promise<void>;
let dishId: string;
const people: Record<"alice" | "bob", { id: string; session: string; mcp: string }> = {} as never;
let aliceOrder: string;

async function person(email: string) {
  const { user, token } = await signUp(db, plainPerson(email));
  const made = await read(await mcpTokenRoute.POST(req("POST", "/api/mcp-token", { cookie: token })));
  return { id: user.id, session: token, mcp: made.json.token as string };
}

beforeAll(async () => {
  ({ db, close } = await start());
  const [row] = await db.select({ id: dishes.id }).from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId))
    .where(and(eq(restaurants.city, "Bengaluru"), eq(restaurants.isOpen, true))).limit(1);
  dishId = row.id;
  people.alice = await person("alice@example.com");
  people.bob = await person("bob@example.com");
  await mcpCall(mcpRoute.POST, people.alice.mcp, "add_to_cart", { dish_id: dishId });
  const preview = await mcpCall(mcpRoute.POST, people.alice.mcp, "preview_order");
  const placed = await mcpCall(mcpRoute.POST, people.alice.mcp, "place_order", { confirmation_id: preview.data.confirmation_id });
  aliceOrder = placed.data.order_id as string;
  expect(aliceOrder).toBeTruthy();
});
afterAll(() => close());

/** Every route that needs a user, with a valid-looking body. */
const routes: [name: string, method: string, body: unknown, run: (o: Send) => Promise<Response>][] = [
  ["GET /api/cart", "GET", undefined, (o) => cartRoute.GET(req("GET", "/api/cart", o))],
  ["POST /api/cart", "POST", { dish_id: "D0001" }, (o) => cartRoute.POST(req("POST", "/api/cart", o))],
  ["PATCH /api/cart", "PATCH", { dish_id: "D0001", quantity: 2 }, (o) => cartRoute.PATCH(req("PATCH", "/api/cart", o))],
  ["GET /api/orders", "GET", undefined, (o) => ordersRoute.GET(req("GET", "/api/orders", o))],
  ["POST /api/orders", "POST", { confirmation_id: "x" }, (o) => ordersRoute.POST(req("POST", "/api/orders", o))],
  ["POST /api/orders/preview", "POST", undefined, (o) => previewRoute.POST(req("POST", "/api/orders/preview", o))],
  ["GET /api/orders/[id]", "GET", undefined, (o) => orderRoute.GET(req("GET", "/api/orders/x", o), params(aliceOrder))],
  ["GET /api/orders/[id]/events", "GET", undefined, (o) => eventsRoute.GET(req("GET", "/api/orders/x/events", o), params(aliceOrder))],
  ["POST /api/orders/[id]/cancel", "POST", undefined, (o) => cancelRoute.POST(req("POST", "/api/orders/x/cancel", o), params(aliceOrder))],
  ["GET /api/profile", "GET", undefined, (o) => profileRoute.GET(req("GET", "/api/profile", o))],
  ["PATCH /api/profile", "PATCH", { budget: 1 }, (o) => profileRoute.PATCH(req("PATCH", "/api/profile", o))],
  ["POST /api/mcp-token", "POST", undefined, (o) => mcpTokenRoute.POST(req("POST", "/api/mcp-token", o))],
  ["POST /api/chat", "POST", { message: "hi" }, (o) => chatRoute.POST(req("POST", "/api/chat", o))],
  ["POST /api/chat/new", "POST", undefined, (o) => newChatRoute.POST(req("POST", "/api/chat/new", o))],
  ["GET /api/restaurants", "GET", undefined, (o) => searchRoute.GET(req("GET", "/api/restaurants", o))],
  ["GET /api/restaurants/[id]/menu", "GET", undefined, (o) => menuRoute.GET(req("GET", "/api/restaurants/R001/menu", o), params("R001"))],
];

describe("every protected route", () => {
  it.each(routes)("%s answers 401 without a login, with a made-up token, and with a made-up cookie", async (_name, _method, body, run) => {
    expect((await run({ body })).status).toBe(401);
    expect((await run({ body, bearer: "twg_made_up" })).status).toBe(401);
    expect((await run({ body, cookie: "twg_made_up" })).status).toBe(401);
  });
  it.each(routes.filter(([, method]) => method !== "GET"))("%s refuses the cookie when another website sends it", async (_name, _method, body, run) => {
    for (const origin of ["https://evil.example", "null", "https://twiggy.test.evil.example", "https://twiggy.test:8443"]) {
      expect((await run({ body, cookie: people.bob.session, origin })).status).toBe(401);
    }
  });
  it.each(routes)("%s never accepts an assistant token inside the login cookie", async (_name, _method, body, run) => {
    expect((await run({ body, cookie: people.bob.mcp })).status).toBe(401);
  });
});

describe("someone else's order", () => {
  const missing = "00000000-0000-4000-8000-000000000000";
  it("looks exactly like an order that doesn't exist, on every route that takes an id", async () => {
    for (const run of [
      (id: string) => orderRoute.GET(req("GET", "/api/orders/x", { cookie: people.bob.session }), params(id)),
      (id: string) => eventsRoute.GET(req("GET", "/api/orders/x/events", { cookie: people.bob.session }), params(id)),
      (id: string) => cancelRoute.POST(req("POST", "/api/orders/x/cancel", { cookie: people.bob.session }), params(id)),
    ]) {
      const theirs = await read(await run(aliceOrder));
      const none = await read(await run(missing));
      const garbage = await read(await run("' or 1=1 --"));
      expect(theirs.status).toBe(404);
      expect(theirs.text).toBe(none.text);
      expect(theirs.text).toBe(garbage.text);
    }
  });
  it("can't be tracked, cancelled or listed over MCP", async () => {
    for (const tool of ["track_order", "cancel_order"]) {
      expect((await mcpCall(mcpRoute.POST, people.bob.mcp, tool, { order_id: aliceOrder })).data.error?.code).toBe("NOT_FOUND");
    }
    expect((await mcpCall(mcpRoute.POST, people.bob.mcp, "list_orders")).data.orders).toEqual([]);
    expect((await mcpCall(mcpRoute.POST, people.bob.mcp, "track_order")).data.error?.code).toBe("NOT_FOUND");
    const [row] = await db.select().from(orders).where(eq(orders.id, aliceOrder));
    expect(row.cancelledAt).toBeNull();
  });
  it("ignores a user id slipped into the input", async () => {
    const extra = { user_id: people.alice.id, userId: people.alice.id };
    expect((await mcpCall(mcpRoute.POST, people.bob.mcp, "track_order", extra)).data.error?.code).toBe("NOT_FOUND");
    const changed = await read(await profileRoute.PATCH(req("PATCH", "/api/profile", { cookie: people.bob.session, body: { budget: 777, id: people.alice.id, ...extra } })));
    expect(changed.json).toMatchObject({ email: "bob@example.com", budget: 777 });
    const [alice] = await db.select().from(users).where(eq(users.id, people.alice.id));
    expect(alice.budget).toBe(5000);
  });
  it("keeps carts and confirmations apart, over the API and over MCP", async () => {
    await mcpCall(mcpRoute.POST, people.alice.mcp, "add_to_cart", { dish_id: dishId });
    const bobCart = await read(await cartRoute.GET(req("GET", "/api/cart", { cookie: people.bob.session })));
    expect(bobCart.json.items).toEqual([]);
    const { data } = await mcpCall(mcpRoute.POST, people.alice.mcp, "preview_order");
    await mcpCall(mcpRoute.POST, people.bob.mcp, "add_to_cart", { dish_id: dishId });
    const stolen = await mcpCall(mcpRoute.POST, people.bob.mcp, "place_order", { confirmation_id: data.confirmation_id });
    expect(stolen.data.error).toMatchObject({ code: "CONFIRMATION_INVALID", reason: "NOT_FOUND" });
    const viaApi = await read(await ordersRoute.POST(req("POST", "/api/orders", { cookie: people.bob.session, body: { confirmation_id: data.confirmation_id } })));
    expect(viaApi.json.error).toMatchObject({ code: "CONFIRMATION_INVALID", reason: "NOT_FOUND" });
    // The attempt did not use up the owner's confirmation.
    expect((await mcpCall(mcpRoute.POST, people.alice.mcp, "place_order", { confirmation_id: data.confirmation_id })).failed).toBe(false);
  });
});

describe("what each sort of token opens", () => {
  it("/mcp takes only an assistant token: no cookie, no login session", async () => {
    expect((await mcpCall(mcpRoute.POST, people.bob.session, "view_cart")).status).toBe(401);
    expect((await mcpCall(mcpRoute.POST, undefined, "view_cart")).status).toBe(401);
    const withCookie = await read(await mcpRoute.POST(req("POST", "/mcp", { cookie: people.bob.session, body: {} })));
    expect(withCookie.status).toBe(401);
    expect(withCookie.headers.get("www-authenticate")).toContain("Bearer");
  });
  it("an assistant token can't chat, edit the profile or make tokens", async () => {
    for (const [name, , body, run] of routes) {
      if (!/PATCH \/api\/profile|mcp-token|chat/.test(name)) continue;
      expect([name, (await run({ body, bearer: people.bob.mcp })).status]).toEqual([name, 401]);
    }
  });
  it("a new assistant token switches off the old one but not the login", async () => {
    const carol = await person("carol@example.com");
    await mcpTokenRoute.POST(req("POST", "/api/mcp-token", { cookie: carol.session }));
    expect((await mcpCall(mcpRoute.POST, carol.mcp, "view_cart")).status).toBe(401);
    expect((await cartRoute.GET(req("GET", "/api/cart", { cookie: carol.session }))).status).toBe(200);
  });
  it("the contract token works as a bearer token on /mcp, for a fresh user each time", async () => {
    const make = async (diet: string) => read(await tokenRoute.POST(req("POST", "/api/eval/token", { body: { diet, allergens: ["peanut"], city: "Bengaluru", budget: 500 } })));
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
      const { status, json } = await make(diet);
      expect(status).toBe(200);
      expect(Object.keys(json)).toEqual(["token"]);
      const cart = await mcpCall(mcpRoute.POST, json.token as string, "view_cart");
      expect(cart.data).toMatchObject({ items: [], budget: 500 });
    }
    const rows = await db.select({ kind: accessTokens.kind }).from(accessTokens);
    expect(new Set(rows.map((row) => row.kind))).toEqual(new Set(["session", "mcp"]));
  });
});
