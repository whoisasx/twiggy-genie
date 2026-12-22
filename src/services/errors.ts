export type ErrorCode =
  | "INVALID_INPUT" | "UNAUTHENTICATED" | "WRONG_LOGIN" | "EMAIL_TAKEN" | "RATE_LIMITED" | "NOT_FOUND"
  | "BLOCKED" | "OTHER_RESTAURANT_IN_CART" | "EMPTY_CART" | "NOT_CANCELLABLE"
  | "CONFIRMATION_INVALID" | "APPROVAL_REQUIRED" | "CHAT_BUSY" | "CHAT_FULL";

/** An expected problem. The message is safe to show to the user and to the AI. */
export class AppError extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: Record<string, unknown> = {}) {
    super(message);
    this.name = "AppError";
  }
}
