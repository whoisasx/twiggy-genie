"use client";

import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Button } from "./parts";
import { EMPTY_PROFILE, ProfileFields, inputStyle } from "./profile-fields";

const POINTS = [
  ["Order by chatting", "In English or Hinglish. Genie searches, fills the cart and shows a summary."],
  ["Rules it can’t break", "Your diet, allergies and budget are checked by the server, not left to the AI. No order without your yes."],
  ["Works from your own AI assistant", "Connect Claude, Cursor or any MCP client and order from there, with the same rules."],
];

export function Welcome() {
  const [mode, setMode] = useState<"signup" | "login">("signup");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isNew = mode === "signup";

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("POST", `/api/auth/${mode}`, isNew ? { email, password, ...profile } : { email, password });
      window.location.reload();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  async function tryDemo() {
    setBusy(true);
    setError("");
    try {
      await api("POST", "/api/auth/demo");
      window.location.reload();
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-dvh max-w-6xl content-center gap-10 px-5 py-10 md:grid-cols-[1fr_minmax(0,28rem)] md:items-center lg:gap-16">
      <section>
        <p className="font-display text-lg font-bold text-leaf">Twiggy Genie</p>
        <h1 className="mt-4 max-w-xl font-display text-4xl font-bold leading-tight text-balance sm:text-5xl">Say what you feel like eating.</h1>
        <p className="mt-4 max-w-md text-lg text-muted">Genie finds it nearby, keeps to your budget, diet and allergies, and orders only after you say yes.</p>
        <p className="mt-6 w-fit max-w-md rounded-2xl rounded-bl-sm bg-leaf p-4 text-on-leaf">“Something spicy under ₹300 that gets here in 45 minutes”</p>
        <div className="mt-6">
          <Button onClick={tryDemo} disabled={busy} className="px-6 text-lg">Try the demo</Button>
          <p className="mt-2 text-sm text-muted">No sign-up. You get a sample profile: vegetarian, peanut allergy, ₹500 budget, Bengaluru.</p>
        </div>
        <ul className="mt-8 max-w-md space-y-3">
          {POINTS.map(([title, text]) => (
            <li key={title} className="border-l-2 border-turmeric pl-3"><strong className="block">{title}</strong><span className="text-muted">{text}</span></li>
          ))}
        </ul>
      </section>
      <form onSubmit={submit} className="space-y-5 rounded-2xl border border-line bg-card p-5 sm:p-6">
        <h2 className="font-display text-2xl font-bold">{isNew ? "Create your account" : "Log in"}</h2>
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
          <button type="button" className="min-h-10 font-semibold text-leaf underline" onClick={() => { setMode(isNew ? "login" : "signup"); setError(""); }}>
            {isNew ? "Log in" : "Create an account"}
          </button>
        </p>
      </form>
    </main>
  );
}
