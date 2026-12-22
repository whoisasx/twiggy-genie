import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { readJson, requireUser, respond } from "@/server/http";
import { addToCart, updateCart, viewCart } from "@/services/cart";

export async function GET(request: NextRequest) {
  return respond(async () => viewCart(getDb(), (await requireUser(request)).id));
}

/** Adds to what is already there. */
export async function POST(request: NextRequest) {
  return respond(async () => {
    const user = await requireUser(request);
    return addToCart(getDb(), user.id, await readJson(request));
  });
}

/** Sets an exact quantity. 0 removes the dish. */
export async function PATCH(request: NextRequest) {
  return respond(async () => {
    const user = await requireUser(request);
    return updateCart(getDb(), user.id, await readJson(request));
  });
}
