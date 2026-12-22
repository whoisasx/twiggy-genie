import type { CartView } from "../services/cart";
import type { OrderView } from "../services/orders";

export type Preview = CartView & { confirmation_id: string; expires_at: string };

/** Sent to the browser one by one while Genie works. */
export type GenieEvent =
  | { type: "user"; text: string }
  | { type: "text"; delta: string }
  | { type: "step"; id: string; label: string; state: "running" | "ok" | "failed" }
  | { type: "preview"; preview: Preview }
  | { type: "cart"; cart: CartView }
  | { type: "order"; order: OrderView }
  | { type: "allergens"; allergens: string[] }
  | { type: "error"; message: string }
  | { type: "done" };

export interface Step { id: string; label: string; state: "running" | "ok" | "failed" }

export type ChatItem =
  | { kind: "user"; text: string }
  | { kind: "genie"; text: string }
  | { kind: "steps"; steps: Step[] }
  | { kind: "preview"; preview: Preview }
  | { kind: "order"; order: OrderView }
  | { kind: "error"; text: string };

/** Builds the chat on screen. Used for live replies and for a chat loaded again later, so both look the same. */
export function applyEvent(items: ChatItem[], event: GenieEvent): ChatItem[] {
  const last = items.at(-1);
  switch (event.type) {
    case "user":
      return [...items, { kind: "user", text: event.text }];
    case "text":
      return last?.kind === "genie"
        ? [...items.slice(0, -1), { kind: "genie", text: last.text + event.delta }]
        : [...items, { kind: "genie", text: event.delta }];
    case "step": {
      const step: Step = { id: event.id, label: event.label, state: event.state };
      const known = items.some((item) => item.kind === "steps" && item.steps.some((s) => s.id === event.id));
      if (known) {
        return items.map((item) => item.kind === "steps"
          ? { ...item, steps: item.steps.map((s) => (s.id === event.id ? step : s)) } : item);
      }
      return last?.kind === "steps"
        ? [...items.slice(0, -1), { kind: "steps", steps: [...last.steps, step] }]
        : [...items, { kind: "steps", steps: [step] }];
    }
    case "preview":
      return [...items, { kind: "preview", preview: event.preview }];
    case "order":
      return [...items, { kind: "order", order: event.order }];
    case "error":
      return [...items, { kind: "error", text: event.message }];
    default:
      return items;
  }
}
