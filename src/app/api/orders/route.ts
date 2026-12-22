import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { readJson, requireUser, respond } from "@/server/http";
import { listOrders, placeOrder } from "@/services/orders";

export async function GET(request: NextRequest) {
  return respond(async () => ({ orders: await listOrders(getDb(), (await requireUser(request)).id) }));
}

export async function POST(request: NextRequest) {
  return respond(async () => {
    const user = await requireUser(request);
    return placeOrder(getDb(), user.id, await readJson(request));
  });
}
