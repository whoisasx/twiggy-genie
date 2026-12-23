import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as demoRoute from "@/app/api/auth/demo/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as logoutRoute from "@/app/api/auth/logout/route";
import * as signupRoute from "@/app/api/auth/signup/route";
import * as tokenRoute from "@/app/api/eval/token/route";
import * as profileRoute from "@/app/api/profile/route";
import type { Database } from "@/db/client";
import { accessTokens, users } from "@/db/schema";
import { SESSION_COOKIE, sessionCookie } from "@/server/http";
import { hashPassword, passwordMatches } from "@/services/passwords";
import { plainPerson, read, req, start, state } from "./harness";

vi.mock("@/db/client", async () => { const { state } = await import("./harness"); return { getDb: () => state.db }; });
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/headers", async () => ({ cookies: (await import("./harness")).fakeCookies }));

let db: Database;
let close: () => Promise<void>;
beforeAll(async () => { ({ db, close } = await start()); });
afterAll(() => close());
beforeEach(() => { state.set = []; state.deleted = []; });

const signup = async (body: unknown, ip?: string) => read(await signupRoute.POST(req("POST", "/api/auth/signup", { body, ip })));
const login = async (body: unknown, ip?: string) => read(await loginRoute.POST(req("POST", "/api/auth/login", { body, ip })));

describe("passwords", () => {
  it("are salted scrypt hashes at the OWASP minimum or above", async () => {
    const [a, b] = await Promise.all([hashPassword("same password"), hashPassword("same password")]);
    expect(a).not.toBe(b);
    const [name, N, r, p, salt] = a.split("$");
    expect(name).toBe("scrypt");
    expect(Number(N) * Number(r) * 128).toBeGreaterThanOrEqual(32 * 1024 * 1024);
    expect(Number(p)).toBeGreaterThanOrEqual(3);
    expect(Buffer.from(salt, "base64url")).toHaveLength(16);
    expect([await passwordMatches("same password", a), await passwordMatches("other", a)]).toEqual([true, false]);
  });
});

describe("the session cookie", () => {
  it("is httpOnly, SameSite=Lax, dated, and Secure in production", async () => {
    const { status, text } = await signup(plainPerson("cookie@example.com"));
    expect(status).toBe(200);
    expect(text).not.toMatch(/scrypt|twg_|password/i);
    const [cookie] = state.set;
    expect(cookie).toMatchObject({ name: SESSION_COOKIE, options: { httpOnly: true, sameSite: "lax", path: "/" } });
    const [row] = await db.select({ expiresAt: accessTokens.expiresAt }).from(accessTokens)
      .innerJoin(users, eq(users.id, accessTokens.userId)).where(eq(users.email, "cookie@example.com"));
    expect(cookie.options.expires).toEqual(row.expiresAt);
    vi.stubEnv("NODE_ENV", "production");
    expect(sessionCookie(new Date()).secure).toBe(true);
    vi.unstubAllEnvs();
  });
  it("stops working on the server after log out, not only in the browser", async () => {
    await signup(plainPerson("out@example.com"));
    const cookie = state.set[0].value;
    expect((await profileRoute.GET(req("GET", "/api/profile", { cookie }))).status).toBe(200);
    req("POST", "/api/auth/logout", { cookie });
    await logoutRoute.POST(new Request("http://localhost/api/auth/logout", { method: "POST" }));
    expect((await profileRoute.GET(req("GET", "/api/profile", { cookie }))).status).toBe(401);
  });
});

describe("log in", () => {
  it("answers the same for an unknown email and a wrong password, and slows guessing", async () => {
    await signup(plainPerson("victim@example.com"));
    const wrong = await login({ email: "victim@example.com", password: "nope nope" }, "203.0.113.1");
    const unknown = await login({ email: "nobody@example.com", password: "nope nope" }, "203.0.113.1");
    expect([wrong.status, wrong.text]).toEqual([401, unknown.text]);
    for (let i = 0; i < 9; i++) await login({ email: "victim@example.com", password: "nope nope" }, "203.0.113.1");
    expect((await login({ email: "victim@example.com", password: "correct horse" }, "203.0.113.1")).status).toBe(429);
    expect((await login({ email: "victim@example.com", password: "correct horse" }, "203.0.113.2")).status).toBe(200);
  });
  it("is not fooled by SQL, objects, arrays or missing fields", async () => {
    for (const body of [{}, [], null, "x", { email: { $ne: null }, password: { $ne: null } }, { email: "' or 1=1 --", password: "x" }, { email: ["a@b.co"], password: "x" }]) {
      expect((await login(body, "203.0.113.3")).status).toBe(400);
    }
    expect((await read(await loginRoute.POST(req("POST", "/api/auth/login", { raw: "{broken" })))).status).toBe(400);
  });
});

describe("sign up", () => {
  it("refuses bad fields with 400 and never makes a half account", async () => {
    const bad: Record<string, unknown>[] = [
      { email: "not-an-email" }, { password: "short" }, { password: "x".repeat(129) }, { diet: "keto" }, { city: "Paris" }, { address: "" },
      { address: "x".repeat(301) }, { budget: 0 }, { budget: -5 }, { budget: 1.5 }, { budget: 1e9 }, { budget: "500" }, { allergens: ["kiwi"] },
      { allergens: "peanut" }, { location: { lat: 999, lng: 0 } },
    ];
    let ip = 0;
    for (const change of bad) {
      const { status } = await signup({ ...plainPerson("bad@example.com"), ...change }, `203.0.113.${100 + ip++}`);
      expect([JSON.stringify(change).slice(0, 40), status]).toEqual([JSON.stringify(change).slice(0, 40), 400]);
    }
    expect(await db.select().from(users).where(eq(users.email, "bad@example.com"))).toHaveLength(0);
  });
  it("can't set columns the form doesn't have", async () => {
    await signup({ ...plainPerson("mass@example.com"), id: "00000000-0000-4000-8000-000000000001", passwordHash: "x", createdAt: "2000-01-01" });
    const [user] = await db.select().from(users).where(eq(users.email, "mass@example.com"));
    expect(user.id).not.toBe("00000000-0000-4000-8000-000000000001");
    expect(user.passwordHash).toMatch(/^scrypt\$/);
  });
  it("makes one account when the same email arrives five times at once", async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => signup(plainPerson("race@example.com"), "203.0.113.50")));
    expect(all.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
  });
});

describe("demo and test users", () => {
  it("gives each visitor their own demo account, and limits how many", async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await demoRoute.POST(req("POST", "/api/auth/demo", { ip: "203.0.113.60" }))).status);
    expect(codes).toEqual([...Array(10).fill(200), 429]);
    expect(new Set(state.set.map((cookie) => cookie.value)).size).toBe(10);
  });
  it("answers bad test-token requests with a clear 400", async () => {
    for (const body of [{}, [], { diet: "veg" }, { diet: "x", city: "Pune" }, { diet: "veg", city: "Pune", budget: "lots" }]) {
      const { status, json } = await read(await tokenRoute.POST(req("POST", "/api/eval/token", { body })));
      expect([status, json.error?.code]).toEqual([400, "INVALID_INPUT"]);
    }
  });
});
