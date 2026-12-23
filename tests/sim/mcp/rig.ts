/**
 * Runs the real /mcp and /api/eval/token route handlers over HTTP semantics, against an in-memory
 * Postgres. The official SDK client talks to them through a custom fetch, so status codes, headers,
 * auth and JSON-RPC framing are all exercised without a network or the shared database.
 *
 * A test file must mock "@/db/client" and "next/server" itself (vi.mock is hoisted per file).
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export const MCP_URL = "http://sim.test/mcp";
const TOKEN_URL = "http://sim.test/api/eval/token";

type Handler = (request: Request) => Promise<Response> | Response;

/** Sends a request to whichever handler the route file exports, like Next.js does. */
export async function send(url: string, init: RequestInit = {}): Promise<Response> {
  const route = (new URL(url).pathname === "/mcp"
    ? await import("@/app/mcp/route") : await import("@/app/api/eval/token/route")) as unknown as Record<string, Handler | undefined>;
  const handler = route[init.method ?? "GET"];
  return handler ? handler(new Request(url, init)) : new Response(null, { status: 405 });
}

export async function getToken(profile: Record<string, unknown>): Promise<string> {
  const response = await send(TOKEN_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  const body = await response.json();
  if (!body.token) throw new Error(JSON.stringify(body));
  return body.token;
}

/** One raw JSON-RPC message, for looking at status codes and headers. */
export function rpc(token: string | null, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return send(MCP_URL, {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      "content-type": "application/json", accept: "application/json, text/event-stream",
      ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...headers,
    },
  });
}

/** The official client. It checks each reply against the advertised output schema. */
export async function connect(token: string) {
  const client = new Client({ name: "sim-harness", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (url, init) => send(String(url), init as RequestInit),
  }));
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args }) as CallToolResult;
    const text = (result.content[0] as { text: string }).text;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let data: any = result.structuredContent;
    if (!data) { try { data = JSON.parse(text); } catch { data = null; } }
    return { failed: result.isError === true, data, text, code: data?.error?.code as string | undefined };
  };
  return { client, call };
}
