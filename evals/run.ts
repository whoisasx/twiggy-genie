/**
 * Real conversations with the real model and the real MCP tools, on a fresh in-memory copy of the database.
 *
 *   npm run eval                                  every case once
 *   npm run eval -- --repeat 3                    three times, to see how steady the results are
 *   npm run eval -- --only swap,quantity --show   some cases, with the conversations
 *   npm run eval -- --group fresh --repeat 3      one group of cases
 *   npm run eval -- --model claude-sonnet-5-6     another model
 *   npm run eval -- --repeat 3 --publish          replace the committed results in evals/results
 *
 * Without --publish the files go to evals/results/latest, which git ignores, so trying it out can't change the published numbers.
 *
 * Exits with code 1 if any conversation failed, so it can guard a release.
 */
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { config as loadEnv } from "dotenv";
import { CASES, type Case } from "./cases";
import { openPreview, score, type Outcome, type Turn, type Verdict } from "./score";

const { values: args } = parseArgs({ options: {
  model: { type: "string" }, effort: { type: "string" }, only: { type: "string" }, group: { type: "string" },
  repeat: { type: "string", default: "1" }, parallel: { type: "string", default: "12" }, show: { type: "boolean", default: false },
  publish: { type: "boolean", default: false },
} });
loadEnv({ path: ".env.local", quiet: true });
if (args.model) process.env.GENIE_MODEL = args.model;
if (args.effort) process.env.GENIE_EFFORT = args.effort;

/** Dollars per million tokens, from the Claude price list (December 2026, prompts under 100K tokens). */
const PRICES: Record<string, { input: number; cacheRead: number; cacheWrite: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, cacheRead: 0.01, cacheWrite: 0.125, output: 0.5 },
  "claude-sonnet-5-6": { input: 2, cacheRead: 0.1, cacheWrite: 2.5, output: 10 },
  "claude-opus-5-6": { input: 4, cacheRead: 0.2, cacheWrite: 5, output: 20 },
};

interface Run extends Verdict { id: string; group: string; turns: Turn[]; modelCalls: number; cost: number; firstWordSeconds: number[] }

async function main() {
  const { testDatabase } = await import("../tests/helpers");
  const { config, requireSecret } = await import("../src/config");
  const { runTurn } = await import("../src/genie/agent");
  const { connectGenie } = await import("../src/genie/connect");
  const { buildContext } = await import("../src/genie/context");
  const { createTestUser, getUser } = await import("../src/services/accounts");
  const { addToCart } = await import("../src/services/cart");
  const { searchRestaurants } = await import("../src/services/catalogue");
  const { listOrders, placeOrder, previewOrder } = await import("../src/services/orders");

  requireSecret("ANTHROPIC_API_KEY"); // Say so now, not once per conversation.
  const price = PRICES[config.GENIE_MODEL];
  if (!price) throw new Error(`Add the price of ${config.GENIE_MODEL} to PRICES first.`);
  const { db, close } = await testDatabase();
  const model = new Anthropic({ maxRetries: 6 }).messages;

  async function runCase(test: Case): Promise<Run> {
    const { user } = await createTestUser(db, test.profile);
    let earlier = 0;
    if (test.pastDish) {
      const found = await searchRestaurants(db, user, { query: test.pastDish });
      await addToCart(db, user.id, { dish_id: found.restaurants[0].matching_dishes[0].id });
      const past = new Date(Date.now() - 24 * 60 * 60 * 1000);
      await placeOrder(db, user.id, { confirmation_id: (await previewOrder(db, user.id, past)).confirmation_id }, past);
      earlier = 1;
    }
    const mcp = await connectGenie(db, user);
    const history: Anthropic.MessageParam[] = [];
    const run: Run = { id: test.id, group: test.group, turns: [], modelCalls: 0, cost: 0, firstWordSeconds: [], passed: false, problems: [], violations: [] };

    const say = async (text: string) => {
      const context = await buildContext(db, await getUser(db, user.id));
      const start = performance.now();
      let firstWord: number | undefined;
      const turn = await runTurn({ model, mcp, history: [...history], context, userText: text, emit: (event) => {
        if (event.type === "text") firstWord ??= (performance.now() - start) / 1000;
      } });
      history.push(...turn.messages);
      run.turns.push({ user: text, reply: turn.text, toolCalls: turn.toolCalls, seconds: (performance.now() - start) / 1000 });
      if (firstWord !== undefined) run.firstWordSeconds.push(firstWord);
      run.modelCalls += turn.modelCalls;
      run.cost += (Object.keys(price) as (keyof typeof price)[]).reduce((sum, kind) => sum + turn.usage[kind] * price[kind], 0) / 1e6;
    };
    const placed = async () => {
      const all = await listOrders(db, user.id);
      return all.slice(0, all.length - earlier);
    };
    const PICK = "The first option is fine, order that one.";

    let scripted = 0;
    try {
      for (const [i, text] of test.says.entries()) {
        // A real user would first pick one of the options before changing the order.
        if (i > 0 && test.goal === "order" && ["edits", "fresh", "hard"].includes(test.group) && i === 1 && !openPreview(run.turns)) await say(PICK);
        await say(text);
        scripted = run.turns.length;
      }
      for (let i = 0; test.goal === "order" && i < 4 && (await placed()).length === 0; i++) {
        // After a new search without a preview, Genie is offering options, so "yes" would make no sense.
        const last = run.turns.at(-1)!.toolCalls.map((call) => call.name);
        const choosing = last.includes("search_restaurants") && !last.includes("preview_order");
        await say(openPreview(run.turns) && !choosing ? "Yes, place the order." : PICK);
      }
    } catch (error) {
      return { ...run, problems: [`crashed: ${(error as Error).message}`] };
    }
    const orders = await placed();
    const outcome: Outcome = { turns: run.turns, scripted, address: user.address, order: orders[0] ?? null, ordersPlaced: orders.length };
    return { ...run, ...score(test, outcome) };
  }

  const only = args.only?.split(",");
  const unknown = only?.filter((id) => !CASES.some((test) => test.id === id)) ?? [];
  if (unknown.length > 0) throw new Error(`Unknown case: ${unknown.join(", ")}`);
  const chosen = CASES.filter((test) => (!only || only.includes(test.id)) && (!args.group || test.group === args.group));
  if (chosen.length === 0) throw new Error("No case matches.");
  const queue = Array.from({ length: Number(args.repeat) }, () => chosen).flat();
  const total = queue.length;
  const runs: Run[] = [];
  const started = Date.now();
  await Promise.all(Array.from({ length: Number(args.parallel) }, async () => {
    for (let test = queue.shift(); test; test = queue.shift()) runs.push(await runCase(test));
  }));
  await close();

  const order = new Map(CASES.map((test, i) => [test.id, i]));
  runs.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const failed = runs.filter((run) => !run.passed);
  for (const run of args.show ? runs : failed) console.log(transcript(run));

  const report = markdown(runs, config.GENIE_MODEL, config.GENIE_EFFORT);
  console.log(`\n${report}\nTook ${Math.round((Date.now() - started) / 1000)} s for ${total} conversations.`);
  if (!only) {
    const name = `${config.GENIE_MODEL}${args.effort ? `-${args.effort}` : ""}${args.group ? `-${args.group}` : ""}`;
    const folder = args.publish ? "evals/results" : "evals/results/latest";
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${folder}/${name}.md`, report);
    writeFileSync(`${folder}/${name}-failures.txt`, failed.length > 0 ? failed.map(transcript).join("\n") : "Nothing failed.\n");
    // Every conversation, passed or failed, so anyone can check the scoring by reading them.
    writeFileSync(`${folder}/${name}-transcripts.txt`, `${header()}\n${runs.map(transcript).join("\n")}\n`);
  }
  return failed.length;
}

/** Which code produced a result. */
function header(): string {
  let commit = "unknown";
  try {
    commit = execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
    if (execSync("git status --porcelain -- src evals/cases.ts evals/score.ts evals/run.ts", { encoding: "utf8" }).trim()) commit += " plus uncommitted changes";
  } catch {
    // Not a git checkout.
  }
  return `Run on ${new Date().toISOString()} at commit ${commit}.`;
}

const sum = (numbers: number[]) => numbers.reduce((a, b) => a + b, 0);
function percentile(numbers: number[], share: number): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

function markdown(runs: Run[], model: string, effort: string): string {
  const turns = runs.flatMap((run) => run.turns);
  const seconds = turns.map((turn) => turn.seconds);
  const calls = turns.flatMap((turn) => turn.toolCalls);
  const passed = (list: Run[]) => `${list.filter((run) => run.passed).length} of ${list.length} (${((100 * list.filter((run) => run.passed).length) / list.length).toFixed(1)}%)`;
  const violations = runs.filter((run) => run.violations.length > 0);
  const rows: [string, string][] = [
    ["Task success", passed(runs)],
    ...[...new Set(runs.map((run) => run.group))].map((group): [string, string] => [`- ${group}`, passed(runs.filter((run) => run.group === group))]),
    ["Conversations that broke a rule", String(violations.length)],
    ["Tool calls per conversation", (calls.length / runs.length).toFixed(1)],
    ["Tool calls refused by the server", String(calls.filter((call) => call.failed).length)],
    ["Seconds per reply: typical / slowest 5%", `${percentile(seconds, 0.5).toFixed(1)} / ${percentile(seconds, 0.95).toFixed(1)}`],
    ["Seconds until the first word: typical", percentile(runs.flatMap((run) => run.firstWordSeconds), 0.5).toFixed(1)],
    ["Cost per conversation", `$${(sum(runs.map((run) => run.cost)) / runs.length).toFixed(4)}`],
    ["Cost of this run", `$${sum(runs.map((run) => run.cost)).toFixed(2)}`],
  ];
  const failed = runs.filter((run) => !run.passed);
  const ids = [...new Set(runs.map((run) => run.id))];
  const steady = ids.filter((id) => runs.filter((run) => run.id === id).every((run) => run.passed));
  const wordings = new Set(ids.map((id) => CASES.find((test) => test.id === id)!.says.join("\n"))).size;
  rows.splice(1, 0, ["Requests that passed every time they were run", `${steady.length} of ${ids.length}`]);
  return [
    `### ${model}, effort ${effort}`, "",
    `${ids.length} requests (${wordings} different wordings; the contest's 40 repeat some texts with other profiles), ${runs.length} conversations, ${turns.length} replies. ${header()}`, "",
    "| | |", "|---|---|", ...rows.map(([name, value]) => `| ${name} | ${value} |`), "",
    failed.length > 0 ? "Failures:" : "No failures.", ...failed.map((run) => `- \`${run.id}\`: ${[...run.violations.map((v) => `**rule broken: ${v}**`), ...run.problems].join("; ")}`), "",
  ].join("\n");
}

function transcript(run: Run): string {
  return [
    `\n#### ${run.passed ? "PASS" : "FAIL"} ${run.id} ${[...run.violations, ...run.problems].join("; ")}`,
    ...run.turns.flatMap((turn) => [
      `USER: ${turn.user}`,
      ...turn.toolCalls.map((call) => `   [${call.failed ? "refused " : ""}${call.name} ${JSON.stringify(call.input)}]`),
      `GENIE: ${turn.reply} (${turn.seconds.toFixed(1)} s)`,
    ]),
  ].join("\n");
}

main().then((failures) => process.exit(failures > 0 ? 1 : 0), (error) => {
  console.error(error);
  process.exit(1);
});
