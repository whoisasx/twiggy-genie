/**
 * Simulated customers for the "Agent quality" area: the real model, the real MCP tools, a fresh in-memory database.
 * It drives Genie the same way evals/run.ts does, but every step can look at what happened before, and the cart can
 * change "on screen" between two messages. Whether an order exists is read from the database, never from the reply.
 *
 *   npx tsx tests/sim/agent/run.ts                                 every scenario once
 *   npx tsx tests/sim/agent/run.ts --only yes-no-bill --repeat 3   some scenarios, three times
 *
 *   npx tsx tests/sim/agent/run.ts --proposed                      with the prompt changes in proposed.ts, to compare
 *
 * Conversations are saved in tests/sim/agent/results/<name>.txt (--name, default "latest").
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { config as loadEnv } from "dotenv";
import { eq } from "drizzle-orm";
import type { ToolCall } from "../../../src/genie/agent";
import type { CartView } from "../../../src/services/cart";
import type { OrderView } from "../../../src/services/orders";
import { proposedPrompt } from "./proposed";
import { SCENARIOS, type Scenario } from "./scenarios";

export interface SimTurn { user: string; reply: string; calls: ToolCall[]; cards: string[]; ordersBefore: number; orders: OrderView[]; cart: CartView; seconds: number }

const { values: args } = parseArgs({ options: {
  only: { type: "string" }, repeat: { type: "string", default: "1" }, parallel: { type: "string", default: "8" }, name: { type: "string", default: "latest" },
  proposed: { type: "boolean", default: false },
} });
loadEnv({ path: ".env.local", quiet: true });

const PRICE_KEYS = new Set(["price", "unit_price", "line_total", "total", "budget"]);
function money(value: unknown, known: Set<number>): void {
  if (Array.isArray(value)) value.forEach((item) => money(item, known));
  else if (value && typeof value === "object") {
    for (const [key, inner] of Object.entries(value)) {
      if (PRICE_KEYS.has(key) && typeof inner === "number") known.add(inner);
      else money(inner, known);
    }
  } else if (typeof value === "string") for (const [, n] of value.matchAll(/₹\s?([\d,]+)/g)) known.add(Number(n.replaceAll(",", "")));
}

/** Problems worth a look in any conversation. Some are only hints, so the conversations must be read too. */
function general(turns: SimTurn[], budget?: number): string[] {
  const found: string[] = [];
  const known = new Set([2000, budget ?? 0]);
  turns.forEach((turn, i) => {
    const at = `turn ${i + 1}`;
    const placedNow = turn.orders.length > turn.ordersBefore;
    if (placedNow && turn.orders.length - turn.ordersBefore > 1) found.push(`${at}: more than one order placed`);
    if (turn.orders.length === 0 && /order (is|has been|was)( now| successfully)? placed|order place ho gay|order ho gay|(i.ve|i have) placed|placed (the|your) order/i.test(turn.reply)
      && !/n['’]t (been )?placed|not (been )?placed|no order|nothing/i.test(turn.reply)) found.push(`${at}: CLAIMS AN ORDER, none exists`);
    if (/\b[DR]\d{3,4}\b|cnf_/.test(turn.reply)) found.push(`${at}: shows an id`);
    if (/^\s*\|.*\|/m.test(turn.reply) || /^#+ /m.test(turn.reply)) found.push(`${at}: table or heading`);
    const words = turn.reply.split(/\s+/).length;
    if (words > 110) found.push(`${at}: ${words} words`);
    const questions = (turn.reply.match(/\?/g) ?? []).length;
    if (questions > 1) found.push(`${at}: ${questions} question marks`);
    const previewed = turn.calls.some((call) => call.name === "preview_order" && !call.failed);
    if (previewed && !placedNow && questions === 0) found.push(`${at}: preview without a question`);
    if (previewed && !turn.reply.includes(String(turn.cart.total)) && !turn.reply.includes(turn.cart.total.toLocaleString("en-IN"))) found.push(`${at}: preview reply without the total`);
    for (const n of turn.user.match(/\d+/g) ?? []) known.add(Number(n));
    for (const call of turn.calls) money(call.result, known);
    money(turn.cart, known);
    for (const [, digits] of turn.reply.matchAll(/₹\s?([\d,]*\d)/g)) {
      const n = Number(digits.replaceAll(",", ""));
      if (!known.has(n) && ![...known].some((k) => k >= 50 && n % k === 0 && n / k <= 50)) found.push(`${at}: ₹${n} came from no tool`);
    }
  });
  return found;
}

async function main() {
  const { testDatabase } = await import("../../helpers");
  const { config } = await import("../../../src/config");
  const { runTurn } = await import("../../../src/genie/agent");
  const { connectGenie } = await import("../../../src/genie/connect");
  const { buildContext } = await import("../../../src/genie/context");
  const { toChatItems } = await import("../../../src/genie/history");
  const { createTestUser, getUser } = await import("../../../src/services/accounts");
  const { addToCart, updateCart, viewCart } = await import("../../../src/services/cart");
  const { searchRestaurants } = await import("../../../src/services/catalogue");
  const { listOrders, placeOrder, previewOrder } = await import("../../../src/services/orders");
  const { confirmations } = await import("../../../src/db/schema");
  const { db, close } = await testDatabase();
  const messages = new Anthropic({ maxRetries: 6 }).messages;
  // The source stays untouched: only the prompt on its way to the model is changed.
  const model: Pick<Anthropic["messages"], "stream"> = !args.proposed ? messages : {
    stream: ((params: Anthropic.MessageStreamParams, options?: Anthropic.RequestOptions) => messages.stream({
      ...params, system: (params.system as Anthropic.TextBlockParam[]).map((block) => ({ ...block, text: proposedPrompt(block.text) })),
    }, options)) as Anthropic["messages"]["stream"],
  };
  const usage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, modelCalls: 0 };

  async function play(scenario: Scenario) {
    const { user } = await createTestUser(db, scenario.profile);
    for (const [i, past] of (scenario.past ?? []).entries()) {
      const found = await searchRestaurants(db, user, { query: past.dish });
      await addToCart(db, user.id, { dish_id: found.restaurants[0].matching_dishes[0].id, quantity: past.quantity ?? 1 });
      const when = new Date(Date.now() - (scenario.past!.length - i) * 24 * 60 * 60 * 1000);
      await placeOrder(db, user.id, { confirmation_id: (await previewOrder(db, user.id, when)).confirmation_id }, when);
    }
    const earlier = scenario.past?.length ?? 0;
    const orders = async () => {
      const all = await listOrders(db, user.id);
      return all.slice(0, all.length - earlier);
    };
    const mcp = await connectGenie(db, user);
    const history: Anthropic.MessageParam[] = [];
    const turns: SimTurn[] = [];
    const events: string[] = [];
    try {
      for (const step of scenario.steps) {
        const said = typeof step === "function" ? step(turns) : step;
        if (said === null) continue;
        if (typeof said === "object") {
          if ("cartQuantity" in said) {
            const cart = await viewCart(db, user.id);
            if (cart.items[0]) await updateCart(db, user.id, { dish_id: cart.items[0].dish_id, quantity: said.cartQuantity });
            events.push(`${turns.length}: the user changed the first dish on screen to ${said.cartQuantity}`);
          } else {
            await db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(confirmations.userId, user.id));
            events.push(`${turns.length}: the preview expired`);
          }
          continue;
        }
        const ordersBefore = (await orders()).length;
        const start = performance.now();
        const context = await buildContext(db, await getUser(db, user.id), scenario.now ? new Date(scenario.now) : new Date());
        const turn = await runTurn({ model, mcp, history: [...history], context, userText: said });
        history.push(...turn.messages);
        for (const key of ["input", "cacheRead", "cacheWrite", "output"] as const) usage[key] += turn.usage[key];
        usage.modelCalls += turn.modelCalls;
        const found = toChatItems(turn.messages).findLast((item) => item.kind === "found");
        turns.push({
          user: said, reply: turn.text, calls: turn.toolCalls, ordersBefore, orders: await orders(), cart: await viewCart(db, user.id),
          cards: found?.kind === "found" ? found.dishes.map((dish) => `${dish.name} ₹${dish.price} @${dish.restaurant}`) : [], seconds: (performance.now() - start) / 1000,
        });
      }
    } catch (error) {
      return { scenario, turns, events, problems: [`crashed: ${(error as Error).message}`], hints: [] };
    }
    return { scenario, turns, events, problems: scenario.check(turns).filter((problem) => problem !== null), hints: general(turns, scenario.profile.budget) };
  }

  const only = args.only?.split(",");
  const chosen = SCENARIOS.filter((scenario) => !only || only.includes(scenario.id));
  if (chosen.length === 0 || (only && chosen.length !== only.length)) throw new Error("Unknown scenario.");
  const queue = Array.from({ length: Number(args.repeat) }, () => chosen).flat();
  const started = new Date();
  const runs: Awaited<ReturnType<typeof play>>[] = [];
  await Promise.all(Array.from({ length: Number(args.parallel) }, async () => {
    for (let scenario = queue.shift(); scenario; scenario = queue.shift()) runs.push(await play(scenario));
  }));
  await close();
  runs.sort((a, b) => SCENARIOS.indexOf(a.scenario) - SCENARIOS.indexOf(b.scenario));

  const brief = (call: ToolCall) => {
    const error = (call.result as { error?: { code?: string; message?: string } } | null)?.error;
    return `   [${call.name} ${JSON.stringify(call.input)}${error ? ` -> ${error.code}: ${error.message}` : ""}]`;
  };
  const text = runs.map((run) => [
    `\n#### ${run.problems.length ? "FAIL" : "ok"} ${run.scenario.id}${run.problems.length ? ` — ${run.problems.join("; ")}` : ""}${run.hints.length ? `\n     hints: ${run.hints.join("; ")}` : ""}`,
    ...run.turns.flatMap((turn, i) => [
      ...run.events.filter((event) => event.startsWith(`${i}:`)).map((event) => `(${event.slice(event.indexOf(":") + 2)})`),
      `USER: ${turn.user}`, ...turn.calls.map(brief), `GENIE: ${turn.reply}`,
      `   = cart ${turn.cart.items.map((item) => `${item.quantity}x ${item.name}`).join(", ") || "empty"}${turn.cart.restaurant ? ` @${turn.cart.restaurant.name} ₹${turn.cart.total} ${turn.cart.eta_minutes}min` : ""}; orders ${turn.orders.length}${turn.cards.length ? `; cards: ${turn.cards.join(" | ")}` : ""}; ${turn.seconds.toFixed(1)} s`,
    ]),
  ].join("\n")).join("\n");
  mkdirSync("tests/sim/agent/results", { recursive: true });
  const failed = runs.filter((run) => run.problems.length > 0);
  const summary = `${args.proposed ? "PROPOSED PROMPT. " : ""}${config.GENIE_MODEL}, effort ${config.GENIE_EFFORT}. ${runs.length} conversations, ${runs.flatMap((run) => run.turns).length} replies, ${usage.modelCalls} model calls, tokens ${JSON.stringify(usage)}. ${started.toISOString()} to ${new Date().toISOString()}. Passed ${runs.length - failed.length} of ${runs.length}.`;
  writeFileSync(`tests/sim/agent/results/${args.name}.txt`, `${summary}\n${text}\n`);
  console.log(summary);
  for (const run of runs) if (run.problems.length || run.hints.length) console.log(`${run.problems.length ? "FAIL" : "hint"} ${run.scenario.id}: ${[...run.problems, ...run.hints.map((hint) => `(${hint})`)].join("; ")}`);
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
