"use client";

import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Composer } from "./chat-parts";
import { FIRST_MESSAGE } from "./genie-app";
import { Button, Dialog, Logo, Stamp, ThemeButton, VegMark, rupees } from "./parts";
import { WelcomeBackdrop } from "./welcome-backdrop";
import { EMPTY_PROFILE, ProfileFields, inputStyle } from "./profile-fields";

/** One tap starts the demo with a request that shows off a search, a budget and Hinglish. */
const CRAVINGS = ["Ek plate pav bhaji, sabse accha wala", "Masala dosa under ₹300, jaldi", "Kuch meetha, ₹150 ke andar"];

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

  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-5 pb-16 sm:px-8">
      <WelcomeBackdrop />
      <header className="mt-3 flex items-center justify-between bg-card px-4 py-2 shadow-stamp-sm">
        <Logo />
        <nav className="flex items-center gap-1">
          <ThemeButton />
          <Button look="text" onClick={() => { setError(""); setMode("login"); }}>Log in</Button>
          <Button look="quiet" onClick={() => { setError(""); setMode("signup"); }}>Sign up</Button>
        </nav>
      </header>

      <main className="grid flex-1 content-center gap-x-12 gap-y-12 py-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:items-center">
        <section className="bg-card p-5 shadow-stamp sm:p-8">
          <h1 className="sign text-[clamp(3.5rem,13vw,8rem)] text-balance">Bolo, kya <span className="text-pen">khaoge?</span></h1>
          <p className="mt-5 max-w-xl text-xl leading-snug">
            Say what you feel like eating. Genie finds it, writes up the bill, and orders <strong>only after your yes</strong>.
          </p>
          <div className="mt-7 max-w-xl">
            <Composer draft={craving} setDraft={setCraving} busy={busy} onSend={tryDemo} big fill placeholder="Something spicy under ₹300, within 45 minutes" />
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button className="px-6 text-lg" disabled={busy} onClick={() => tryDemo(craving)}>{busy && !mode ? "Opening…" : "Try it, no sign-up"}</Button>
              <p className="max-w-xs text-sm text-muted">You get a sample profile: vegetarian, peanut allergy, ₹500 budget, Bengaluru.</p>
            </div>
            <p className="mt-5 text-sm text-muted">Or tap one:</p>
            <ul className="mt-1.5 flex flex-wrap gap-2">
              {CRAVINGS.map((idea) => (
                <li key={idea}><button type="button" disabled={busy} onClick={() => tryDemo(idea)} className="min-h-11 rounded-full border-[1.5px] border-ink bg-card px-4 text-left font-semibold hover:bg-soft disabled:opacity-45">{idea}</button></li>
              ))}
            </ul>
            {error && !mode && <p role="alert" className="mt-3 font-semibold text-danger">{error}</p>}
          </div>
        </section>

        <SampleBill />
      </main>

      <footer className="mb-3 grid gap-x-10 gap-y-3 bg-card px-5 py-5 text-sm shadow-stamp-sm sm:grid-cols-3">
        <p><strong className="block">The server checks, not the AI.</strong>Your diet, allergies and budget are rules in code. No clever sentence talks past them.</p>
        <p><strong className="block">English, Hinglish or your voice.</strong>“Bhai do plate pav bhaji mangwa do” works.</p>
        <p><strong className="block">Also an MCP server.</strong>Order from Claude, Cursor or your own assistant, under the same rules.</p>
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
    <figure aria-label="Example: a request and the bill Genie writes for it" className="mx-auto w-full max-w-sm lg:rotate-[1.5deg]">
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
      <figcaption className="mx-auto mt-3 w-fit bg-card px-3 py-1 text-center text-sm">An example. Nothing is ordered until you press the button or say yes.</figcaption>
    </figure>
  );
}
