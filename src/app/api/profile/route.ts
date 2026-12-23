import type { NextRequest } from "next/server";
import { getDb } from "@/db/client";
import { readJson, requireLoggedInUser, requireUser, respond } from "@/server/http";
import { publicProfile, updateProfile } from "@/services/accounts";

export async function GET(request: NextRequest) {
  return respond(async () => publicProfile(await requireUser(request)));
}

export async function PATCH(request: NextRequest) {
  return respond(async () => {
    const user = await requireLoggedInUser(request);
    return publicProfile(await updateProfile(getDb(), user.id, await readJson(request)));
  });
}
