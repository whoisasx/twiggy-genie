"use client";

import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Button } from "./parts";
import { EMPTY_PROFILE, ProfileFields, inputStyle } from "./profile-fields";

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

  return (
    <main className="mx-auto grid min-h-dvh max-w-6xl content-center gap-10 px-5 py-10 lg:grid-cols-[1fr_30rem] lg:items-center lg:gap-16">
      <section>
        <p className="font-display text-lg font-bold text-leaf">Twiggy Genie</p>
        <h1 className="mt-4 max-w-xl font-display text-4xl font-bold leading-tight text-balance sm:text-5xl">Say what you feel like eating.</h1>
        <p className="mt-4 max-w-md text-lg text-muted">Genie finds it nearby, keeps to your budget, diet and allergies, and orders only after you say yes.</p>
        <p className="mt-8 hidden max-w-md rounded-2xl rounded-bl-sm bg-leaf p-4 text-on-leaf lg:block">“Something spicy under ₹300 that gets here in 45 minutes”</p>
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
