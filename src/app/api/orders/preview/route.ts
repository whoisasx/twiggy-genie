import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { previewOrder } from "@/services/orders";

export async function POST(request: NextRequest) {
  return respond(async () => previewOrder(getDb(), (await requireUser(request)).id));
}
