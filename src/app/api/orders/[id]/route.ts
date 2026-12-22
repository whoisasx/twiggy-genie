import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { trackOrder } from "@/services/orders";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => trackOrder(getDb(), (await requireUser(request)).id, (await params).id));
}
