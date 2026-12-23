import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { refuseUnknownArguments, renameArguments } from "@/mcp/arguments";
import { tools } from "@/mcp/tools";
import { requireUser, respond } from "@/server/http";
import { searchRestaurants } from "@/services/catalogue";

const NUMBERS = ["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice"];

/** Example: /api/restaurants?query=biryani&veg_only=true&max_price=300 */
export async function GET(request: NextRequest) {
  return respond(async () => {
    const user = await requireUser(request);
    // The same forgiving names as the MCP tool: ?veg=1 and ?rating=4 work, and another city is refused, not ignored.
    const search = tools.find((tool) => tool.name === "search_restaurants")!;
    const given = renameArguments(search, Object.fromEntries(request.nextUrl.searchParams));
    refuseUnknownArguments(search, user, given);
    const filters = Object.fromEntries(Object.entries(given).map(([name, value]) => [
      name, NUMBERS.includes(name) ? Number(value) : name === "veg_only" ? /^(true|1|yes)$/i.test(String(value)) : value,
    ]));
    return searchRestaurants(getDb(), user, filters);
  });
}
