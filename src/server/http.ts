import { connection, type NextRequest } from "next/server";
import { getDb } from "../db/client";
import { userFromToken, type User } from "../services/accounts";
import { AppError, type ErrorCode } from "../services/errors";

export const SESSION_COOKIE = "twiggy_session";

const STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400, UNAUTHENTICATED: 401, WRONG_LOGIN: 401, NOT_FOUND: 404, EMAIL_TAKEN: 409,
  OTHER_RESTAURANT_IN_CART: 409, EMPTY_CART: 409, NOT_CANCELLABLE: 409, CONFIRMATION_INVALID: 409,
  APPROVAL_REQUIRED: 409, CHAT_BUSY: 409, CHAT_FULL: 409, BLOCKED: 422, RATE_LIMITED: 429,
};

/** Known problems get a clear message. Anything else is logged here and stays private. */
export async function respond(work: () => Promise<unknown>): Promise<Response> {
  await connection(); // Tells Next.js to run this for each request, never while building.
  try {
    const result = await work();
    return result instanceof Response ? result : Response.json(result);
  } catch (error) {
    if (error instanceof AppError) {
      return Response.json({ error: { code: error.code, message: error.message, ...error.details } }, { status: STATUS[error.code] });
    }
    console.error(error);
    return Response.json({ error: { code: "SERVER_ERROR", message: "Something went wrong. Please try again." } }, { status: 500 });
  }
}

export function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/** Works for the website (cookie) and for scripts (bearer token). */
export async function requireUser(request: NextRequest): Promise<User> {
  const bearer = bearerToken(request);
  if (!bearer && request.method !== "GET") refuseOtherSites(request);
  const user = await userFromToken(getDb(), bearer ?? request.cookies.get(SESSION_COOKIE)?.value);
  if (!user) throw new AppError("UNAUTHENTICATED", "Please log in.");
  return user;
}

/** Browsers attach cookies by themselves, so another website must not be able to use them. */
function refuseOtherSites(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (origin && URL.parse(origin)?.host !== request.headers.get("host")) {
    throw new AppError("UNAUTHENTICATED", "This request came from another website.");
  }
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new AppError("INVALID_INPUT", "The request body must be JSON.");
  }
}

/** Vercel sets this header itself, so visitors can't fake it there. */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

export function sessionCookie(expires: Date) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires } as const;
}
