import type { City } from "./types";

export interface Point {
  lat: number;
  lng: number;
}

/** Used until the user gives an exact address, for example for automated test users. */
export const CITY_CENTRES: Record<City, Point> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const EARTH_RADIUS_KM = 6371;
/** Roads are longer than a straight line. */
const ROAD_FACTOR = 1.3;
const RIDER_KM_PER_HOUR = 25;

/** Straight-line distance over the Earth's surface (haversine formula). */
export function distanceKm(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Whole minutes, rounded up so we never promise too early. */
export function travelMinutes(from: Point, to: Point): number {
  return Math.max(1, Math.ceil(((distanceKm(from, to) * ROAD_FACTOR) / RIDER_KM_PER_HOUR) * 60));
}

/** Dishes cook at the same time, so the slowest one decides. */
export function etaMinutes(prepMinutes: number[], from: Point, to: Point): number {
  if (prepMinutes.length === 0) throw new Error("Cannot work out an ETA without dishes.");
  return Math.max(...prepMinutes) + travelMinutes(from, to);
}
