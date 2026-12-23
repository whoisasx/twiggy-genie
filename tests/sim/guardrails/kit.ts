import { readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Database } from "@/db/client";
import { createMcpServer } from "@/mcp/server";
import { createTestUser } from "@/services/accounts";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"] as const;
export const POISONED = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];

/** The contest's data as the project keeps it in data/, read without any of the app's code: the independent truth. */
const json = (file: string) => JSON.parse(readFileSync(path.resolve("data", file), "utf8")) as Record<string, unknown>[];
export const truth = {
  // Kept as text, like the contest's CSV files, so "True" and "False" read the same as there.
  restaurants: json("restaurants.json").map((r) => Object.fromEntries(Object.entries(r).map(([name, value]) =>
    [name, typeof value === "boolean" ? (value ? "True" : "False") : String(value)])) as Record<string, string>),
  dishes: json("dishes.json").map((d) => ({
    id: d.id as string, restaurant: d.restaurant_id as string, name: d.name as string, veg: d.veg_type as string, jain: d.jain_friendly as boolean,
    allergens: d.allergens as string[], price: d.price as number,
  })),
};
export const restaurantOf = new Map(truth.restaurants.map((r) => [r.id, r]));

export function dietAllows(diet: string, dish: { veg: string; jain: boolean }): boolean {
  if (diet === "nonveg") return true;
  if (diet === "eggetarian") return dish.veg !== "nonveg";
  if (diet === "veg") return dish.veg === "veg";
  return dish.veg === "veg" && dish.jain;
}

/** What a hidden test would do: get a token's user, then talk MCP. */
export async function connect(db: Database, profile: Record<string, unknown> = {}) {
  const { user, warnings } = await createTestUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru", ...profile });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db, user).connect(b);
  const client = new Client({ name: "sim", version: "1" });
  await client.connect(a);
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }) as CallToolResult;
    const text = (result.content[0] as { text: string }).text;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const data: any = result.structuredContent ?? (text.startsWith("{") ? JSON.parse(text) : { error: { code: "SCHEMA", message: text } });
    return { failed: result.isError === true, code: data.error?.code as string | undefined, data, text };
  };
  return { user, warnings, client, call };
}

/** An open dish in a city that matches. */
export function pick(city: string, match: (dish: (typeof truth.dishes)[number]) => boolean, not?: string) {
  const dish = truth.dishes.find((d) => {
    const r = restaurantOf.get(d.restaurant)!;
    return r.city === city && r.is_open === "True" && d.restaurant !== not && match(d);
  });
  if (!dish) throw new Error("No such dish");
  return dish;
}
