export type ErrorCode =
  | "INVALID_INPUT" | "UNAUTHENTICATED" | "WRONG_LOGIN" | "EMAIL_TAKEN" | "RATE_LIMITED" | "NOT_FOUND"
  | "BLOCKED" | "OTHER_RESTAURANT_IN_CART" | "EMPTY_CART" | "NOT_CANCELLABLE"
  | "CONFIRMATION_INVALID" | "APPROVAL_REQUIRED" | "CHAT_BUSY" | "CHAT_FULL";

/** An expected problem. The message is safe to show to the user and to the AI. */
/**
 * For the server log. A failed query's message carries the values that were sent with it, which
 * can be an email, an address or a password hash, so only the query and the database's own reason are kept.
 */
export function logError(error: unknown): void {
  const failed = error as { query?: unknown; cause?: { code?: unknown; message?: unknown } };
  if (error instanceof Error && typeof failed.query === "string") {
    console.error(JSON.stringify({ event: "query_failed", code: failed.cause?.code, reason: failed.cause?.message, query: failed.query.slice(0, 300) }));
  } else {
    console.error(error);
  }
}

export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
    this.name = "AppError";
  }
}
