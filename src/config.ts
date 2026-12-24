import { z } from "zod";

/** Every setting lives here. Changing the AI model means changing GENIE_MODEL only. */
const schema = z.object({
  GENIE_MODEL: z.string().min(1).default("claude-sonnet-5-6"),
  /** How hard the model thinks: low is faster and cheaper, high is more careful. */
  GENIE_EFFORT: z.enum(["low", "medium", "high"]).default("medium"),
  SIM_SECONDS_PER_MINUTE: z.coerce.number().positive().default(10),
});

/** An empty line in .env should behave as if the setting were missing. */
function read(name: string): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export const config = schema.parse({
  GENIE_MODEL: read("GENIE_MODEL"),
  GENIE_EFFORT: read("GENIE_EFFORT"),
  SIM_SECONDS_PER_MINUTE: read("SIM_SECONDS_PER_MINUTE"),
});

/** Secrets are read only when needed, so the build and tests work without them. */
export function requireSecret(name: "DATABASE_URL" | "ANTHROPIC_API_KEY"): string {
  const value = read(name);
  if (!value) throw new Error(`${name} is missing. Add it to .env.local (see .env.example).`);
  return value;
}
