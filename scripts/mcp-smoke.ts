/**
 * Connects to the live MCP server the way an outside assistant would, and orders once.
 * Usage: npm run smoke:mcp -- http://localhost:3000   (creates one test user there)
 */
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");

async function main() {
  const post = (path: string, headers: Record<string, string>, body: unknown) =>
    fetch(base + path, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });

  const ping = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  for (const headers of [{}, { authorization: "Bearer wrong" }]) {
    const response = await post("/mcp", headers as Record<string, string>, ping);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate") ?? "", /^Bearer/);
  }
  console.log("ok  refuses a missing or wrong token");

  const { token } = await (await post("/api/eval/token", {}, { diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 })).json();
  assert.equal((await post("/mcp", { cookie: `twiggy_session=${token}` }, ping)).status, 401);
  console.log("ok  ignores cookies");

  const client = new Client({ name: "smoke", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  const { tools } = await client.listTools();
  console.log(`ok  connected; ${tools.length} tools: ${tools.map((tool) => tool.name).join(", ")}`);

  const times: number[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const start = performance.now();
    const result = await client.callTool({ name, arguments: args });
    times.push(performance.now() - start);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { failed: result.isError === true, data: result.structuredContent as any };
  };

  const search = await call("search_restaurants", { max_price: 300, min_spice: 2, max_eta_minutes: 60 });
  const dish = search.data.restaurants[0].matching_dishes[0];
  await call("add_to_cart", { dish_id: dish.id });
  assert.ok((await call("place_order", { confirmation_id: "made_up" })).failed);
  const preview = await call("preview_order");
  const order = await call("place_order", { confirmation_id: preview.data.confirmation_id });
  assert.equal(order.data.status, "PLACED");
  assert.ok((await call("place_order", { confirmation_id: preview.data.confirmation_id })).failed);
  assert.equal((await call("track_order")).data.order_id, order.data.order_id);
  assert.equal((await call("cancel_order", { order_id: order.data.order_id })).data.status, "CANCELLED");
  await client.close();
  times.sort((a, b) => a - b);
  console.log(`ok  ordered ${dish.name} once and cancelled it; typical call ${Math.round(times[times.length >> 1])} ms, slowest ${Math.round(times.at(-1)!)} ms`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
