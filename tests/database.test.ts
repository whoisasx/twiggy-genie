import { PGlite } from "@electric-sql/pglite";
import { count, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { seed } from "@/db/seed";
import { CITY_CENTRES } from "@/domain/eta";

const { carts, cartItems, confirmations, dishes, orders, restaurants, users } = schema;

// A real Postgres engine running in memory, so no database account is needed.
const client = new PGlite();
const db = drizzle(client, { schema });

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await seed(db);
});
afterAll(() => client.close());

const newUser = async () => {
  const [user] = await db.insert(users).values({
    diet: "veg", allergens: ["peanut"], city: "Bengaluru", address: "MG Road", ...CITY_CENTRES.Bengaluru, budget: 500,
  }).returning();
  return user;
};

describe("dataset", () => {
  it("loads everything", async () => {
    expect((await db.select({ n: count() }).from(restaurants))[0].n).toBe(120);
    expect((await db.select({ n: count() }).from(dishes))[0].n).toBe(3000);
    expect((await db.select({ n: count() }).from(restaurants).where(eq(restaurants.isOpen, false)))[0].n).toBe(9);
  });
  it("keeps the values of a known dish", async () => {
    const [dish] = await db.select().from(dishes).where(eq(dishes.id, "D0003"));
    expect(dish).toMatchObject({ restaurantId: "R001", vegType: "veg", allergens: ["gluten", "tree_nut"], price: 343, rating: 4.6 });
  });
  it("can run again and repairs changed rows without touching users", async () => {
    const user = await newUser();
    await db.update(dishes).set({ price: 1 }).where(eq(dishes.id, "D0001"));
    await seed(db);
    expect((await db.select().from(dishes).where(eq(dishes.id, "D0001")))[0].price).toBe(343);
    expect((await db.select({ n: count() }).from(dishes))[0].n).toBe(3000);
    expect(await db.select().from(users).where(eq(users.id, user.id))).toHaveLength(1);
  });
});

describe("database guarantees", () => {
  it("refuses a second order from one confirmation", async () => {
    const user = await newUser();
    await db.insert(confirmations).values({
      id: "cnf_test", userId: user.id, fingerprint: "x", total: 343, expiresAt: new Date(Date.now() + 60_000),
    });
    const order = {
      userId: user.id, restaurantId: "R001", confirmationId: "cnf_test", address: "MG Road",
      total: 343, prepMinutes: 10, etaMinutes: 25,
    };
    await db.insert(orders).values(order);
    await expect(db.insert(orders).values(order)).rejects.toThrow();
    await expect(db.insert(orders).values({ ...order, confirmationId: "cnf_made_up" })).rejects.toThrow();
    expect(await db.select().from(orders).where(eq(orders.userId, user.id))).toHaveLength(1);
  });
  it("refuses impossible quantities", async () => {
    const user = await newUser();
    await db.insert(carts).values({ userId: user.id, restaurantId: "R001" });
    await expect(db.insert(cartItems).values({ userId: user.id, dishId: "D0001", quantity: 0 })).rejects.toThrow();
    await db.insert(cartItems).values({ userId: user.id, dishId: "D0001", quantity: 1 });
  });
});
