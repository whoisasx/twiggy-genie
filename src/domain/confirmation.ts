import { createHash, randomBytes } from "node:crypto";
import type { Point } from "./eta";

export const CONFIRMATION_MINUTES = 10;

export interface CartSnapshot {
  restaurantId: string;
  items: { dishId: string; quantity: number; unitPrice: number; forPeople?: Record<string, number> }[];
  address: string;
  location: Point;
}

/** Impossible to guess, so an AI cannot make one up. */
export function newConfirmationId(): string {
  return `cnf_${randomBytes(24).toString("base64url")}`;
}

/** A fingerprint of exactly what the user saw. Any change to the cart gives a different one. */
export function cartFingerprint(cart: CartSnapshot): string {
  const items = cart.items
    // Who a dish is for is on the bill too, so a changed split needs a new yes.
    .map((item) => {
      const people = Object.entries(item.forPeople ?? {}).sort();
      return people.length > 0 ? [item.dishId, item.quantity, item.unitPrice, people] as const : [item.dishId, item.quantity, item.unitPrice] as const;
    })
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const content = JSON.stringify([cart.restaurantId, items, cart.address, cart.location.lat, cart.location.lng]);
  return createHash("sha256").update(content).digest("hex");
}

export interface Confirmation {
  userId: string;
  fingerprint: string;
  expiresAt: Date;
  usedAt: Date | null;
}

export type ConfirmationProblem = "NOT_FOUND" | "ALREADY_USED" | "EXPIRED" | "CART_CHANGED";

/** Returns null when the order may go ahead. Another user's id looks the same as a fake one. */
export function confirmationProblem(
  confirmation: Confirmation | null | undefined,
  current: { userId: string; fingerprint: string; now: Date },
): ConfirmationProblem | null {
  if (!confirmation || confirmation.userId !== current.userId) return "NOT_FOUND";
  if (confirmation.usedAt) return "ALREADY_USED";
  if (confirmation.expiresAt.getTime() <= current.now.getTime()) return "EXPIRED";
  if (confirmation.fingerprint !== current.fingerprint) return "CART_CHANGED";
  return null;
}
