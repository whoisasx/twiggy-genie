import type { Database } from "@/db/client";
import { createTestUser } from "@/services/accounts";
import dishData from "../../../data/dishes.json";
import restaurantData from "../../../data/restaurants.json";

/** The dataset as plain JSON: the answers are worked out from here, not from the code under test. */
export const RESTAURANTS = restaurantData;
export const DISHES = dishData;
export const CLOSED = ["R013", "R026", "R039", "R052", "R065", "R078", "R091", "R104", "R117"];
export const CITY_NAMES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];

export const menuOf = (restaurantId: string) => DISHES.filter((dish) => dish.restaurant_id === restaurantId);
export const restaurantOf = (id: string) => RESTAURANTS.find((restaurant) => restaurant.id === id)!;

export async function customer(db: Database, profile: Record<string, unknown> = {}) {
  return (await createTestUser(db, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: null, ...profile })).user;
}

const CENTRES: Record<string, [number, number]> = {
  Bengaluru: [12.9716, 77.5946], Mumbai: [19.076, 72.8777], Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867], Chennai: [13.0827, 80.2707], Pune: [18.5204, 73.8567],
};

/** Kilometres by a different formula (flat map, good to well under 1% inside one city). */
export function flatKm(restaurant: { city: string; lat: number; lng: number }, to = CENTRES[restaurant.city]) {
  const x = (restaurant.lng - to[1]) * 111.195 * Math.cos((((restaurant.lat + to[0]) / 2) * Math.PI) / 180);
  return Math.hypot((restaurant.lat - to[0]) * 111.195, x);
}
