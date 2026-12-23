"use client";

/** Shown instead of the framework's bare error page, for example when the database is briefly unreachable. */
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-md content-center gap-4 px-5 text-center">
      <h1 className="font-display text-3xl font-bold">Twiggy couldn’t load</h1>
      <p className="text-muted">Nothing was ordered and your cart is safe. Please try again.</p>
      <button type="button" onClick={reset} className="mx-auto min-h-11 rounded-lg bg-leaf px-5 font-semibold text-on-leaf">Try again</button>
    </main>
  );
}
