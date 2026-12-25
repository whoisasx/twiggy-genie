"use client";

import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Composer } from "./chat-parts";
import { FIRST_MESSAGE } from "./genie-app";
import { Button, CopyLine, Dialog, Logo, Stamp, ThemeButton, VegMark, rupees } from "./parts";
import { Doodles } from "./doodles";
import { DRAWINGS } from "./drawings";
import { EMPTY_PROFILE, ProfileFields, inputStyle } from "./profile-fields";

/** One tap starts the demo with a request that shows off a search, a budget and Hinglish. */
const CRAVINGS = ["Ek plate pav bhaji, sabse accha wala", "Masala dosa under ₹300, jaldi", "Kuch meetha, ₹150 ke andar"];

// Every figure below is counted from the app: the data files, the MCP server, and the saved eval run.
const STATS = [["3,000", "dishes"], ["120", "restaurants"], ["6", "cities"], ["11", "tools for AI assistants"]];
const STEPS = [
  ["Say it your way", "English, Hindi or a mix. Type it or speak it. “Kuch meetha, ₹150 ke andar” works."],
  ["Genie writes the bill", "It searches open restaurants in your city, drops what breaks your diet or allergies, and shows the total against your budget."],
  ["You say yes", "Nothing is ordered until you press the button or say yes. Then you watch it arrive, step by step."],
];
/** `ask` is empty where the demo account (vegetarian, in Bengaluru) has nothing to order: those tiles only inform. */
const CUISINES: [name: string, restaurants: number, drawing: string, ask: string][] = [
  ["South Indian", 18, "dosa", "South Indian, best rated"], ["North Indian", 15, "bread", "North Indian, something filling"], ["Biryani", 14, "pot", ""], ["Chinese", 15, "noodles", "Chinese, not too spicy"],
  ["Street food", 15, "bun", "Street food, something filling"], ["Seafood", 15, "fish", ""], ["Healthy", 15, "salad", ""], ["Desserts", 13, "sweet", "Kuch meetha khana hai"],
];
const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const CHECKS = [
  ["Allergies", "A dish that lists your allergen is refused, and you are told why."],
  ["Diet", "Veg, Jain, egg or non-veg. Wrong dishes never reach the bill."],
  ["Budget", "The total is shown against your limit before you agree."],
  ["Your yes", "Two steps: see the bill, then approve it. No bill, no order."],
];
const TOOLS = ["search_restaurants", "get_menu", "add_to_cart", "update_cart", "view_cart", "preview_order", "place_order", "track_order", "list_orders", "cancel_order", "add_allergies"];

export function Welcome() {
  const [mode, setMode] = useState<"signup" | "login" | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [craving, setCraving] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isNew = mode === "signup";

  async function enter(path: string, body?: unknown) {
    setBusy(true);
    setError("");
    try {
      await api("POST", path, body);
      window.location.reload();
    } catch (problem) {
      sessionStorage.removeItem(FIRST_MESSAGE);
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void enter(`/api/auth/${mode}`, isNew ? { email, password, ...profile } : { email, password });
  }

  /** Opens a throwaway account. Whatever was typed becomes its first message. */
  function tryDemo(text: string) {
    if (busy) return;
    if (text.trim()) sessionStorage.setItem(FIRST_MESSAGE, text.trim());
    void enter("/api/auth/demo");
  }

  const demoButton = (label: string, className = "") => (
    <Button className={`px-6 text-lg ${className}`} disabled={busy} onClick={() => tryDemo(craving)}>{busy && !mode ? "Opening…" : label}</Button>
  );
  const eyebrow = "text-[0.8125rem] font-bold tracking-[0.12em] text-pen uppercase";
  const heading = "sign mt-2 text-[clamp(2.2rem,5vw,3.6rem)] text-balance";
  const wrap = "mx-auto max-w-6xl px-5 sm:px-8";

  return (
    <div className="relative isolate">
      <Doodles where="page" />
      <header className={`${wrap} flex items-center justify-between py-4`}>
        <Logo />
        <nav className="flex items-center gap-1">
          <a href="#how" className="hidden px-3 text-[0.9375rem] font-semibold hover:text-pen md:block">How it works</a>
          <a href="#assistants" className="hidden px-3 text-[0.9375rem] font-semibold hover:text-pen md:block">For AI assistants</a>
          <ThemeButton />
          <Button look="text" onClick={() => { setError(""); setMode("login"); }}>Log in</Button>
          <Button look="quiet" onClick={() => { setError(""); setMode("signup"); }}>Sign up</Button>
        </nav>
      </header>

      <main>
        <section className={`${wrap} pt-10 pb-10 text-center sm:pt-14`}>
          <p className={eyebrow}>Food ordering by chat · and from any AI assistant</p>
          <h1 className="sign mt-3 text-[clamp(4rem,13vw,10.5rem)] text-balance">Bolo, kya <span className="text-pen">khaoge?</span></h1>
          <p className="mx-auto mt-5 max-w-xl text-xl leading-snug">
            Say what you feel like eating. Genie finds it, writes up the bill, and orders <strong>only after your yes</strong>.
          </p>
          <div className="mx-auto mt-7 max-w-xl text-left">
            <Composer draft={craving} setDraft={setCraving} busy={busy} onSend={tryDemo} big fill placeholder="Something spicy under ₹300, within 45 minutes" />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {demoButton("Try it, no sign-up")}
            {CRAVINGS.map((idea) => (
              <button key={idea} type="button" disabled={busy} onClick={() => tryDemo(idea)} className="min-h-11 rounded-full border border-line bg-card px-4 text-[0.9375rem] font-semibold hover:border-ink disabled:opacity-45">{idea}</button>
            ))}
          </div>
          <p className="mt-3 text-sm text-muted">No sign-up needed. You get a sample profile: vegetarian, peanut allergy, ₹500 budget, Bengaluru.</p>
          {error && !mode && <p role="alert" className="mt-3 font-semibold text-danger">{error}</p>}
        </section>

        <dl className={`${wrap} grid grid-cols-2 border-y-2 border-ink text-center md:grid-cols-4`}>
          {STATS.map(([figure, label], i) => (
            <div key={label} className={`flex flex-col-reverse justify-end px-3 py-5 ${i ? "md:border-l md:border-line" : ""} ${i % 2 ? "border-l border-line" : ""} ${i > 1 ? "border-t border-line md:border-t-0" : ""}`}>
              <dt className="text-muted">{label}</dt><dd className="sign num text-5xl sm:text-6xl">{figure}</dd>
            </div>
          ))}
        </dl>

        <section id="how" className={`${wrap} py-16 sm:py-20`}>
          <p className={eyebrow}>How it works</p>
          <h2 className={heading}>Three lines, like a waiter’s pad.</h2>
          <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-10">
            {STEPS.map(([title, text], i) => (
              <li key={title}>
                <span aria-hidden className="sign block text-6xl text-line">0{i + 1}</span>
                <h3 className="mt-1 text-xl font-bold">{title}</h3>
                <p className="mt-1.5 text-muted">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t border-line">
          <div className={`${wrap} grid items-center gap-10 py-16 sm:py-20 lg:grid-cols-2 lg:gap-14`}>
            <div>
              <p className={eyebrow}>A real example</p>
              <h2 className={heading}>One message in. One bill out.</h2>
              <p className="mt-4 mb-6 max-w-lg text-lg text-muted">The bill is the whole promise: what, from where, how much, how long, and what was checked. If the cart changes, the old bill stops counting.</p>
              {demoButton("Try it, no sign-up")}
            </div>
            <SampleBill />
          </div>
        </section>

        <section className="border-t border-line">
          <div className={`${wrap} py-16 sm:py-20`}>
            <p className={eyebrow}>What’s on the menu</p>
            <h2 className={heading}>Eight cuisines, {rupees(92)} to {rupees(706)}.</h2>
            <ul className="mt-8 grid grid-cols-2 border-t border-l border-line lg:grid-cols-4">
              {CUISINES.map(([name, count, drawing, ask]) => {
                const Tile = ask ? "button" : "div";
                return (
                <li key={name} className="border-r border-b border-line">
                  <Tile {...(ask ? { type: "button" as const, disabled: busy, onClick: () => tryDemo(ask) } : {})} className={`group flex h-full w-full items-center gap-3 bg-card p-4 text-left transition sm:p-5 ${ask ? "hover:bg-soft" : ""}`}>
                    <svg aria-hidden viewBox="0 0 48 48" className="size-10 shrink-0 text-pen sm:size-11" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{DRAWINGS[drawing]}</svg>
                    <span className="min-w-0"><strong className="block">{name}</strong><span className="text-sm text-muted">{count} restaurants</span></span>
                    {ask && <span aria-hidden className="ml-auto text-pen opacity-0 transition group-hover:opacity-100">→</span>}
                  </Tile>
                </li>
                );
              })}
            </ul>
            <p className="mt-5 flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold text-muted">Delivering in</span>
              {CITIES.map((city) => <span key={city} className="rounded-full border border-line bg-card px-3 py-1 font-semibold">{city}</span>)}
            </p>
          </div>
        </section>

        <section className="border-t border-line">
          <div className={`${wrap} grid gap-10 py-16 sm:py-20 lg:grid-cols-2 lg:gap-14`}>
            <div>
              <p className={eyebrow}>Safety</p>
              <h2 className={heading}>It checks before it orders.</h2>
              <p className="mt-4 max-w-lg text-lg text-muted">The rules are enforced in code, not left to the AI’s judgment. The same checks run whether you order here or from another assistant.</p>
            </div>
            <ul>
              {CHECKS.map(([title, text]) => (
                <li key={title} className="flex items-center justify-between gap-4 border-b border-line py-4">
                  <p><strong className="block">{title}</strong><span className="text-muted">{text}</span></p>
                  <Stamp>Checked</Stamp>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="assistants" className="relative isolate bg-pen text-on-pen">
          <Doodles where="screen" plain />
          <div className={`${wrap} grid gap-10 py-16 sm:py-20 lg:grid-cols-2 lg:gap-14`}>
            <div>
              <p className="text-[0.8125rem] font-bold tracking-[0.12em] uppercase opacity-80">For AI assistants</p>
              <h2 className={heading}>Order from Claude or Cursor.</h2>
              <p className="mt-4 mb-5 max-w-lg text-lg opacity-85">Genie speaks MCP, the open standard for giving assistants tools. Add one address and your assistant can search, build a cart and place an order, under the same checks.</p>
              <CopyLine text="https://bolotwiggy.vercel.app/mcp" label="Copy the MCP server address" />
            </div>
            <div>
              <p className="mb-3 font-bold">{TOOLS.length} tools</p>
              <ul className="flex flex-wrap gap-2">
                {TOOLS.map((tool) => <li key={tool} className="rounded-full border border-current/25 px-3 py-1 font-mono text-sm">{tool}</li>)}
              </ul>
            </div>
          </div>
        </section>

        <section className={`${wrap} py-16 text-center sm:py-20`}>
          <p className={eyebrow}>Tested, not just demoed</p>
          <p className="sign num mt-2 text-[clamp(5rem,14vw,10rem)]">348<span className="text-muted">/348</span></p>
          <p className="mx-auto max-w-xl text-lg">test conversations ended with the right order or the right refusal, and no safety rule broken: 116 requests, run three times each. Plus 403 automated code tests.</p>
          <div aria-hidden className="mx-auto mt-5 mb-8 h-2.5 max-w-xl overflow-hidden rounded-full bg-soft"><span className="block h-full w-full bg-pen" /></div>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {demoButton("Try the demo")}
            <a href="https://github.com/whoisasx/twiggy-genie" className="min-h-11 rounded-md border-[1.5px] border-ink px-5 py-2.5 font-semibold hover:bg-soft">Read how it’s built</a>
          </div>
        </section>
      </main>

      <footer className={`${wrap} border-t border-line py-8 text-sm text-muted`}>
        Twiggy Genie · built for India AI Open 2026 · a demo: no real food is delivered and no money is taken.
      </footer>

      <Dialog title={isNew ? "Create your account" : "Log in"} open={mode !== null} onClose={() => setMode(null)}>
        <form onSubmit={submit} className="space-y-5">
          <label className="block font-semibold">Email
            <input className={inputStyle} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label className="block font-semibold">Password
            <input className={inputStyle} type="password" required minLength={isNew ? 8 : 1} maxLength={128}
              autoComplete={isNew ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
            {isNew && <span className="text-sm font-normal text-muted">At least 8 characters</span>}
          </label>
          {isNew && <ProfileFields value={profile} onChange={setProfile} />}
          {error && <p role="alert" className="font-semibold text-danger">{error}</p>}
          <Button type="submit" disabled={busy} className="w-full">{busy ? "One moment…" : isNew ? "Create account" : "Log in"}</Button>
          <p className="text-center text-muted">
            {isNew ? "Already have an account? " : "New here? "}
            <Button look="text" className="min-h-10 px-0" onClick={() => { setMode(isNew ? "login" : "signup"); setError(""); }}>{isNew ? "Log in" : "Create an account"}</Button>
          </p>
        </form>
      </Dialog>
    </div>
  );
}

/** A picture of what the visitor will get: a request and the bill Genie writes for it. Not a real order. */
function SampleBill() {
  return (
    <figure aria-label="Example: a request and the bill Genie writes for it" className="mx-auto w-full max-w-sm">
      <p className="ml-auto w-fit max-w-[90%] -rotate-[1.5deg] rounded-sm bg-pen px-4 py-2.5 text-on-pen shadow-stamp-sm">ek masala dosa, jo sabse accha ho</p>
      <div className="bill mt-4 px-5 pb-5 text-ink">
        <div className="flex items-end justify-between gap-3 border-b-2 border-pen pb-2 text-pen">
          <p className="sign text-3xl">Sweet Corner 85</p>
          <p className="sign text-sm tracking-widest uppercase">Bill</p>
        </div>
        <div className="num ruled border-b border-rule">
          <p className="flex gap-3 py-2"><span>1</span><span className="flex-1"><span className="mr-2 inline-block translate-y-0.5"><VegMark type="veg" /></span>Masala Dosa (Large)</span><span>{rupees(272)}</span></p>
          <p className="flex gap-3 py-2 text-muted"><span className="invisible">1</span><span className="flex-1">Delivery and taxes</span><span>{rupees(0)}</span></p>
        </div>
        <p className="mt-3 flex items-baseline justify-between"><span className="sign text-xl uppercase">Total</span><span className="sign num text-5xl">{rupees(272)}</span></p>
        <p className="mt-3">About <strong>20 min</strong>. {rupees(228)} left of a {rupees(500)} budget.</p>
        <div className="mt-3 flex items-center gap-4">
          <Stamp>Checked</Stamp>
          <p className="text-sm">Against a peanut allergy. This dish lists no allergens.</p>
        </div>
        <p className="mt-4 rounded-md bg-pen px-4 py-2.5 text-center text-lg font-semibold text-on-pen">Place order for {rupees(272)}</p>
      </div>
      <figcaption className="mt-3 text-center text-sm text-muted">An example. Nothing is ordered until you press the button or say yes.</figcaption>
    </figure>
  );
}
