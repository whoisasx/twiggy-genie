import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { applyEvent, type ChatItem, type Preview } from "@/genie/events";
import type { OrderView } from "@/services/orders";
import type { CartView } from "@/services/cart";

/*
 * There is no browser in this project's tests, so this file runs the real components with a tiny stand-in for
 * React's hooks: state is kept between renders, effects are collected, and the element tree can be searched.
 * Tests marked it.fails describe a defect that exists today. Drop ".fails" once it is fixed.
 */
const hooks = vi.hoisted(() => ({ on: false, at: 0, cells: [] as unknown[], effects: [] as (() => unknown)[] }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const cell = <T,>(make: () => T) => { const i = hooks.at++; if (!(i in hooks.cells)) hooks.cells[i] = make(); return i; };
  return {
    ...react,
    useState: (first: unknown) => {
      if (!hooks.on) return react.useState(first);
      const i = cell(() => (typeof first === "function" ? (first as () => unknown)() : first));
      return [hooks.cells[i], (next: unknown) => { hooks.cells[i] = typeof next === "function" ? (next as (v: unknown) => unknown)(hooks.cells[i]) : next; }];
    },
    useRef: (first: unknown) => (hooks.on ? hooks.cells[cell(() => ({ current: first }))] : react.useRef(first)),
    useEffect: (run: () => unknown, deps?: unknown[]) => { if (hooks.on) hooks.effects.push(run); else react.useEffect(run as () => void, deps); },
    useSyncExternalStore: (sub: () => () => void, client: () => unknown, server: () => unknown) => (hooks.on ? client() : react.useSyncExternalStore(sub, client, server)),
  };
});
const { GenieApp } = await import("@/ui/genie-app");
const { Bill, Composer, Steps } = await import("@/ui/chat-parts");

function mount<P>(component: (props: P) => unknown, props: P) {
  hooks.cells = [];
  const render = () => { hooks.on = true; hooks.at = 0; hooks.effects = []; try { return component(props); } finally { hooks.on = false; } };
  return { render, effects: () => hooks.effects, set: (next: Partial<P>) => { props = { ...props, ...next }; } };
}
type Node = ReactElement<Record<string, unknown>>;
function all(tree: unknown, wanted: (node: Node) => boolean, found: Node[] = []): Node[] {
  if (Array.isArray(tree)) tree.forEach((child) => all(child, wanted, found));
  else if (tree && typeof tree === "object" && "props" in tree) {
    const node = tree as Node;
    if (wanted(node)) found.push(node);
    all(node.props.children, wanted, found);
  }
  return found;
}
const html = (tree: unknown) => renderToStaticMarkup(createElement("div", null, tree as ReactElement));

const emptyCart = { restaurant: null, items: [], total: 0, budget: null, eta_minutes: null, delivery_address: "x", problems: [], approvals_needed: [] } as unknown as CartView;
const profile = { diet: "veg", allergens: [], city: "Bengaluru", address: "MG Road", budget: 500 } as never;
const order = (id: string, status: OrderView["status"], minute: number) => ({
  order_id: id, status, steps: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"], restaurant: { id: "R1", name: `Place ${id}` },
  items: [{ dish_id: "D1", name: `Dish ${id}`, quantity: 1, unit_price: 100, line_total: 100 }], total: 100, delivery_address: "MG Road",
  placed_at: `2026-12-23T10:0${minute}:00.000Z`, eta_minutes: 30, minutes_left: 20, can_cancel: true,
}) as unknown as OrderView;
const cartWith = (allergens: string[], problems: unknown[]) => ({
  ...emptyCart, restaurant: { id: "R1", name: "Place", is_open: true }, total: 100, eta_minutes: 20, problems,
  items: [{ dish_id: "D1", name: "Peanut Chaat", quantity: 1, unit_price: 100, line_total: 100, allergens, veg_type: "veg" }],
}) as unknown as CartView;

beforeAll(() => { vi.stubGlobal("window", { webkitSpeechRecognition: class {} }); });
afterAll(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("time-of-day greeting", () => {
  it("fits the visitor's clock at breakfast, lunch, tea, dinner and late at night", () => {
    const seen = [8, 13, 17, 20, 1].map((hour) => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, hour) });
      return html(mount(GenieApp, { cuisines: ["South Indian", "Chinese", "Desserts", "North Indian", "Street Food"], profile, cart: emptyCart, orders: [], items: [] }).render());
    });
    vi.useRealTimers();
    for (const [i, words] of ["Nashta", "Lunch time", "Chai time", "Dinner time", "Still up"].entries()) expect(seen[i]).toContain(words);
  });
});

describe("orders on screen", () => {
  it("a cancelled order is not offered as 'Your usual?'", () => {
    const page = html(mount(GenieApp, { cuisines: ["South Indian", "Chinese", "Desserts", "North Indian", "Street Food"], profile, cart: emptyCart, orders: [order("aaaaaa", "CANCELLED", 1)], items: [] }).render());
    expect(page).not.toContain("Your usual?");
  });
  it("with two orders under way both are tracked", () => {
    const opened: string[] = [];
    vi.stubGlobal("EventSource", class { constructor(url: string) { opened.push(url); } close() {} });
    vi.stubGlobal("document", { fonts: { ready: new Promise(() => {}) }, documentElement: { dataset: {} } });
    vi.stubGlobal("sessionStorage", { getItem: () => null, removeItem: () => {} });
    const app = mount(GenieApp, { cuisines: ["South Indian", "Chinese", "Desserts", "North Indian", "Street Food"], profile, cart: emptyCart, orders: [order("newest", "PLACED", 5), order("older1", "PREPARING", 1)], items: [] });
    app.render();
    const undo = app.effects().map((effect) => effect());
    for (const clean of undo) if (typeof clean === "function") clean(); // Also stops the timers the page starts.
    expect(opened).toHaveLength(2);
  });
});

describe("the bill", () => {
  const preview = { ...cartWith(["peanut"], []), confirmation_id: "c", expires_at: new Date(Date.now() + 600_000).toISOString() } as Preview;
  it("after an allergy is added in the profile, the old bill closes", () => {
    const items: ChatItem[] = [{ kind: "user", text: "peanut chaat" }, { kind: "preview", preview }, { kind: "genie", text: "Order?" }];
    const blocked = cartWith(["peanut"], [{ code: "ALLERGEN", message: "Peanut Chaat contains peanut." }]);
    const app = mount(GenieApp, { cuisines: [], profile: { ...(profile as object), allergens: ["peanut"] } as never, cart: blocked, orders: [], items });
    const bills = all(app.render(), (node) => node.type === Bill);
    if (bills.length) {
      const text = html(bills[0]);
      expect(text).toContain("Against your allergies: peanut");
      expect(text).toContain("These dishes list peanut");
    }
    expect(bills).toHaveLength(0);
  });
});

describe("tool-call trace", () => {
  it("shows running, finished and failed steps, and keeps one group per reply", () => {
    const step = (id: string, state: "running" | "ok" | "failed") => ({ type: "step" as const, id, label: `Step ${id}`, state });
    let items = [{ type: "user" as const, text: "hi" }, step("a", "running"), step("a", "ok"), step("b", "running")].reduce(applyEvent, [] as ChatItem[]);
    const group = items.find((item) => item.kind === "steps")!;
    expect(group.kind === "steps" && html(createElement(Steps, { steps: group.steps, live: true }))).toContain("Step b…");
    items = applyEvent(items, step("b", "failed"));
    const done = items.find((item) => item.kind === "steps")!;
    expect(done.kind === "steps" && html(createElement(Steps, { steps: done.steps, live: false }))).toContain("and 1 more");
  });
});

describe("voice", () => {
  type Fake = { onresult: (event: unknown) => void; onend: () => void; onerror: (event: { error: string }) => void };
  function speak() {
    const sessions: Fake[] = [];
    class Recognition { constructor() { sessions.push(this as unknown as Fake); } start() {} stop() {} abort() {} }
    vi.stubGlobal("window", { webkitSpeechRecognition: Recognition });
    let draft = "";
    const sent: string[] = [];
    const box = mount(Composer, { draft, setDraft: (text: string) => { draft = text; }, busy: false, onSend: (text: string) => { sent.push(text); draft = ""; }, placeholder: "…" });
    const draw = () => { box.set({ draft }); return box.render(); };
    const button = (label: string) => all(draw(), (node) => node.props["aria-label"] === label)[0];
    return { sessions, sent, button, draw, draft: () => draft, hear: (text: string) => sessions.at(-1)!.onresult({ results: [[{ transcript: text }]] }) };
  }
  const tap = (node: Node) => (node.props.onClick as () => void)();

  it("writes the words into the box and keeps listening after a pause", () => {
    const mic = speak();
    tap(mic.button("Speak your order"));
    mic.hear("masala dosa");
    expect(mic.draft()).toBe("masala dosa");
    mic.sessions[0].onend();
    expect(mic.sessions).toHaveLength(2);
    mic.hear("two plates");
    expect(mic.draft()).toBe("masala dosa two plates");
  });
  it("sending while the mic is on does not put the sent words back into the box", () => {
    const mic = speak();
    tap(mic.button("Speak your order"));
    mic.hear("masala dosa under three");
    ((mic.draw() as Node).props.onSubmit as (event: object) => void)({ preventDefault() {} });
    expect(mic.sent).toEqual(["masala dosa under three"]);
    mic.hear("masala dosa under 300"); // stop() makes the browser deliver the final result a moment later
    expect(mic.draft()).toBe("");
  });
  it("a blocked microphone gives a message", () => {
    const mic = speak();
    tap(mic.button("Speak your order"));
    mic.sessions[0].onerror({ error: "not-allowed" });
    mic.sessions[0].onend();
    expect(html(mic.draw())).toMatch(/microphone|allow|blocked|permission/i);
  });
  it("a browser without speech recognition still shows the mic, which explains itself", () => {
    vi.stubGlobal("window", {});
    const box = mount(Composer, { draft: "", setDraft: () => {}, busy: false, onSend: () => {}, placeholder: "…" });
    expect(html(box.render())).toMatch(/voice|speak|mic/i);
  });
  it("Tab in the empty box never writes a yes to the bill", () => {
    let draft = "";
    const box = mount(Composer, { draft, setDraft: (text: string) => { draft = text; }, busy: false, onSend: () => {}, placeholder: "Yes, place the order", fill: true });
    const area = all(box.render(), (node) => node.type === "textarea")[0];
    let kept = true;
    (area.props.onKeyDown as (event: object) => void)({ key: "Tab", shiftKey: false, nativeEvent: {}, preventDefault() { kept = false; } });
    expect(kept).toBe(true); // Tab should move the focus on
  });
});

describe("colours", () => {
  const themes = {
    light: { paper: "#f7f3e8", card: "#fffefa", soft: "#ece6d5", ink: "#1c2b22", muted: "#5c675c", pen: "#14532d", onPen: "#ffffff", stamp: "#b3141a", danger: "#9c1218", ok: "#0b5c2c", line: "#ddd5c0" },
    dark: { paper: "#141a16", card: "#1c2520", soft: "#243029", ink: "#f1ecdd", muted: "#a9b3a6", pen: "#8fd3a4", onPen: "#10241a", stamp: "#ff8a7a", danger: "#ff9a9a", ok: "#7fdc9a", line: "#34403a" },
  };
  const light = (hex: string) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  it("text passes 4.5:1 on every surface, in both themes", () => {
    for (const theme of Object.values(themes)) {
      for (const text of [theme.ink, theme.muted, theme.stamp, theme.danger, theme.ok, theme.pen]) for (const back of [theme.paper, theme.card, theme.soft]) expect(contrast(text, back)).toBeGreaterThan(4.5);
      expect(contrast(theme.onPen, theme.pen)).toBeGreaterThan(4.5);
    }
  });
  it("the '/348' on the welcome page uses the muted text colour, which passes 4.5:1, not the line colour", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("src/ui/welcome.tsx", "utf8")).toMatch(/<span className="text-muted">\/348<\/span>/);
  });
});
