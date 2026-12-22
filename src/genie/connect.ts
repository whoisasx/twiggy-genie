import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Database } from "../db/client";
import { createMcpServer } from "../mcp/server";
import type { User } from "../services/accounts";

/** Genie is an MCP client like any other. It talks to the same server, just without the trip over the internet. */
export async function connectGenie(db: Database, user: User): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(db, user).connect(serverSide);
  const client = new Client({ name: "genie", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}
