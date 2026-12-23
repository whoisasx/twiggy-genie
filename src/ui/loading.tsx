import { Doodles } from "./doodles";
import { DRAWINGS } from "./drawings";
import { Logo } from "./parts";

/** Shown while the first screen loads: a pot that a pen keeps sketching, the shop's name, and a moving line. */
export function Loading() {
  return (
    <div role="status" className="relative isolate grid min-h-dvh place-items-center px-6">
      <Doodles where="screen" />
      <div className="flex w-full max-w-xs flex-col items-center text-center">
        <svg aria-hidden viewBox="0 0 48 48" className="sketch-loop size-32 text-pen" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{DRAWINGS.pot}</svg>
        <Logo className="mt-4" />
        <p className="sign mt-3 text-4xl text-pen">Opening the shop…</p>
        <p className="mt-2 text-sm text-muted">Lighting the stove and finding your table.</p>
        <span aria-hidden className="loading-line mt-6 block h-1 w-full overflow-hidden rounded-full bg-soft" />
      </div>
    </div>
  );
}
