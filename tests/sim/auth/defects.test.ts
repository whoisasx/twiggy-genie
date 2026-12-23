import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as cartRoute from "@/app/api/cart/route";
import * as demoRoute from "@/app/api/auth/demo/route";
import * as loginRoute from "@/app/api/auth/login/route";
import * as logoutRoute from "@/app/api/auth/logout/route";
import * as signupRoute from "@/app/api/auth/signup/route";
import * as mcpTokenRoute from "@/app/api/mcp-token/route";
import * as profileRoute from "@/app/api/profile/route";
import * as mcpRoute from "@/app/mcp/route";
import type { Database } from "@/db/client";
import { accessTokens, users } from "@/db/schema";
import { signUp, updateProfile } from "@/services/accounts";
import { mcpCall, plainPerson, read, req, start, state } from "./harness";

vi.mock("@/db/client", async () => { const { state } = await import("./harness"); return { getDb: () => state.db }; });
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/headers", async () => ({ cookies: (await import("./harness")).fakeCookies }));

/** Each test states what should happen. A failing test here is a real defect in the app, not in the test. */
let db: Database;
let close: () => Promise<void>;
beforeAll(async () => { ({ db, close } = await start()); });
afterAll(() => close());
beforeEach(() => { state.set = []; state.deleted = []; });

const EVIL = "https://evil.example";

describe("login CSRF: another website must not change who is logged in", () => {
  it("log in, sent as the plain-text form any page can submit", async () => {
    await signUp(db, plainPerson("attacker@example.com"));
    // What <form enctype="text/plain"><input name='{"email":...,"x":"' value='"}'> sends.
    const raw = '{"email":"attacker@example.com","password":"correct horse","x":"="}\r\n';
    const { status } = await read(await loginRoute.POST(req("POST", "/api/auth/login", { raw, type: "text/plain", origin: EVIL })));
    expect([status, state.set.length]).toEqual([401, 0]);
  });
  it("the demo button", async () => {
    const { status } = await read(await demoRoute.POST(req("POST", "/api/auth/demo", { origin: EVIL })));
    expect([status, state.set.length]).toEqual([401, 0]);
  });
  it("sign up", async () => {
    const raw = `${JSON.stringify(plainPerson("csrf@example.com")).slice(0, -1)},"x":"="}`;
    const { status } = await read(await signupRoute.POST(req("POST", "/api/auth/signup", { raw, type: "text/plain", origin: EVIL })));
    expect([status, state.set.length]).toEqual([401, 0]);
  });
  it("log out", async () => {
    const run = logoutRoute.POST as (request: Request) => Promise<Response>;
    await run(req("POST", "/api/auth/logout", { origin: EVIL }));
    expect(state.deleted).toEqual([]);
  });
});

describe("a NUL character in the input is bad input, not a server error", () => {
  let session: string;
  beforeAll(async () => { ({ token: session } = await signUp(db, plainPerson("nul@example.com"))); });
  it("in the sign-up address", async () => {
    const body = { ...plainPerson("nul2@example.com"), address: "12 MG\u0000 Road" };
    expect((await signupRoute.POST(req("POST", "/api/auth/signup", { body }))).status).toBe(400);
  });
  it("in the profile address", async () => {
    expect((await profileRoute.PATCH(req("PATCH", "/api/profile", { cookie: session, body: { address: "a\u0000bcd" } }))).status).toBe(400);
  });
  it("in a dish id", async () => {
    expect((await cartRoute.POST(req("POST", "/api/cart", { cookie: session, body: { dish_id: "D0001\u0000" } }))).status).toBeLessThan(500);
  });
});

describe("other", () => {
  it("an assistant token doesn't reveal the owner's email (docs: it never opens the profile)", async () => {
    const { token } = await signUp(db, plainPerson("private@example.com"));
    const made = await read(await mcpTokenRoute.POST(req("POST", "/api/mcp-token", { cookie: token })));
    const { text } = await read(await profileRoute.GET(req("GET", "/api/profile", { bearer: made.json.token as string })));
    expect(text).not.toContain("private@example.com");
  });
  it("the shop API has a request limit like /mcp has", async () => {
    const { token } = await signUp(db, plainPerson("fast@example.com"));
    const made = await read(await mcpTokenRoute.POST(req("POST", "/api/mcp-token", { cookie: token })));
    const bearer = made.json.token as string;
    const codes = new Set<number>();
    for (let i = 0; i < 301; i++) codes.add((await mcpCall(mcpRoute.POST, bearer, "view_cart")).status);
    expect(codes.has(429)).toBe(true); // /mcp is limited, but the same token carries on here:
    for (let i = 0; i < 320; i++) codes.add((await cartRoute.GET(req("GET", "/api/cart", { bearer }))).status === 429 ? 1 : 0);
    expect(codes.has(1)).toBe(true);
  });
  it("saving the same address again keeps the exact map location", async () => {
    const spot = { lat: 12.99, lng: 77.7 };
    const { user } = await signUp(db, { ...plainPerson("spot@example.com"), location: spot });
    const saved = await updateProfile(db, user.id, { address: user.address, budget: 600 }); // What the profile form sends.
    expect(saved).toMatchObject(spot);
  });
  it("refuses a password of only spaces", async () => {
    await expect(signUp(db, { ...plainPerson("spaces@example.com"), password: "        " })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
  it("answers that carry a token must not be stored by caches", async () => {
    const { token } = await signUp(db, plainPerson("cache@example.com"));
    const made = await mcpTokenRoute.POST(req("POST", "/api/mcp-token", { cookie: token }));
    expect(made.headers.get("cache-control")).toContain("no-store");
  });
  it("logging in cleans up the user's expired sessions", async () => {
    const { user } = await signUp(db, plainPerson("old@example.com"), new Date("2025-01-01"));
    await loginRoute.POST(req("POST", "/api/auth/login", { body: { email: "old@example.com", password: "correct horse" }, ip: "203.0.113.9" }));
    expect(await db.select().from(accessTokens).where(eq(accessTokens.userId, user.id))).toHaveLength(1);
    expect(await db.select().from(users).where(eq(users.id, user.id))).toHaveLength(1);
  });
});
