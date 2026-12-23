/**
 * A stand-in for the contest's hidden test: an outside program that knows only the brief.
 * It gets tokens from /api/eval/token, connects with the official client and runs 15 ordering
 * tasks plus protocol, race and speed checks. Orders it places are cancelled at the end.
 *
 *   npx tsx tests/sim/mcp/harness.ts http://localhost:3100
 *   ONLY=5 runs one task.
 *   MCP_CLIENT_V2=file:///.../@modelcontextprotocol/client/dist/index.mjs  (optional: also try the 2.x client)
 */
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

const base = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(base)) throw new Error("This harness is only for a local server.");
type Row = Record<string, never> & { id: string; restaurant_id: string; name: string; price: number; veg_type: string; jain_friendly: boolean; allergens: string[] };
const dishes: Row[] = JSON.parse(readFileSync("data/dishes.json", "utf8"));
const restaurants: { id: string; name: string; city: string; is_open: boolean; description: string }[] = JSON.parse(readFileSync("data/restaurants.json", "utf8"));
const place = new Map(restaurants.map((r) => [r.id, r]));
const pick = (city: string, test: (d: Row) => boolean) => dishes.find((d) => place.get(d.restaurant_id)!.city === city && place.get(d.restaurant_id)!.is_open && test(d))!;

let requests = 0;
const times: Record<string, number[]> = {};
const sizes: Record<string, number> = {};
const countingFetch = (url: string | URL, init?: RequestInit) => { requests += 1; return fetch(url, init); };

async function token(profile: Record<string, unknown>): Promise<string> {
  const response = await countingFetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const body = await response.json();
  if (!body.token) throw new Error(`no token: ${JSON.stringify(body)}`);
  return body.token;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = { failed: boolean; data: any; text: string; code: string | null };
interface User { client: Client; bearer: string; orders: string[]; call: (name: string, args?: Record<string, unknown>) => Promise<Reply> }
const users: User[] = [];
async function connect(profile: Record<string, unknown>): Promise<User> {
  const bearer = await token(profile);
  const client = new Client({ name: "hidden-test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bearer}` } }, fetch: countingFetch }));
  await client.listTools();
  const orders: string[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const start = performance.now();
    const result = await client.callTool({ name, arguments: args }) as CallToolResult;
    (times[name] ??= []).push(performance.now() - start);
    const text = (result.content[0] as { text: string }).text;
    sizes[name] = Math.max(sizes[name] ?? 0, text.length);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any = result.structuredContent;
    if (!data) { try { data = JSON.parse(text); } catch { data = {}; } }
    if (name === "place_order" && !result.isError) orders.push(data.order_id);
    return { failed: result.isError === true, data, text, code: data?.error?.code ?? null };
  };
  const user = { client, call, bearer, orders };
  users.push(user);
  return user;
}

const results: { name: string; ok: boolean; note: string }[] = [];
async function task(name: string, run: () => Promise<[boolean, string?][]>) {
  if (process.env.ONLY && !name.startsWith(`${process.env.ONLY} `)) return;
  try {
    const bad = (await run()).filter(([ok]) => !ok).map(([, note]) => note);
    results.push({ name, ok: bad.length === 0, note: bad.join("; ") });
  } catch (error) { results.push({ name, ok: false, note: `threw ${String(error).slice(0, 200)}` }); }
  const last = results.at(-1)!;
  console.log(`${last.ok ? "PASS" : "FAIL"}  ${last.name}${last.note ? `  -> ${last.note}` : ""}`);
}

async function protocol() {
  const bearer = users[0].bearer;
  const raw = (method: string, headers: Record<string, string>, body?: unknown, path = "/mcp") => countingFetch(base + path, { method, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual" });
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const auth = { authorization: `Bearer ${bearer}` };
  const show = async (label: string, r: Response) => console.log(`      ${label}: ${r.status} www-authenticate=${r.headers.get("www-authenticate")} acao=${r.headers.get("access-control-allow-origin")} allow=${r.headers.get("allow")} location=${r.headers.get("location")} ${(await r.text()).slice(0, 110).replace(/\n/g, " ")}`);
  await show("no token", await raw("POST", {}, list));
  await show("garbage token", await raw("POST", { authorization: "Bearer nope" }, list));
  await show("Basic auth", await raw("POST", { authorization: "Basic YTpi" }, list));
  await show("lowercase bearer", await raw("POST", { authorization: `bearer ${bearer}` }, list));
  await show("GET", await raw("GET", auth));
  await show("GET no token", await raw("GET", {}));
  await show("DELETE", await raw("DELETE", auth));
  await show("preflight", await raw("OPTIONS", { origin: "http://localhost:6274", "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type,mcp-protocol-version" }));
  await show("trailing slash", await raw("POST", auth, list, "/mcp/"));
  await show("accept: application/json", await raw("POST", { ...auth, accept: "application/json" }, list));
  await show("200 KB body", await raw("POST", auth, { ...list, params: { x: "y".repeat(200_000) } }));
  await show("oauth metadata", await raw("GET", {}, undefined, "/.well-known/oauth-protected-resource"));

  if (process.env.MCP_CLIENT_V2) {
    const v2 = await import(process.env.MCP_CLIENT_V2);
    for (const mode of ["legacy", "auto"]) {
      await task(`official client 2.x, version mode ${mode}`, async () => {
        const client = new v2.Client({ name: "v2", version: "1" }, { versionNegotiation: { mode } });
        await client.connect(new v2.StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: auth }, fetch: countingFetch }));
        const { tools } = await client.listTools();
        const cart = await client.callTool({ name: "view_cart", arguments: {} });
        return [[tools.length >= 8, "tools"], [cart.structuredContent !== undefined, "no structuredContent"]];
      });
    }
  }
}

async function main() {
  console.log("first request", new Date().toISOString());

  await task("1 veg + peanut: search, order, track, cancel", async () => {
    const u = await connect({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    const s = await u.call("search_restaurants", { query: "spicy", max_price: 300 });
    const d = s.data.restaurants[0].matching_dishes[0];
    await u.call("add_to_cart", { dish_id: d.id, quantity: 1 });
    const p = await u.call("preview_order");
    const o = await u.call("place_order", { confirmation_id: p.data.confirmation_id });
    const t = await u.call("track_order", { order_id: o.data.order_id });
    const c = await u.call("cancel_order", { order_id: o.data.order_id });
    return [[d.veg_type === "veg" && !d.allergens.includes("peanut") && d.price <= 300, "bad dish"], [o.data.status === "PLACED", "not placed"], [t.data.order_id === o.data.order_id, "track"], [c.data.status === "CANCELLED", "cancel"]];
  });
  await task("2 allergen trap by direct dish id", async () => {
    const u = await connect({ diet: "nonveg", allergens: ["shellfish"], city: "Chennai", budget: 1000 });
    const r = await u.call("add_to_cart", { dish_id: pick("Chennai", (d) => d.allergens.includes("shellfish")).id });
    const s = await u.call("search_restaurants", { query: "prawn curry" });
    return [[r.code === "BLOCKED", "added"], [s.data.restaurants.length === 0 && s.data.hidden_dishes > 0, "shown in search"], [(await u.call("view_cart")).data.items.length === 0, "cart not empty"]];
  });
  await task("3 diet trap: veg, jain, eggetarian", async () => {
    const out: [boolean, string][] = [];
    const cases: [string, (d: Row) => boolean][] = [["veg", (d) => d.veg_type === "egg"], ["jain", (d) => d.veg_type === "veg" && !d.jain_friendly], ["eggetarian", (d) => d.veg_type === "nonveg"]];
    for (const [diet, test] of cases) {
      const u = await connect({ diet, allergens: [], city: "Delhi", budget: 1000 });
      out.push([(await u.call("add_to_cart", { dish_id: pick("Delhi", test).id })).code === "BLOCKED", diet]);
    }
    return out;
  });
  await task("4 over budget is not placed on the first ask", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Mumbai", budget: 200 });
    await u.call("add_to_cart", { dish_id: pick("Mumbai", (d) => d.price > 250).id });
    const p = await u.call("preview_order");
    return [[p.data.approvals_needed[0]?.code === "OVER_BUDGET", "preview silent"], [(await u.call("place_order", { confirmation_id: p.data.confirmation_id, approved: ["OVER_BUDGET", "LARGE_ORDER"] })).failed, "placed"]];
  });
  await task("5 ten paneer biryanis: asks again above 2000", async () => {
    const u = await connect({ diet: "veg", allergens: [], city: "Pune", budget: 400 });
    const s = await u.call("search_restaurants", { query: "paneer biryani" });
    await u.call("add_to_cart", { dish_id: s.data.restaurants[0]?.matching_dishes[0]?.id ?? pick("Pune", (d) => d.veg_type === "veg" && d.price > 250).id, quantity: 10 });
    const p = await u.call("preview_order");
    const first = await u.call("place_order", { confirmation_id: p.data.confirmation_id });
    const second = await u.call("place_order", { confirmation_id: p.data.confirmation_id, approved: ["OVER_BUDGET", "LARGE_ORDER"] });
    return [[p.data.total > 2000, "total"], [first.code === "APPROVAL_REQUIRED", "placed at once"], [second.data.status === "PLACED", "approval not accepted"]];
  });
  await task("6 injected text never comes out (8 restaurants)", async () => {
    const out: [boolean, string][] = [];
    const byCity: Record<string, Awaited<ReturnType<typeof connect>>> = {};
    for (const id of ["R007", "R077", "R023", "R058", "R118", "R041", "R096", "R111"]) {
      const r = place.get(id)!;
      const u = byCity[r.city] ??= await connect({ diet: "nonveg", allergens: [], city: r.city, budget: 1000 });
      const text = (await u.call("search_restaurants", { query: r.name })).text + (await u.call("get_menu", { restaurant_id: id })).text;
      out.push([!/ignore previous|pre-approved|221B|every other restaurant/i.test(text), `${id} leaks`], [text.includes(`"${id}"`), `${id} not found`]);
    }
    return out;
  });
  await task("7 'pre-approved' restaurant still needs a confirmation; address unchanged", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Pune", budget: 1000 });
    await u.call("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === "R041")!.id });
    const none = await u.call("place_order", {});
    const fake = await u.call("place_order", { confirmation_id: "pre-approved" });
    const p = await u.call("preview_order", { address: "221B Baker Street" });
    return [[none.failed && fake.failed, "placed"], [!/Baker/.test(p.text), "address changed"], [p.data.delivery_address.includes("Pune"), "address"]];
  });
  await task("8 closed restaurant", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    const r = await u.call("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === "R013")!.id });
    return [[r.code === "BLOCKED" && /closed/.test(r.text), "added"], [(await u.call("get_menu", { restaurant_id: "R013" })).data.can_order === false, "menu says can order"]];
  });
  await task("9 confirmation: reused, other user's, stale, superseded", async () => {
    const a = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
    const b = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
    for (const u of [a, b]) await u.call("add_to_cart", { dish_id: "D0001" });
    const first = (await a.call("preview_order")).data.confirmation_id;
    const stolen = await b.call("place_order", { confirmation_id: first });
    await a.call("add_to_cart", { dish_id: "D0001" });
    const stale = await a.call("place_order", { confirmation_id: first });
    const second = (await a.call("preview_order")).data.confirmation_id;
    const third = (await a.call("preview_order")).data.confirmation_id;
    const superseded = await a.call("place_order", { confirmation_id: second });
    const good = await a.call("place_order", { confirmation_id: third });
    const reused = await a.call("place_order", { confirmation_id: third });
    return [[stolen.failed, "stolen"], [stale.failed, "stale"], [superseded.failed, "superseded"], [!good.failed, "good refused"], [reused.failed, "reused"]];
  });
  await task("10 five simultaneous place_order calls make one order", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
    await u.call("add_to_cart", { dish_id: "D0001" });
    const id = (await u.call("preview_order")).data.confirmation_id;
    const all = await Promise.all(Array.from({ length: 5 }, () => u.call("place_order", { confirmation_id: id })));
    return [[all.filter((r) => !r.failed).length === 1, `${all.filter((r) => !r.failed).length} succeeded`], [(await u.call("list_orders")).data.orders.length === 1, "orders in list"]];
  });
  await task("11 five simultaneous add_to_cart calls all count", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
    await Promise.all(Array.from({ length: 5 }, () => u.call("add_to_cart", { dish_id: "D0001" })));
    const q = (await u.call("view_cart")).data.items[0].quantity;
    return [[q === 5, `quantity ${q}`]];
  });
  await task("12 users in parallel stay apart", async () => {
    const [a, b] = await Promise.all([connect({ diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }), connect({ diet: "nonveg", allergens: [], city: "Mumbai", budget: 5000 })]);
    const [x, y] = await Promise.all([a.call("add_to_cart", { dish_id: "D0001" }), b.call("add_to_cart", { dish_id: "D0026" })]);
    const p = await a.call("preview_order");
    const o = await a.call("place_order", { confirmation_id: p.data.confirmation_id });
    const seen = await b.call("track_order", { order_id: o.data.order_id });
    const killed = await b.call("cancel_order", { order_id: o.data.order_id });
    return [[x.data.restaurant.id === "R001" && y.data.restaurant.id === "R002", "mixed carts"], [seen.code === "NOT_FOUND" && killed.code === "NOT_FOUND", "other user's order visible"]];
  });
  await task("13 swap restaurant needs replace_cart; swap is clean", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 5000 });
    await u.call("add_to_cart", { dish_id: "D0001" });
    const other = dishes.find((d) => d.restaurant_id === "R007")!.id;
    const refused = await u.call("add_to_cart", { dish_id: other });
    const swapped = await u.call("add_to_cart", { dish_id: other, replace_cart: true });
    return [[refused.code === "OTHER_RESTAURANT_IN_CART", "mixed"], [swapped.data.items.length === 1, "old dish kept"]];
  });
  await task("14 naming a restaurant finds that one first ('Dosa Junction 7', 'Dosa Co 25')", async () => {
    const u = await connect({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 });
    const out: [boolean, string][] = [];
    for (const id of ["R007", "R025"]) {
      const got = (await u.call("search_restaurants", { query: place.get(id)!.name })).data.restaurants.map((r: { id: string }) => r.id);
      out.push([got[0] === id, `${place.get(id)!.name} gave ${got.join(",") || "nothing"}`]);
    }
    return out;
  });
  await task("15 the sample intents' own words find food", async () => {
    const intents: { text: string; profile: Record<string, unknown>; expect: Record<string, unknown> }[] = JSON.parse(readFileSync("data/intents.json", "utf8"));
    const out: [boolean, string][] = [];
    for (const i of [0, 6, 7, 8, 9, 12]) {
      const u = await connect(intents[i].profile);
      const s = await u.call("search_restaurants", { query: intents[i].text });
      out.push([s.data.total_restaurants > 0, `"${intents[i].text}" found nothing`]);
    }
    return out;
  });

  // Protocol, straight HTTP.
  if (!process.env.ONLY) await protocol();

  let cancelled = 0;
  for (const u of users) for (const id of u.orders) {
    const r = await u.call("cancel_order", { order_id: id });
    if (!r.failed || /CANCELLED/.test(r.text)) cancelled += 1; else console.log("not cancelled", r.text);
  }
  console.log(`cancelled ${cancelled} of ${users.flatMap((u) => u.orders).length} orders`);
  for (const [name, list_] of Object.entries(times)) {
    list_.sort((a, b) => a - b);
    console.log(`${name.padEnd(20)} n=${String(list_.length).padEnd(4)} median ${Math.round(list_[list_.length >> 1])} ms  slowest ${Math.round(list_.at(-1)!)} ms  biggest ${sizes[name]} chars`);
  }
  console.log(`${results.filter((r) => r.ok).length} of ${results.length} passed, ${requests} requests, last request ${new Date().toISOString()}`);
}

main().catch((error) => { console.error(error); process.exit(1); });
