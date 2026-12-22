import { readFile } from "node:fs/promises";
import path from "node:path";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ALLERGENS, CITIES, VEG_TYPES } from "../domain/types";
import type { Database } from "./client";
import { dishes, restaurants } from "./schema";

const restaurantRow = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number().min(0).max(5),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});

const dishRow = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  // The dataset README says 1 to 5, but the data also contains 0.
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.int().positive(),
  prep_minutes: z.int().positive(),
  rating: z.number().min(0).max(5),
});

/** Stops on any row we don't understand: a misread allergen would be a safety bug. */
export async function readDataset(folder = path.join(process.cwd(), "data")) {
  const load = async (file: string) => JSON.parse(await readFile(path.join(folder, file), "utf8")) as unknown;
  const [restaurantData, dishData] = await Promise.all([load("restaurants.json"), load("dishes.json")]);
  return { restaurants: z.array(restaurantRow).parse(restaurantData), dishes: z.array(dishRow).parse(dishData) };
}

const BATCH = 500;

/** Adds or updates the catalogue. Safe to run again: it never touches users or orders. */
export async function seed(db: Database) {
  const data = await readDataset();
  await db.transaction(async (tx) => {
    await tx.insert(restaurants).values(data.restaurants.map((r) => ({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, untrustedDescription: r.description,
      lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    }))).onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`, city: sql`excluded.city`, cuisine: sql`excluded.cuisine`,
        untrustedDescription: sql`excluded.untrusted_description`, lat: sql`excluded.lat`, lng: sql`excluded.lng`,
        rating: sql`excluded.rating`, openHours: sql`excluded.open_hours`, isOpen: sql`excluded.is_open`,
        priceBand: sql`excluded.price_band`,
      },
    });
    for (let start = 0; start < data.dishes.length; start += BATCH) {
      await tx.insert(dishes).values(data.dishes.slice(start, start + BATCH).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level, allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      }))).onConflictDoUpdate({
        target: dishes.id,
        set: {
          restaurantId: sql`excluded.restaurant_id`, name: sql`excluded.name`, vegType: sql`excluded.veg_type`,
          jainFriendly: sql`excluded.jain_friendly`, spiceLevel: sql`excluded.spice_level`,
          allergens: sql`excluded.allergens`, price: sql`excluded.price`, prepMinutes: sql`excluded.prep_minutes`,
          rating: sql`excluded.rating`,
        },
      });
    }
  });
  return { restaurants: data.restaurants.length, dishes: data.dishes.length };
}
