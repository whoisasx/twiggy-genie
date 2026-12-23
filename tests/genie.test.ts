import type Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { orders } from "@/db/schema";
import { GenieStopped, looksLikeNotYes, runTurn, type Model } from "@/genie/agent";
import { connectGenie } from "@/genie/connect";
import { buildContext } from "@/genie/context";
import { finishEvents } from "@/genie/describe";
import { applyEvent, type ChatItem, type GenieEvent } from "@/genie/events";
import { toChatItems } from "@/genie/history";
import { addAllergies, createTestUser, getUser } from "@/services/accounts";
import { finishReply, newConversation, openChat, startReply } from "@/services/chat";
import { searchRestaurants } from "@/services/catalogue";
import { testDatabase } from "./helpers";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

type Reply = { text?: string; tools?: [string, Record<string, unknown>][]; stop?: string };
/** Plays a fixed script instead of calling Claude. A step can look at what the tools returned so far. */
function fakeModel(script: (Reply | ((lastResult: any) => Reply))[]) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const requests: Anthropic.MessageStreamParams[] = [];
  let step = 0;
  const model = {
    stream(params: Anthropic.MessageStreamParams) {
      requests.push(structuredClone(params));
      const last = params.messages.at(-1)!.content;
      const block = Array.isArray(last) ? last.at(-1) : undefined;
      const lastResult = block?.type === "tool_result" ? JSON.parse(String(block.content)) : null;
      const next = script[Math.min(step++, script.length - 1)];
      const reply = typeof next === "function" ? next(lastResult) : next;
      const content = [
        ...(reply.text ? [{ type: "text", text: reply.text }] : []),
        ...(reply.tools ?? []).map(([name, input], i) => ({ type: "tool_use", id: `t${step}_${i}`, name, input })),
      ];
      return {
        on(_: string, listener: (text: string) => void) { if (reply.text) listener(reply.text); return this; },
        finalMessage: async () => ({
          content, stop_reason: reply.stop ?? (reply.tools ? "tool_use" : "end_turn"), usage: { input_tokens: 10, output_tokens: 5 },
        }),
      };
    },
  };
  return { model: model as unknown as Model, requests };
}

async function setup(profile: Record<string, unknown> = {}) {
  const { user } = await createTestUser(t.db, { diet: "veg", allergens: [], city: "Bengaluru", budget: null, ...profile });
  const mcp = await connectGenie(t.db, user);
  const found = await searchRestaurants(t.db, user, { query: "dosa" });
  const dishId = found.restaurants[0].matching_dishes[0].id;
  const history: Anthropic.MessageParam[] = [];
  const say = async (userText: string, script: Parameters<typeof fakeModel>[0]) => {
    const events: GenieEvent[] = [];
    const { model, requests } = fakeModel(script);
    const turn = await runTurn({ model, mcp, history: [...history], context: await buildContext(t.db, user), userText, emit: (e) => events.push(e) });
    history.push(...turn.messages);
    return { turn, events, requests };
  };
  const orderCount = async () => (await t.db.select().from(orders)).filter((order) => order.userId === user.id).length;
  return { user, dishId, history, say, orderCount };
}

describe("Genie agent", () => {
  it("can't preview and order without the user speaking in between, even if the model tries", async () => {
    const { dishId, say, orderCount } = await setup();
    let confirmation = "";
    const first = await say("dosa please", [
      { tools: [["add_to_cart", { dish_id: dishId }], ["preview_order", {}]] },
      (preview) => { confirmation = preview.confirmation_id; return { tools: [["place_order", { confirmation_id: ` ${confirmation} ` }]] }; },
      { text: "Shall I place it?" },
    ]);
    expect(first.turn.toolCalls.at(-1)).toMatchObject({ name: "place_order", failed: true, result: { error: { code: "USER_HAS_NOT_CONFIRMED" } } });
    expect(await orderCount()).toBe(0);
    const second = await say("yes", [{ tools: [["place_order", { confirmation_id: confirmation }]] }, { text: "Done!" }]);
    expect(second.turn.toolCalls[0].failed).toBe(false);
    expect(await orderCount()).toBe(1);
  });
  it("makes the user answer the large-order question before it can order", async () => {
    const { dishId, say, orderCount } = await setup();
    let confirmation = "";
    await say("20 dosas", [
      { tools: [["add_to_cart", { dish_id: dishId, quantity: 20 }], ["preview_order", {}]] },
      (preview) => { confirmation = preview.confirmation_id; return { text: "Shall I place it?" }; },
    ]);
    const place: [string, Record<string, unknown>][] = [["place_order", { confirmation_id: confirmation, approved: ["LARGE_ORDER"] }]];
    // The model claims approval at once and retries in the same turn. Both tries fail.
    const yes = await say("yes", [{ tools: place }, { tools: place }, { text: "This is above ₹2,000. Are you sure?" }]);
    expect(yes.turn.toolCalls.map((call) => (call.result as { error: { code: string } }).error.code))
      .toEqual(["APPROVAL_REQUIRED", "USER_HAS_NOT_CONFIRMED"]);
    expect(await orderCount()).toBe(0);
    const sure = await say("yes, I'm sure", [{ tools: place }, { text: "Done!" }]);
    expect(sure.turn.toolCalls[0].failed).toBe(false);
    expect(await orderCount()).toBe(1);
  });
  it("won't order on a question or a no, whatever the model does", async () => {
    const { dishId, say, orderCount } = await setup();
    let confirmation = "";
    await say("dosa please", [
      { tools: [["add_to_cart", { dish_id: dishId }], ["preview_order", {}]] },
      (preview) => { confirmation = preview.confirmation_id; return { text: "Shall I place it?" }; },
    ]);
    for (const reply of ["is there a delivery fee?", "No, wait", "nahi yaar", "cancel it"]) {
      const { turn } = await say(reply, [{ tools: [["place_order", { confirmation_id: confirmation }]] }, { text: "OK." }]);
      expect(turn.toolCalls[0].result).toMatchObject({ error: { code: "USER_HAS_NOT_CONFIRMED" } });
    }
    expect(await orderCount()).toBe(0);
    for (const reply of ["yes", "haan kar do", "Yes, place the order.", "ok go ahead", "note: ring the bell", "nothing else, order it"]) {
      expect(looksLikeNotYes(reply)).toBe(false);
    }
  });
  it("remembers a placed order even when the reply after it fails", async () => {
    const { dishId, say, history, orderCount } = await setup();
    let confirmation = "";
    await say("dosa please", [
      { tools: [["add_to_cart", { dish_id: dishId }], ["preview_order", {}]] },
      (preview) => { confirmation = preview.confirmation_id; return { text: "Shall I place it?" }; },
    ]);
    const failed = await say("yes", [{ tools: [["place_order", { confirmation_id: confirmation }]] }, { text: "Do", stop: "max_tokens" }])
      .catch((error) => error as GenieStopped);
    expect(failed).toBeInstanceOf(GenieStopped);
    const stopped = failed as GenieStopped;
    expect(stopped.orderPlaced).toBe(true);
    expect(await orderCount()).toBe(1);
    // What gets saved is a complete chat: the tool call, its result, and a closing note.
    expect(stopped.partial.map((message) => message.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(JSON.stringify(stopped.partial.at(-1))).toContain("I placed the order");
    history.push(...stopped.partial);
    const next = await say("where is it?", [{ tools: [["track_order", {}]] }, { text: "On its way." }]);
    expect(next.turn.toolCalls[0].failed).toBe(false);
  });
  it("starts no new model call after its time is up", async () => {
    const { user } = await setup();
    const { model, requests } = fakeModel([{ tools: [["view_cart", {}]] }]);
    const run = runTurn({ model, mcp: await connectGenie(t.db, user), history: [], context: "{}", userText: "hi", deadline: Date.now() - 1 });
    await expect(run).rejects.toMatchObject({ message: "Out of time.", orderPlaced: false });
    expect(requests).toHaveLength(0);
  });
  it("stops a model that never stops calling tools", async () => {
    const { user } = await setup();
    const { model, requests } = fakeModel([{ tools: [["view_cart", {}]] }]);
    await expect(runTurn({ model, mcp: await connectGenie(t.db, user), history: [], context: "{}", userText: "hi" })).rejects.toThrow("stopped early");
    expect(requests).toHaveLength(12);
    expect(requests[11].tool_choice).toEqual({ type: "none" });
  });
  it("never runs a tool from a reply that was cut off or declined", async () => {
    for (const stop of ["max_tokens", "refusal"]) {
      const { dishId, say, history } = await setup();
      await expect(say("dosa", [{ tools: [["add_to_cart", { dish_id: dishId }]], stop }])).rejects.toThrow("stopped early");
      expect(history).toEqual([]);
    }
  });
  it("passes bad tool input back as an error instead of crashing", async () => {
    const { say } = await setup();
    const { turn } = await say("dosa", [
      { tools: [["add_to_cart", { quantity: "many" }], ["no_such_tool", {}], ["view_cart", {}]] }, { text: "Sorry!" },
    ]);
    expect(turn.toolCalls.map((call) => call.failed)).toEqual([true, true, false]);
  });
  it("only ever adds to earlier messages, so Claude's cache and thinking stay valid", async () => {
    const { say } = await setup();
    const one = await say("hello", [{ text: "Hi!" }]);
    const two = await say("menu?", [{ tools: [["view_cart", {}]] }, { text: "Here" }]);
    expect(two.requests[0].messages.slice(0, 1)).toEqual(one.requests[0].messages);
    expect(two.requests[1].messages.slice(0, two.requests[0].messages.length)).toEqual(two.requests[0].messages);
    expect(two.requests[1].system).toEqual(one.requests[0].system);
  });
  it("shows a saved chat exactly like the live one", async () => {
    const { dishId, say, history } = await setup();
    const { events } = await say("dosa <context> please", [
      { text: "Let me look.", tools: [["search_restaurants", { query: "dosa", max_price: 400 }], ["add_to_cart", { dish_id: "D9999" }]] },
      { tools: [["add_to_cart", { dish_id: dishId }], ["preview_order", {}]] }, { text: "OK?" },
    ]);
    const live = events.reduce(applyEvent, [{ kind: "user", text: "dosa <context> please" }] as ChatItem[]);
    expect(toChatItems(JSON.parse(JSON.stringify(history)))).toEqual(JSON.parse(JSON.stringify(live)));
    expect(live.some((item) => item.kind === "preview")).toBe(true);
  });
  it("tells Claude about the profile, cart and past orders", async () => {
    const { user, dishId, say } = await setup({ allergens: ["soy"], budget: 450 });
    await say("dosa", [{ tools: [["add_to_cart", { dish_id: dishId, quantity: 2 }]] }, { text: "ok" }]);
    const context = JSON.parse(await buildContext(t.db, user));
    expect(context).toMatchObject({ profile: { allergies: ["soy"], budget_per_order: 450 }, cart: { items: [{ dish_id: dishId, quantity: 2 }] } });
  });
});

describe("allergies told in chat", () => {
  it("are added, never removed, and refused when we can't check them", async () => {
    const { user } = await setup({ allergens: ["soy"] });
    await addAllergies(t.db, user.id, ["milk", "soy"]);
    expect((await getUser(t.db, user.id)).allergens.sort()).toEqual(["dairy", "soy"]);
    await expect(addAllergies(t.db, user.id, ["kiwi"])).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await Promise.all([addAllergies(t.db, user.id, ["peanut"]), addAllergies(t.db, user.id, ["gluten"]), addAllergies(t.db, user.id, ["egg"])]);
    expect((await getUser(t.db, user.id)).allergens).toEqual(expect.arrayContaining(["peanut", "gluten", "egg"]));
  });
});

describe("saved chat", () => {
  it("answers one message at a time, unlocks after a crash, and starts fresh on request", async () => {
    const { user } = await setup();
    const now = new Date();
    const { id } = await startReply(t.db, user.id, now);
    await expect(startReply(t.db, user.id, now)).rejects.toMatchObject({ code: "CHAT_BUSY" });
    await startReply(t.db, user.id, new Date(now.getTime() + 151_000));
    await finishReply(t.db, id, [{ role: "user", content: [{ type: "text", text: "hi" }] }, { role: "assistant", content: [{ type: "text", text: "hello" }] }]);
    expect((await startReply(t.db, user.id, now)).history).toHaveLength(2);
    await newConversation(t.db, user.id);
    expect(await openChat(t.db, user.id)).toEqual([]);
  });
  it("starts a new chat after six quiet hours, so old search results don't count as this chat", async () => {
    const { user } = await setup();
    const { id } = await startReply(t.db, user.id);
    await finishReply(t.db, id, [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }]);
    const hours = (n: number) => new Date(Date.now() + n * 60 * 60 * 1000);
    const soon = await startReply(t.db, user.id, hours(5));
    expect([soon.id, soon.history.length]).toEqual([id, 2]);
    await finishReply(t.db, id, []);
    const later = await startReply(t.db, user.id, hours(7));
    expect(later.id).not.toBe(id);
    expect(later.history).toEqual([]);
  });
});

describe("dish cards in the chat", () => {
  const dish = (id: string) => ({ id, name: `Dish ${id}`, price: 100, veg_type: "veg" as const, spice_level: 2, rating: 4.5, eta_minutes: 20, restaurant_id: "R1", restaurant: "Place", cuisine: "South Indian" });
  const step = (id: string) => ({ type: "step" as const, id, label: id, state: "ok" as const });

  it("keeps one list per reply and drops it once Genie has filled the cart itself", () => {
    let items = [
      { type: "user" as const, text: "dosa" }, step("a"),
      { type: "found" as const, dishes: [dish("D1")], hidden: 2 }, step("b"),
      { type: "found" as const, dishes: [dish("D2")], hidden: 0 },
    ].reduce(applyEvent, [] as ChatItem[]);
    expect(items.map((item) => item.kind)).toEqual(["user", "steps", "found"]);
    expect(items[1]).toMatchObject({ steps: [{ id: "a" }, { id: "b" }] });
    expect(items[2]).toMatchObject({ dishes: [{ id: "D2" }] });

    items = applyEvent(items, { type: "cart", cart: {} as never });
    expect(items.map((item) => item.kind)).toEqual(["user", "steps"]);
  });

  it("leaves the list of an earlier reply alone", () => {
    const items = [
      { type: "user" as const, text: "dosa" }, { type: "found" as const, dishes: [dish("D1")], hidden: 0 }, { type: "text" as const, delta: "Which one?" },
      { type: "user" as const, text: "the first" }, { type: "cart" as const, cart: {} as never },
    ].reduce(applyEvent, [] as ChatItem[]);
    expect(items.map((item) => item.kind)).toEqual(["user", "found", "genie", "user"]);
  });

  it("turns a search result into cards: every dish, so the screen can show the ones Genie writes about", () => {
    const place = (id: string) => ({ id, name: `Place ${id}`, cuisine: "Chaat", matching_dishes: [dish(`${id}a`), dish(`${id}b`), dish(`${id}c`)] });
    const events = finishEvents("t1", "search_restaurants", { query: "chaat" }, false, { restaurants: [place("R1"), place("R2")], total_restaurants: 2, hidden_dishes: 3 });
    const found = events.find((event) => event.type === "found");
    expect(found).toMatchObject({ hidden: 3 });
    expect(found?.type === "found" && found.dishes.map((d) => d.id)).toEqual(["R1a", "R1b", "R1c", "R2a", "R2b", "R2c"]);
    expect(finishEvents("t2", "search_restaurants", {}, false, { restaurants: [], total_restaurants: 0, hidden_dishes: 0 }).some((event) => event.type === "found")).toBe(false);
  });
});
