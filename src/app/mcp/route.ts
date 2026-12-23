import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb } from "@/db/client";
import { renameArguments } from "@/mcp/arguments";
import { createMcpServer } from "@/mcp/server";
import { tools } from "@/mcp/tools";
import { bearerToken, respond } from "@/server/http";
import { userFromToken } from "@/services/accounts";
import { AppError } from "@/services/errors";
import { countUse } from "@/services/rate-limit";

/** Any website may call this, because it accepts only a bearer token and never a cookie. */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
  "access-control-expose-headers": "www-authenticate, mcp-session-id",
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, headers });
}

const MAX_BODY = 100_000;

/**
 * Two kindnesses to clients we have never met, done before the MCP library sees the request:
 * scripts that send "Accept: application/json" or nothing get an answer instead of a 406,
 * and guessed argument names such as "qty" are renamed to the real ones.
 */
async function prepared(request: Request): Promise<Request> {
  const headers = new Headers(request.headers);
  const accept = headers.get("accept") ?? "";
  if (!accept.includes("text/event-stream")) headers.set("accept", "application/json, text/event-stream");
  let body = await request.text();
  if (body.length <= MAX_BODY) {
    try {
      const message = JSON.parse(body);
      const fix = (one: { method?: string; params?: { name?: string; arguments?: unknown } }) => {
        const tool = one?.method === "tools/call" ? tools.find((candidate) => candidate.name === one.params?.name) : undefined;
        const given = one?.params?.arguments;
        if (tool && given && typeof given === "object" && !Array.isArray(given)) {
          one.params!.arguments = renameArguments(tool, given as Record<string, unknown>);
        }
      };
      if (Array.isArray(message)) message.forEach(fix); else fix(message);
      body = JSON.stringify(message);
    } catch {
      // Not JSON: the MCP library answers with the proper error.
    }
  }
  headers.delete("content-length");
  return new Request(request.url, { method: "POST", headers, body });
}

/** Remote MCP over Streamable HTTP. Nothing is kept in memory, so any copy of the app can answer. */
export async function POST(request: Request) {
  return withCors(await respond(async () => {
    const db = getDb();
    const user = await userFromToken(db, bearerToken(request), new Date(), "mcp");
    if (!user) {
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Send a valid token: Authorization: Bearer <token>" } },
        { status: 401, headers: { "www-authenticate": 'Bearer realm="twiggy", error="invalid_token"' } },
      );
    }
    try {
      await countUse(db, `mcp:${user.id}`, { max: 300, windowSeconds: 60 });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "RATE_LIMITED") throw error;
      // In the shape MCP clients expect, with the standard header that says when to come back.
      const wait = Number(error.details?.retry_after_seconds ?? 60);
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32029, message: `Too many requests. Try again in ${wait} seconds.` } },
        { status: 429, headers: { "retry-after": String(wait) } },
      );
    }
    const server = createMcpServer(db, user, { log: true });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, maxRequestBodySize: MAX_BODY });
    try {
      await server.connect(transport);
      return await transport.handleRequest(await prepared(request));
    } finally {
      await server.close();
    }
  }));
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
