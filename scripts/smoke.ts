/**
 * Walks through one real order over HTTP. Usage: npm run smoke -- http://localhost:3000
 * It creates a few test users in whichever database that site uses.
 */
import assert from "node:assert/strict";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");

async function call(method: string, path: string, options: { token?: string; cookie?: string; origin?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = {};
  if (options.token) headers.authorization = `Bearer ${options.token}`;
  if (options.cookie) headers.cookie = options.cookie;
  if (options.origin) headers.origin = options.origin;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(base + path, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  return { status: response.status, json: await response.json(), cookie: response.headers.get("set-cookie") };
}

async function main() {
  const step = (text: string) => console.log(`ok  ${text}`);
  const newToken = async (body: unknown) => (await call("POST", "/api/eval/token", { body })).json.token as string;

  assert.equal((await call("GET", "/api/cart")).status, 401);
  const odd = await call("POST", "/api/eval/token", { body: { diet: "veg", allergens: ["kiwi"], city: "Pune" } });
  assert.equal(odd.status, 200);
  assert.match(odd.json.warnings[0], /kiwi/);
  step("refuses visitors without a login, and warns about allergies it can't check");

  const token = await newToken({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
  const search = await call("GET", "/api/restaurants?max_price=300&min_spice=2", { token });
  const restaurant = search.json.restaurants[0];
  const dish = restaurant.matching_dishes[0];
  step(`search found ${search.json.total_restaurants} restaurants`);

  const menu = await call("GET", `/api/restaurants/${restaurant.id}/menu`, { token });
  assert.equal(menu.json.dishes.length, 25);
  const blocked = menu.json.dishes.find((d: { allowed: boolean }) => !d.allowed);
  if (blocked) assert.equal((await call("POST", "/api/cart", { token, body: { dish_id: blocked.id } })).status, 422);
  step(blocked ? `refused ${blocked.name}: ${blocked.blocked_reasons[0]}` : "menu has no blocked dishes");

  await call("POST", "/api/cart", { token, body: { dish_id: dish.id } });
  assert.equal((await call("POST", "/api/orders", { token, body: { confirmation_id: "made_up" } })).status, 409);
  const preview = await call("POST", "/api/orders/preview", { token });
  const body = { confirmation_id: preview.json.confirmation_id };
  const stranger = await newToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 });
  assert.equal((await call("POST", "/api/orders", { token: stranger, body })).status, 409);
  const order = await call("POST", "/api/orders", { token, body });
  assert.equal(order.json.status, "PLACED");
  assert.equal((await call("POST", "/api/orders", { token, body })).status, 409);
  step(`ordered ${dish.name} for ₹${order.json.total}, once only`);

  const path = `/api/orders/${order.json.order_id}`;
  assert.equal((await call("GET", path, { token: stranger })).status, 404);
  assert.equal((await call("POST", `${path}/cancel`, { token })).json.status, "CANCELLED");
  step("another user can't see the order; the owner can cancel it");

  const account = { email: `smoke-${crypto.randomUUID()}@example.com`, password: crypto.randomUUID() };
  const signup = await call("POST", "/api/auth/signup", { body: { ...account, diet: "jain", allergens: [], city: "Mumbai", address: "Marine Drive" } });
  assert.match(signup.cookie ?? "", /HttpOnly/i);
  const cookie = signup.cookie!.split(";")[0];
  assert.equal((await call("GET", "/api/profile", { cookie })).json.diet, "jain");
  assert.equal((await call("PATCH", "/api/profile", { cookie, origin: "https://evil.example", body: { diet: "nonveg" } })).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { body: { ...account, password: "wrong" } })).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { body: account })).status, 200);
  await call("POST", "/api/auth/logout", { cookie });
  assert.equal((await call("GET", "/api/profile", { cookie })).status, 401);
  step("sign up, log in and log out work, and other websites can't use the login");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
