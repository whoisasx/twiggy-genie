import { CITY_CENTRES } from "../domain/eta";
import type { City } from "../domain/types";

/** The weather in the user's city, in the few words Genie and the first screen need. */
export interface Weather {
  kind: "rain" | "hot" | "cold" | "pleasant";
  temp_c: number;
  /** For Genie and for the line under the greeting, for example "Raining, 23°C". */
  label: string;
  /** A starter idea that fits, or null when the weather calls for nothing special. */
  idea: string | null;
}

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);

/** Open-Meteo's numbers, read as a diner would: rain first, then heat or cold. */
export function describeWeather(tempC: number, rainMm: number, code: number): Weather {
  const temp_c = Math.round(tempC);
  if (rainMm > 0.1 || RAIN_CODES.has(code)) return { kind: "rain", temp_c, label: `Raining, ${temp_c}°C`, idea: "Baarish ho rahi hai: something hot and fried" };
  if (temp_c >= 32) return { kind: "hot", temp_c, label: `Hot, ${temp_c}°C`, idea: "Garmi hai: something light and cool" };
  if (temp_c <= 18) return { kind: "cold", temp_c, label: `Chilly, ${temp_c}°C`, idea: "Thand hai: something hot and spicy" };
  return { kind: "pleasant", temp_c, label: `Pleasant, ${temp_c}°C`, idea: null };
}

const KEEP_MINUTES = 20;
const kept = new Map<City, { until: number; weather: Weather | null }>();

/**
 * Asks Open-Meteo, a free weather service that needs no key. Only the city centre is sent, never the
 * user's address or anything about them. Weather is a nicety: if the service is slow or down, the answer
 * is null and everything else carries on. Each city is asked at most once in 20 minutes.
 */
export async function getWeather(city: City, ask: typeof fetch = fetch, now = Date.now()): Promise<Weather | null> {
  const saved = kept.get(city);
  if (saved && saved.until > now) return saved.weather;
  let weather: Weather | null = null;
  try {
    const { lat, lng } = CITY_CENTRES[city];
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,precipitation,weather_code`;
    const response = await ask(url, { signal: AbortSignal.timeout(1500) });
    const current = response.ok ? (await response.json() as { current?: { temperature_2m?: number; precipitation?: number; weather_code?: number } }).current : undefined;
    if (typeof current?.temperature_2m === "number") weather = describeWeather(current.temperature_2m, current.precipitation ?? 0, current.weather_code ?? 0);
  } catch {
    weather = null;
  }
  // A failure is kept for a shorter time, so one slow answer doesn't switch weather off for 20 minutes.
  kept.set(city, { until: now + (weather ? KEEP_MINUTES : 2) * 60_000, weather });
  return weather;
}

/** For tests. */
export const forgetWeather = () => kept.clear();
