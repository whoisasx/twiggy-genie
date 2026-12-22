import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { cancelOrder } from "@/services/orders";

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => cancelOrder(getDb(), (await requireUser(request)).id, (await params).id));
}
