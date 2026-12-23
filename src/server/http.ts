import { connection, type NextRequest } from "next/server";
import { getDb } from "../db/client";
import { userFromToken, type User } from "../services/accounts";
import { AppError, logError, type ErrorCode } from "../services/errors";
import { countUse } from "../services/rate-limit";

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
    logError(error);
    return Response.json({ error: { code: "SERVER_ERROR", message: "Something went wrong. Please try again." } }, { status: 500 });
  }
}

export function bearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1] ?? null;
}

/**
 * Works for the website (cookie) and for scripts (bearer token). A cookie must hold a login
 * session. A bearer token may be either sort, so test scripts can use the shop routes.
 */
export async function requireUser(request: NextRequest): Promise<User> {
  const bearer = bearerToken(request);
  if (!bearer && request.method !== "GET") refuseOtherSites(request);
  const user = bearer
    ? await userFromToken(getDb(), bearer)
    : await userFromToken(getDb(), request.cookies.get(SESSION_COOKIE)?.value, new Date(), "session");
  if (!user) throw new AppError("UNAUTHENTICATED", "Please log in.");
  // Scripts get the same limit here as on /mcp, so a token can't hammer the shop routes instead.
  if (bearer) await countUse(getDb(), `api:${user.id}`, { max: 300, windowSeconds: 60 });
  return user;
}

/**
 * For the routes that cost money or change who the user is: the chat, the profile and making
 * an assistant token. Only a logged-in person may use them, never an assistant or test token.
 */
export async function requireLoggedInUser(request: NextRequest): Promise<User> {
  if (request.method !== "GET") refuseOtherSites(request);
  const token = bearerToken(request) ?? request.cookies.get(SESSION_COOKIE)?.value;
  const user = await userFromToken(getDb(), token, new Date(), "session");
  if (!user) throw new AppError("UNAUTHENTICATED", "Please log in.");
  return user;
}

/**
 * Browsers attach cookies by themselves, so another website must not be able to use them.
 * The login routes call this too: otherwise another site could log a visitor into its own account.
 */
export function refuseOtherSites(request: Request) {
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
