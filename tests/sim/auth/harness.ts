import { NextRequest } from "next/server";
import type { Database } from "@/db/client";
import { testDatabase } from "../../helpers";

/**
 * Runs the real route handlers against an in-memory Postgres. Only the edges are replaced:
 * the database connection, and the two Next.js functions that need a running server.
 * vi.mock only works inside a test file, so each test file repeats the same three vi.mock lines.
 */
export const state = {
  db: null as unknown,
  set: [] as { name: string; value: string; options: Record<string, unknown> }[],
  deleted: [] as string[],
  incoming: new Map<string, string>(),
};

export const fakeCookies = async () => ({
  get: (name: string) => (state.incoming.has(name) ? { name, value: state.incoming.get(name)! } : undefined),
  set: (name: string, value: string, options: Record<string, unknown>) => { state.set.push({ name, value, options }); },
  delete: (name: string) => { state.deleted.push(name); },
});

export async function start() {
  const t = await testDatabase();
  state.db = t.db;
  return { db: t.db as unknown as Database, close: t.close };
}

export interface Send { bearer?: string; cookie?: string; origin?: string; body?: unknown; raw?: string; type?: string; ip?: string }

export const HOST = "twiggy.test";

export function req(method: string, path: string, options: Send = {}) {
  const headers = new Headers({ host: HOST, "x-forwarded-for": options.ip ?? "198.51.100.1" });
  if (options.bearer) headers.set("authorization", `Bearer ${options.bearer}`);
  if (options.cookie) headers.set("cookie", `twiggy_session=${options.cookie}`);
  if (options.origin) headers.set("origin", options.origin);
  const body = options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  if (body !== undefined) headers.set("content-type", options.type ?? "application/json");
  state.incoming = new Map(options.cookie ? [["twiggy_session", options.cookie]] : []);
  return new NextRequest(`https://${HOST}${path}`, { method, headers, body });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });

export async function read(response: Response) {
  const text = await response.text();
  let json: Record<string, unknown> & { error?: { code: string; message: string } } = {};
  try { json = JSON.parse(text); } catch { /* A stream or an empty body. */ }
  return { status: response.status, json, text, headers: response.headers };
}

/** One JSON-RPC tool call to the real /mcp route. */
export async function mcpCall(post: (request: Request) => Promise<Response>, token: string | undefined, name: string, args: Record<string, unknown> = {}) {
  const request = req("POST", "/mcp", { bearer: token, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } } });
  request.headers.set("accept", "application/json, text/event-stream");
  const { status, json } = await read(await post(request));
  const result = json.result as { isError?: boolean; content: { text: string }[] } | undefined;
  let data: Record<string, unknown> & { error?: { code: string; reason?: string } } = {};
  try { data = JSON.parse(result?.content[0].text ?? "{}"); } catch { data = { error: { code: "SCHEMA" } }; }
  return { status, failed: result?.isError === true, data };
}

export const plainPerson = (email: string) => ({
  email, password: "correct horse", diet: "nonveg", allergens: [], city: "Bengaluru", address: "12 MG Road", budget: 5000,
});
