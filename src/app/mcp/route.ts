import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb } from "@/db/client";
import { createMcpServer } from "@/mcp/server";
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
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true, maxRequestBodySize: 100_000 });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  }));
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
