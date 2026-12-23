import type { GenieEvent } from "../genie/events";

async function failure(response: Response): Promise<Error> {
  const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
  return new Error(body?.error?.message ?? "Something went wrong. Please try again.");
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method, headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw await failure(response);
  return response.json() as Promise<T>;
}

/** Reads Genie's reply line by line as it arrives. */
export async function sendMessage(message: string, voice: boolean, onEvent: (event: GenieEvent) => void): Promise<void> {
  const response = await fetch("/api/chat", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, voice }),
  });
  if (!response.ok || !response.body) throw await failure(response);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = "";
  let finished = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (waiting + value).split("\n");
    waiting = lines.pop() ?? "";
    for (const line of lines) {
      let event: GenieEvent;
      try {
        event = JSON.parse(line) as GenieEvent;
      } catch {
        // Not one of our lines: the host cut the reply off and sent its own error page.
        throw new Error("Genie took too long and the reply was cut off. Nothing was ordered unless you see an order card. Please try again.");
      }
      if (event.type === "done") finished = true;
      onEvent(event);
    }
  }
  if (!finished) throw new Error("The connection was lost before Genie finished. Please try again.");
}
