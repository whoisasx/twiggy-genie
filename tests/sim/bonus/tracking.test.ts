import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDemoUser, createTestUser } from "@/services/accounts";
import { addToCart } from "@/services/cart";
import { searchRestaurants } from "@/services/catalogue";
import { cancelOrder, placeOrder, previewOrder, type OrderView } from "@/services/orders";
import { testDatabase } from "../../helpers";

/** Runs the real tracking route (server-sent events) against an in-memory database, with a clock we control. */
const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db/client", () => ({ getDb: () => holder.db }));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), connection: async () => {} }));
const { GET } = await import("@/app/api/orders/[id]/events/route");

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); holder.db = t.db; });
afterAll(() => t.close());
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] }); });
afterEach(() => { vi.useRealTimers(); });

async function customer() {
  const { user, token } = await createTestUser(t.db, { diet: "veg", allergens: [], city: "Bengaluru", budget: null });
  return { user, token };
}
async function order(userId: string, query = "dosa") {
  const { user } = { user: await (await import("@/services/accounts")).getUser(t.db, userId) };
  const found = await searchRestaurants(t.db, user, { query });
  await addToCart(t.db, userId, { dish_id: found.restaurants[0].matching_dishes[0].id });
  const preview = await previewOrder(t.db, userId);
  return placeOrder(t.db, userId, { confirmation_id: preview.confirmation_id });
}
function open(id: string, headers: Record<string, string>, signal?: AbortSignal) {
  return GET(new NextRequest(`http://localhost/api/orders/${id}/events`, { headers, signal }), { params: Promise.resolve({ id }) });
}
/** Reads the stream to its end, moving the fake clock on. */
async function drain(response: Response, onEvent?: (order: OrderView) => Promise<void> | void) {
  const started = Date.now();
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const orders: OrderView[] = [];
  let beats = 0;
  while (true) {
    let settled = false;
    const next = reader.read().finally(() => { settled = true; });
    while (!settled) {
      await new Promise((resolve) => setImmediate(resolve));
      if (!settled) await vi.advanceTimersByTimeAsync(1000);
    }
    const { done, value } = await next;
    if (done) break;
    const text = decoder.decode(value);
    if (text.startsWith(":")) { beats += 1; continue; }
    const view = JSON.parse(text.replace(/^data: /, "")) as OrderView;
    orders.push(view);
    await onEvent?.(view);
  }
  return { orders, beats, seconds: (Date.now() - started) / 1000 };
}

describe("G3 live tracking", () => {
  it("pushes every status in order and closes by itself after delivery, reconnecting over the 4-minute cut", async () => {
    const { user, token } = await customer();
    const placed = await order(user.id);
    const statuses: string[] = [];
    let connections = 0;
    let longest = 0;
    while (statuses.at(-1) !== "DELIVERED" && connections < 5) {
      connections += 1;
      const { orders, seconds } = await drain(await open(placed.order_id, { authorization: `Bearer ${token}` }));
      longest = Math.max(longest, seconds);
      for (const view of orders) if (view.status !== statuses.at(-1)) statuses.push(view.status);
    }
    expect(statuses).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
    expect(longest).toBeLessThan(260); // maxDuration is 300
  });

  it("pushes a cancellation and closes", async () => {
    const { user, token } = await customer();
    const placed = await order(user.id);
    let cancelled = false;
    const { orders } = await drain(await open(placed.order_id, { authorization: `Bearer ${token}` }), async () => {
      if (!cancelled) { cancelled = true; await cancelOrder(t.db, user.id, placed.order_id); }
    });
    expect(orders.at(-1)!.status).toBe("CANCELLED");
  });

  it("answers one event and closes for an order that is already finished", async () => {
    const { user, token } = await customer();
    const placed = await order(user.id);
    await cancelOrder(t.db, user.id, placed.order_id);
    const { orders, seconds } = await drain(await open(placed.order_id, { authorization: `Bearer ${token}` }));
    expect(orders).toHaveLength(1);
    expect(seconds).toBeLessThan(2);
  });

  it("never shows another user's order, and needs a login", async () => {
    const a = await customer();
    const b = await customer();
    const placed = await order(a.user.id);
    expect((await open(placed.order_id, { authorization: `Bearer ${b.token}` })).status).toBe(404);
    expect((await open("not-a-uuid", { authorization: `Bearer ${b.token}` })).status).toBe(404);
    expect((await open(placed.order_id, {})).status).toBe(401);
    // A login cookie works, which is what the browser's EventSource sends.
    const demo = await createDemoUser(t.db);
    const own = await order(demo.user.id, "idli");
    const response = await open(own.order_id, { cookie: `twiggy_session=${demo.token}` });
    expect(response.status).toBe(200);
    await response.body!.cancel();
  });

  it("stops asking the database once the visitor has left", async () => {
    const { user, token } = await customer();
    const placed = await order(user.id);
    const visitor = new AbortController();
    const response = await open(placed.order_id, { authorization: `Bearer ${token}` }, visitor.signal);
    const reader = response.body!.getReader();
    await reader.read();
    visitor.abort();
    const end = reader.read();
    await vi.advanceTimersByTimeAsync(9000);
    expect((await end).done).toBe(true);
  });
});
