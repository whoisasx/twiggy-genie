"use client";

import { Doodles } from "@/ui/doodles";

/** Shown instead of the framework's bare error page, for example when the database is briefly unreachable. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="relative isolate">
      <Doodles where="screen" />
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 px-5 text-center">
      <h1 className="sign text-5xl">Twiggy couldn’t load</h1>
      <p className="text-muted">Nothing was ordered and your cart is safe. Please try again.</p>
      <button type="button" onClick={reset} className="mx-auto min-h-11 rounded-md bg-pen px-5 font-semibold text-on-pen shadow-stamp-sm">Try again</button>
    </main>
    </div>
  );
}
