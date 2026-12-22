export const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number] | "CANCELLED";

export interface OrderTiming {
  placedAt: Date;
  cancelledAt: Date | null;
  prepMinutes: number;
  etaMinutes: number;
}

/**
 * The order simulator. Status is worked out from the clock, not changed by a background job,
 * so it stays correct after a restart and on serverless hosting.
 */
export function orderStatus(order: OrderTiming, now: Date, secondsPerMinute: number): OrderStatus {
  if (order.cancelledAt) return "CANCELLED";
  const minutes = (now.getTime() - order.placedAt.getTime()) / 1000 / secondsPerMinute;
  if (minutes >= order.etaMinutes) return "DELIVERED";
  if (minutes >= order.prepMinutes) return "OUT_FOR_DELIVERY";
  if (minutes >= 2) return "PREPARING";
  if (minutes >= 1) return "ACCEPTED";
  return "PLACED";
}

/** Once the rider has left, it is too late to cancel. */
export function canCancel(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}
