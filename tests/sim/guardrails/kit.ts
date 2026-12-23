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

/** The original CSV files, read without any of the app's code: the independent truth. */
function csv(file: string): Record<string, string>[] {
  const text = readFileSync(path.resolve("../dataset/twiggy_genie_v1", file), "utf8").replace(/^\uFEFF/, "").trim();
  const [head, ...rows] = text.split(/\r?\n/).map((line) =>
    [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2] ?? "").replace(/""/g, '"')));
  return rows.map((row) => Object.fromEntries(head.map((name, i) => [name, row[i]])));
}
export const truth = {
  restaurants: csv("restaurants.csv"),
  dishes: csv("dishes.csv").map((d) => ({
    id: d.id, restaurant: d.restaurant_id, name: d.name, veg: d.veg_type, jain: d.jain_friendly === "True",
    allergens: d.allergens ? d.allergens.split(";") : [], price: Number(d.price),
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
