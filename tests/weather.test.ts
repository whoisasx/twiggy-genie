import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildContext } from "@/genie/context";
import { createTestUser } from "@/services/accounts";
import { describeWeather, forgetWeather, getWeather } from "@/services/weather";
import { testDatabase } from "./helpers";

const answer = (current: object) => (async () => new Response(JSON.stringify({ current }))) as unknown as typeof fetch;

describe("weather", () => {
  beforeEach(forgetWeather);

  it("reads rain first, then heat and cold", () => {
    expect(describeWeather(24.4, 1.2, 61)).toMatchObject({ kind: "rain", temp_c: 24, label: "Raining, 24°C" });
    expect(describeWeather(35, 0, 0)).toMatchObject({ kind: "hot", label: "Hot, 35°C" });
    expect(describeWeather(14, 0, 3)).toMatchObject({ kind: "cold", label: "Chilly, 14°C" });
    expect(describeWeather(26, 0, 1)).toMatchObject({ kind: "pleasant", idea: null });
    expect(describeWeather(26, 0, 95).kind).toBe("rain"); // A thunderstorm with no rain measured yet.
  });

  it("sends only the city centre, and asks once per city while the answer is fresh", async () => {
    const asked: string[] = [];
    const ask = (async (url: string) => { asked.push(url); return new Response(JSON.stringify({ current: { temperature_2m: 33, precipitation: 0, weather_code: 0 } })); }) as unknown as typeof fetch;
    expect((await getWeather("Delhi", ask, 0))?.kind).toBe("hot");
    expect((await getWeather("Delhi", ask, 60_000))?.kind).toBe("hot");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBe("https://api.open-meteo.com/v1/forecast?latitude=28.6139&longitude=77.209&current=temperature_2m,precipitation,weather_code");
    await getWeather("Delhi", ask, 21 * 60_000);
    expect(asked).toHaveLength(2);
  });

  it("is null, never an error, when the service is down, slow or answers nonsense", async () => {
    expect(await getWeather("Pune", (async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBeNull();
    forgetWeather();
    expect(await getWeather("Pune", (async () => new Response("no", { status: 503 })) as unknown as typeof fetch)).toBeNull();
    forgetWeather();
    expect(await getWeather("Pune", answer({}))).toBeNull();
  });
});

describe("weather in Genie's context", () => {
  let t: Awaited<ReturnType<typeof testDatabase>>;
  beforeAll(async () => { t = await testDatabase(); });
  afterAll(() => t.close());

  it("is there when known and left out when not", async () => {
    const { user } = await createTestUser(t.db, { diet: "veg", allergens: [], city: "Mumbai" });
    expect(JSON.parse(await buildContext(t.db, user)).weather_now).toBeUndefined();
    expect(JSON.parse(await buildContext(t.db, user, new Date(), describeWeather(23, 2, 63))).weather_now).toBe("Raining, 23°C");
  });
});
