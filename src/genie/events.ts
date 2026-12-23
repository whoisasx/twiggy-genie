import type { CartView } from "../services/cart";
import type { OrderView } from "../services/orders";
import type { VegType } from "../domain/types";

export type Preview = CartView & { confirmation_id: string; expires_at: string };

/** A dish Genie found, with enough to show it as a card and add it without another model call. */
export interface FoundDish {
  id: string; name: string; price: number; veg_type: VegType; spice_level: number; rating: number; eta_minutes: number;
  restaurant_id: string; restaurant: string; cuisine: string;
}

/** Sent to the browser one by one while Genie works. */
export type GenieEvent =
  | { type: "user"; text: string }
  | { type: "text"; delta: string }
  | { type: "step"; id: string; label: string; state: "running" | "ok" | "failed" }
  | { type: "found"; dishes: FoundDish[]; hidden: number }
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
  | { kind: "found"; dishes: FoundDish[]; hidden: number }
  | { kind: "preview"; preview: Preview }
  | { kind: "order"; order: OrderView }
  | { kind: "error"; text: string };

function thisTurnWithoutFound(items: ChatItem[]): ChatItem[] {
  const turnStart = items.findLastIndex((item) => item.kind === "user");
  return items.filter((item, i) => i < turnStart || item.kind !== "found");
}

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
      // Steps of one stretch of work stay in one group, even when a card was shown in between.
      let at = items.length - 1;
      while (at >= 0 && (items[at].kind === "found" || items[at].kind === "preview")) at--;
      const group = items[at];
      return group?.kind === "steps"
        ? items.map((item, i) => (i === at ? { kind: "steps", steps: [...group.steps, step] } : item))
        : [...items, { kind: "steps", steps: [step] }];
    }
    case "found":
      // One set of cards per reply: a later search in the same reply replaces the earlier one.
      return [...thisTurnWithoutFound(items), { kind: "found", dishes: event.dishes, hidden: event.hidden }];
    case "cart":
      // Genie has chosen and changed the cart itself, so the choices it looked at are no longer a question.
      return thisTurnWithoutFound(items);
    case "preview":
      return [...thisTurnWithoutFound(items), { kind: "preview", preview: event.preview }];
    case "order":
      return [...items, { kind: "order", order: event.order }];
    case "error":
      return [...items, { kind: "error", text: event.message }];
    default:
      return items;
  }
}
