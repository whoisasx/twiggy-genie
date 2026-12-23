import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accessTokens, users } from "@/db/schema";
import { createTestUser, logIn, publicProfile, revokeToken, signUp, updateProfile, userFromToken } from "@/services/accounts";
import { countUse } from "@/services/rate-limit";
import { testDatabase } from "./helpers";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

const person = (email: string) => ({
  email, password: "correct horse", diet: "veg", allergens: ["nuts"], city: "Bangalore", address: "12 MG Road", budget: 400,
});

describe("sign up and log in", () => {
  it("creates an account that can log in, ignoring capital letters in the email", async () => {
    const { user } = await signUp(t.db, person("Asha@Example.com"));
    expect(user).toMatchObject({ email: "asha@example.com", city: "Bengaluru", allergens: ["peanut", "tree_nut"] });
    const login = await logIn(t.db, { email: "ASHA@example.com", password: "correct horse" });
    expect((await userFromToken(t.db, login.token))?.id).toBe(user.id);
  });
  it("never stores the password or the token, and never shows the hash", async () => {
    const { user, token } = await signUp(t.db, person("hash@example.com"));
    expect(user.passwordHash).not.toContain("correct horse");
    const tokens = await t.db.select().from(accessTokens).where(eq(accessTokens.userId, user.id));
    expect(tokens[0].tokenHash).not.toContain(token);
    expect(JSON.stringify(publicProfile(user))).not.toContain("scrypt");
  });
  it("gives the same answer for a wrong password and an unknown email", async () => {
    await signUp(t.db, person("same@example.com"));
    const wrong = await logIn(t.db, { email: "same@example.com", password: "nope" }).catch((e) => e);
    const unknown = await logIn(t.db, { email: "nobody@example.com", password: "nope" }).catch((e) => e);
    expect([wrong.code, wrong.message]).toEqual(["WRONG_LOGIN", unknown.message]);
  });
  it("refuses a second account with the same email", async () => {
    await signUp(t.db, person("twice@example.com"));
    await expect(signUp(t.db, person("TWICE@example.com"))).rejects.toMatchObject({ code: "EMAIL_TAKEN" });
  });
  it("blocks repeated guessing for one email", async () => {
    const guess = () => logIn(t.db, { email: "guess@example.com", password: "nope" }).catch((e) => e.code);
    for (let i = 0; i < 10; i++) expect(await guess()).toBe("WRONG_LOGIN");
    expect(await guess()).toBe("RATE_LIMITED");
  });
  it("doesn't let a stranger's wrong guesses lock the owner out", async () => {
    await signUp(t.db, person("owner@example.com"));
    const from = (address: string, password: string) =>
      logIn(t.db, { email: "owner@example.com", password }, new Date(), address).then(() => "IN", (e) => e.code);
    for (let i = 0; i < 11; i++) await from("203.0.113.9", "nope");
    expect(await from("203.0.113.9", "correct horse")).toBe("RATE_LIMITED");
    expect(await from("198.51.100.7", "correct horse")).toBe("IN");
    // A correct login clears that address's count, so logging in often never locks anyone out.
    for (let i = 0; i < 12; i++) expect(await from("198.51.100.7", "correct horse")).toBe("IN");
  });
  it("refuses allergies it can't check, unknown cities and places outside the city", async () => {
    const refused = { code: "INVALID_INPUT" };
    await expect(signUp(t.db, { ...person("a@example.com"), allergens: ["kiwi"] })).rejects.toMatchObject(refused);
    await expect(signUp(t.db, { ...person("a@example.com"), city: "Jaipur" })).rejects.toMatchObject(refused);
    await expect(signUp(t.db, { ...person("a@example.com"), location: { lat: 19, lng: 72.8 } })).rejects.toMatchObject(refused);
    expect(await t.db.select().from(users).where(eq(users.email, "a@example.com"))).toHaveLength(0);
  });
});

describe("tokens", () => {
  it("stop working after log out, after they expire, and when made up", async () => {
    const { token, expiresAt } = await createTestUser(t.db, { diet: "jain", city: "Pune", allergens: [], budget: 500 });
    expect((await userFromToken(t.db, token))?.diet).toBe("jain");
    expect(await userFromToken(t.db, token, expiresAt)).toBeNull();
    await revokeToken(t.db, token);
    expect(await userFromToken(t.db, token)).toBeNull();
    expect(await userFromToken(t.db, "twg_made_up")).toBeNull();
  });
  it("keeps each sort of token in its own place", async () => {
    const { token: session } = await signUp(t.db, person("kinds@example.com"));
    const { token: assistant } = await createTestUser(t.db, { diet: "veg", city: "Pune" });
    expect(await userFromToken(t.db, session, new Date(), "session")).not.toBeNull();
    expect(await userFromToken(t.db, session, new Date(), "mcp")).toBeNull();
    expect(await userFromToken(t.db, assistant, new Date(), "mcp")).not.toBeNull();
    expect(await userFromToken(t.db, assistant, new Date(), "session")).toBeNull();
  });
  it("gives a test token even when part of the profile can't be used, and says which part", async () => {
    const odd = await createTestUser(t.db, { diet: "Vegetarian", allergens: "peanuts, sesame", city: "bangalore", budget: "450.75" });
    expect(odd.user).toMatchObject({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 450 });
    expect(odd.warnings.join(" ")).toContain("sesame");
    const zero = await createTestUser(t.db, { diet: "veg", allergens: null, city: "Pune", budget: 0 });
    expect(zero.user.budget).toBeNull();
    expect(zero.warnings).toHaveLength(1);
    expect((await createTestUser(t.db, { diet: "veg", city: "Pune" })).warnings).toEqual([]);
  });
  it("makes a fresh test user each time, and accepts all four contract diets", async () => {
    const ids = await Promise.all(["veg", "jain", "eggetarian", "nonveg"].map(async (diet) =>
      (await createTestUser(t.db, { diet, allergens: ["peanut"], city: "Delhi", budget: 500 })).user.id));
    expect(new Set(ids).size).toBe(4);
  });
});

describe("profile and limits", () => {
  it("asks for a new address when the city changes, and moves the map location", async () => {
    const { user } = await createTestUser(t.db, { diet: "veg", city: "Pune" });
    await expect(updateProfile(t.db, user.id, { city: "Delhi" })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const moved = await updateProfile(t.db, user.id, { city: "Delhi", address: "Connaught Place" });
    expect(moved).toMatchObject({ city: "Delhi", diet: "veg", lat: 28.6139 });
  });
  it("starts counting again after the time window", async () => {
    const start = new Date("2026-12-22T10:00:00Z");
    const limit = { max: 2, windowSeconds: 60 };
    await countUse(t.db, "k", limit, start);
    await countUse(t.db, "k", limit, start);
    await expect(countUse(t.db, "k", limit, start)).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await countUse(t.db, "k", limit, new Date(start.getTime() + 60_000));
  });
});
