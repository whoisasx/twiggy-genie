import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { searchRestaurants } from "@/services/catalogue";

const NUMBERS = ["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice"];

/** Example: /api/restaurants?query=biryani&veg_only=true&max_price=300 */
export async function GET(request: NextRequest) {
  return respond(async () => {
    const user = await requireUser(request);
    const filters = Object.fromEntries([...request.nextUrl.searchParams].map(([name, value]) => [
      name, NUMBERS.includes(name) ? Number(value) : name === "veg_only" ? value === "true" : value,
    ]));
    return searchRestaurants(getDb(), user, filters);
  });
}
