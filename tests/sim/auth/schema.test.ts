import { PGlite } from "@electric-sql/pglite";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/db/client";
import {
  accessTokens, cartItems, carts, chatMessages, confirmations, conversations, dishes, orderItems, orders, users,
} from "@/db/schema";
import { createTestUser, issueToken } from "@/services/accounts";
import { addToCart } from "@/services/cart";
import { finishReply, newConversation } from "@/services/chat";
import { placeOrder, previewOrder } from "@/services/orders";
import { readFileSync } from "node:fs";
import { start } from "./harness";

let db: Database;
let close: () => Promise<void>;
beforeAll(async () => { ({ db, close } = await start()); });
afterAll(() => close());

const newUser = async () => (await createTestUser(db, { diet: "nonveg", city: "Bengaluru" })).user;
const count = async (table: string) => Number((await db.execute(sql.raw(`select count(*) as n from "${table}"`)) as unknown as { rows: { n: string }[] }).rows[0].n);

describe("deleting a user", () => {
  it("removes everything of theirs, including placed orders, and nothing of the menu", async () => {
    const user = await newUser();
    await issueToken(db, user.id, "session");
    await addToCart(db, user.id, { dish_id: "D0001" });
    const { confirmation_id } = await previewOrder(db, user.id);
    await placeOrder(db, user.id, { confirmation_id });
    await addToCart(db, user.id, { dish_id: "D0001" });
    await finishReply(db, await newConversation(db, user.id), [{ role: "user", content: "hi" }]);
    await db.delete(users).where(eq(users.id, user.id));
    for (const table of [accessTokens, carts, confirmations, conversations, orders] as const) {
      expect(await db.select().from(table).where(eq(table.userId, user.id))).toHaveLength(0);
    }
    expect([await count("cart_items"), await count("order_items"), await count("chat_messages")]).toEqual([0, 0, 0]);
    expect(await db.select().from(dishes)).toHaveLength(3000);
  });
});

describe("the database itself refuses", () => {
  it("unknown diets, bad budgets, unknown token kinds, orphans and duplicate emails", async () => {
    const good = { diet: "veg" as const, city: "Pune" as const, address: "x", lat: 1, lng: 1 };
    await expect(db.insert(users).values({ ...good, diet: "keto" as never })).rejects.toThrow();
    await expect(db.insert(users).values({ ...good, budget: 0 })).rejects.toThrow();
    const user = await newUser();
    await expect(db.insert(accessTokens).values({ tokenHash: "h", userId: user.id, kind: "admin" as never, expiresAt: new Date() })).rejects.toThrow();
    const nobody = "00000000-0000-4000-8000-000000000000";
    await expect(db.insert(carts).values({ userId: nobody })).rejects.toThrow();
    await expect(db.insert(cartItems).values({ userId: nobody, dishId: "D0001", quantity: 1 })).rejects.toThrow();
    await expect(db.insert(orderItems).values({ orderId: nobody, dishId: "D0001", name: "x", unitPrice: 1, quantity: 1 })).rejects.toThrow();
    await expect(db.insert(chatMessages).values({ conversationId: nobody, role: "user", content: "x" })).rejects.toThrow();
    await db.insert(users).values({ ...good, email: "dup@example.com", passwordHash: "h" });
    await expect(db.insert(users).values({ ...good, email: "dup@example.com", passwordHash: "h" })).rejects.toThrow();
  });
});

/** What the schema leaves to the app. `accepted` is recorded, so the report can say exactly what the database allows today. */
// The app checks all of these before writing. Since migration 0005 the database refuses them too.
describe("rules the database holds as well as the app", () => {
  const good = { diet: "veg" as const, city: "Pune" as const, address: "x", lat: 1, lng: 1 };
  it("an allergen that isn't one of the seven", async () => {
    await expect(db.insert(users).values({ ...good, allergens: ["kiwi" as never] })).rejects.toThrow();
  });
  it("an unknown city", async () => {
    await expect(db.insert(users).values({ ...good, city: "Paris" as never })).rejects.toThrow();
  });
  it("the same email with other capitals", async () => {
    await db.insert(users).values({ ...good, email: "case@example.com", passwordHash: "h" });
    await expect(db.insert(users).values({ ...good, email: "Case@Example.com", passwordHash: "h" })).rejects.toThrow();
  });
  it("an email without a password", async () => {
    await expect(db.insert(users).values({ ...good, email: "nopass@example.com" })).rejects.toThrow();
  });
  it("an order line of minus three dishes, and a negative order total", async () => {
    const user = await newUser();
    await db.insert(confirmations).values({ id: "cnf_neg", userId: user.id, fingerprint: "x", total: 1, expiresAt: new Date() });
    const order = { userId: user.id, restaurantId: "R001", confirmationId: "cnf_neg", address: "x", total: -5, prepMinutes: 1, etaMinutes: 1 };
    const made = await db.insert(orders).values(order).returning().catch(() => []);
    const line = made.length === 0 ? [] : await db.insert(orderItems).values({ orderId: made[0].id, dishId: "D0001", name: "x", unitPrice: 1, quantity: -3 }).returning().catch(() => []);
    expect([made.length, line.length]).toEqual([0, 0]);
  });
  it("an order that uses another user's confirmation", async () => {
    const [a, b] = [await newUser(), await newUser()];
    await db.insert(confirmations).values({ id: "cnf_a", userId: a.id, fingerprint: "x", total: 1, expiresAt: new Date() });
    await expect(db.insert(orders).values({ userId: b.id, restaurantId: "R001", confirmationId: "cnf_a", address: "x", total: 1, prepMinutes: 1, etaMinutes: 1 })).rejects.toThrow();
  });
  it("a second assistant token for one user", async () => {
    const user = await newUser(); // Already has one.
    await expect(issueToken(db, user.id, "mcp")).rejects.toThrow();
  });
});

describe("migrations", () => {
  it.fails("KNOWN GAP: 0001 can be applied to a database that already has tokens", async () => {
    const client = new PGlite();
    const run = async (file: string) => { for (const part of readFileSync(`drizzle/${file}`, "utf8").split("--> statement-breakpoint")) await client.query(part); };
    await run("0000_init.sql");
    await client.query(`insert into users (diet, city, address, lat, lng) values ('veg', 'Pune', 'x', 1, 1)`);
    await client.query(`insert into access_tokens (token_hash, user_id, expires_at) select 'h', id, now() from users`);
    const result = await run("0001_token_kind_and_rate_limits.sql").then(() => "ok", (error: Error) => error.message);
    await drizzle(client).execute(sql`select 1`);
    await client.close();
    expect(result).toBe("ok");
  });
});
