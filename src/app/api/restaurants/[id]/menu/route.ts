import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { requireUser, respond } from "@/server/http";
import { getMenu } from "@/services/catalogue";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return respond(async () => getMenu(getDb(), await requireUser(request), (await params).id));
}
