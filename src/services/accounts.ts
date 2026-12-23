import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client";
import { accessTokens, users } from "../db/schema";
import { CITY_CENTRES, distanceKm, type Point } from "../domain/eta";
import { parseAllergens, parseCity, parseDiet } from "../domain/profile";
import { ALLERGENS, CITIES, DIETS, type Allergen, type City, type Diet } from "../domain/types";
import { AppError } from "./errors";
import { hashPassword, passwordMatches } from "./passwords";
import { clearUse, countUse } from "./rate-limit";

export type User = typeof users.$inferSelect;
export type TokenKind = "session" | "mcp";

const TOKEN_DAYS = 45;
/** Twiggy only delivers inside its cities. */
const CITY_RADIUS_KM = 60;

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const budget = z.int().positive().max(100_000).nullable();
const location = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });

const profileInput = z.object({
  diet: z.string(),
  allergens: z.array(z.string()).max(20),
  city: z.string(),
  address: z.string().trim().min(3).max(300),
  budget: budget.optional(),
  location: location.optional(),
});
const signUpInput = profileInput.extend({ email, password: z.string().min(8).max(128).refine((text) => text.trim().length >= 8, "Use at least 8 characters that are not spaces.") });
const logInInput = z.object({ email, password: z.string().min(1).max(128) });
/** The contest's test harness is not ours, so this accepts the shapes a script is likely to send. */
const wordList = z.union([z.array(z.string()), z.string().transform((text) => text.split(","))]).pipe(z.array(z.string()).max(20));
const testUserInput = z.object({
  diet: z.string(),
  allergens: wordList.nullish(),
  city: z.string(),
  budget: z.union([z.number(), z.string().trim().regex(/^\d+(\.\d+)?$/).transform(Number)]).nullish(),
});

/** Checks outside input and turns a failure into a readable message. */
export function parseInput<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  // Postgres can't store this character in text, so it is refused here with a clear answer, not a server error there.
  if (JSON.stringify(input)?.includes("\\u0000")) throw new AppError("INVALID_INPUT", "The text contains a character that can't be saved.");
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`);
  throw new AppError("INVALID_INPUT", problems.join("; "));
}

function readDiet(value: string): Diet {
  const diet = parseDiet(value);
  if (!diet) throw new AppError("INVALID_INPUT", `Unknown diet. Use one of: ${DIETS.join(", ")}.`);
  return diet;
}

function readCity(value: string): City {
  const city = parseCity(value);
  if (!city) throw new AppError("INVALID_INPUT", `Twiggy delivers only in ${CITIES.join(", ")}.`);
  return city;
}

/** An allergen we can't check is refused. Ignoring it would make the user feel safe when they are not. */
function readAllergens(values: string[]): Allergen[] {
  const { allergens, unknown } = parseAllergens(values);
  if (unknown.length > 0) {
    throw new AppError("INVALID_INPUT",
      `We can't check these allergens: ${unknown.join(", ")}. We can check: ${ALLERGENS.join(", ")}.`);
  }
  return allergens;
}

function readLocation(city: City, point: Point | undefined): Point {
  if (!point) return CITY_CENTRES[city];
  if (distanceKm(point, CITY_CENTRES[city]) > CITY_RADIUS_KM) {
    throw new AppError("INVALID_INPUT", `That location is not in ${city}.`);
  }
  return point;
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The token is shown once. We keep only its hash. */
export async function issueToken(db: Database, userId: string, kind: TokenKind, now = new Date()) {
  const token = `twg_${randomBytes(32).toString("base64url")}`;
  const expiresAt = new Date(now.getTime() + TOKEN_DAYS * 24 * 60 * 60 * 1000);
  await db.delete(accessTokens).where(and(eq(accessTokens.userId, userId), lt(accessTokens.expiresAt, now))); // Expired ones are no use to anyone.
  await db.insert(accessTokens).values({ tokenHash: hashToken(token), userId, kind, expiresAt });
  return { token, expiresAt };
}

/** Each user has one assistant token. Making a new one switches off the old one. */
export async function replaceMcpToken(db: Database, userId: string, now = new Date()) {
  return db.transaction(async (tx) => {
    // Takes turns per user. Without this, two requests at once would each delete, then each add, and both tokens would work.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    await tx.delete(accessTokens).where(and(eq(accessTokens.userId, userId), eq(accessTokens.kind, "mcp")));
    return issueToken(tx, userId, "mcp", now);
  });
}

/**
 * Pass `kind` wherever only one sort of token belongs. An assistant token must not open the
 * chat or edit the profile, and a login session is not an assistant token.
 */
export async function userFromToken(
  db: Database, token: string | null | undefined, now = new Date(), kind?: TokenKind,
): Promise<User | null> {
  if (!token) return null;
  const [row] = await db.select({ user: users, kind: accessTokens.kind }).from(accessTokens)
    .innerJoin(users, eq(users.id, accessTokens.userId))
    .where(and(eq(accessTokens.tokenHash, hashToken(token)), gt(accessTokens.expiresAt, now)));
  if (!row || (kind && row.kind !== kind)) return null;
  return row.user;
}

export async function revokeToken(db: Database, token: string): Promise<void> {
  await db.delete(accessTokens).where(eq(accessTokens.tokenHash, hashToken(token)));
}

export async function getUser(db: Database, userId: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new AppError("UNAUTHENTICATED", "Please log in again.");
  return user;
}

export async function signUp(db: Database, input: unknown, now = new Date()) {
  const data = parseInput(signUpInput, input);
  const city = readCity(data.city);
  const profile = {
    diet: readDiet(data.diet), allergens: readAllergens(data.allergens), city, address: data.address,
    ...readLocation(city, data.location), budget: data.budget ?? null,
  };
  const passwordHash = await hashPassword(data.password);
  const [user] = await db.insert(users).values({ ...profile, email: data.email, passwordHash })
    .onConflictDoNothing({ target: users.email }).returning();
  if (!user) throw new AppError("EMAIL_TAKEN", "An account with this email already exists. Please log in.");
  return { user, ...(await issueToken(db, user.id, "session", now)) };
}

let decoyHash: Promise<string> | undefined;

/**
 * `from` is the caller's address. Guesses are counted per email and address together, so a
 * stranger can't lock someone else out, and a correct login clears the count.
 */
export async function logIn(db: Database, input: unknown, now = new Date(), from = "local") {
  const data = parseInput(logInInput, input);
  const guesses = `login:${data.email}:${from}`;
  await countUse(db, guesses, { max: 10, windowSeconds: 15 * 60 }, now);
  const [user] = await db.select().from(users).where(eq(users.email, data.email));
  // Do the same slow work for unknown emails, so response time doesn't reveal who has an account.
  const stored = user?.passwordHash ?? await (decoyHash ??= hashPassword(randomBytes(16).toString("hex")));
  const correct = await passwordMatches(data.password, stored);
  if (!user?.passwordHash || !correct) throw new AppError("WRONG_LOGIN", "Wrong email or password.");
  await clearUse(db, guesses);
  return { user, ...(await issueToken(db, user.id, "session", now)) };
}

type ProfileChange = z.output<ReturnType<typeof profileInput.partial>>;

/** Reads and writes the profile under a row lock, so two changes at once can't undo each other. */
async function changeProfile(db: Database, userId: string, change: (current: User) => ProfileChange): Promise<User> {
  return db.transaction(async (tx) => {
    const [current] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!current) throw new AppError("UNAUTHENTICATED", "Please log in again.");
    const data = change(current);
    const city = data.city === undefined ? current.city : readCity(data.city);
    if (city !== current.city && data.address === undefined) {
      throw new AppError("INVALID_INPUT", `Please also give your address in ${city}.`);
    }
    // A new address without a map location must not keep the old address's location.
    const moved = city !== current.city || (data.address !== undefined && data.address !== current.address) || data.location !== undefined;
    const [user] = await tx.update(users).set({
      diet: data.diet === undefined ? current.diet : readDiet(data.diet),
      allergens: data.allergens === undefined ? current.allergens : readAllergens(data.allergens),
      city,
      address: data.address ?? current.address,
      ...(moved ? readLocation(city, data.location) : {}),
      budget: data.budget === undefined ? current.budget : data.budget,
    }).where(eq(users.id, userId)).returning();
    return user;
  });
}

export async function updateProfile(db: Database, userId: string, input: unknown): Promise<User> {
  const data = parseInput(profileInput.partial(), input);
  return changeProfile(db, userId, () => data);
}

/** Allergies mentioned in chat. This can only add, so nothing said in a chat can make the profile less safe. */
export async function addAllergies(db: Database, userId: string, allergies: string[]): Promise<{ user: User; notChecked: string[] }> {
  // One word we can't check must not stop the ones we can from being saved.
  const { allergens, unknown } = parseAllergens(allergies);
  if (allergens.length === 0) readAllergens(allergies);
  return { user: await changeProfile(db, userId, (current) => ({ allergens: [...current.allergens, ...allergens] })), notChecked: unknown };
}

/** For the contest's automated tests: a new user with the given profile, and a token for the MCP server. */
/**
 * For the contest's automated tests: a new user with the given profile, and a token for the MCP
 * server. Unlike sign-up, this never refuses a profile over a detail we can't use, because a
 * refused token would fail a whole test. What we could not use comes back in `warnings`.
 */
export async function createTestUser(db: Database, input: unknown, now = new Date()) {
  const data = parseInput(testUserInput, input);
  const city = readCity(data.city);
  const warnings: string[] = [];
  const { allergens, unknown } = parseAllergens(data.allergens ?? []);
  if (unknown.length > 0) {
    warnings.push(`Not checked, because the menu data has no label for them: ${unknown.join(", ")}. Checked: ${ALLERGENS.join(", ")}.`);
  }
  const wanted = data.budget == null ? null : Math.floor(data.budget);
  const usable = wanted !== null && wanted >= 1 && wanted <= 100_000;
  if (wanted !== null && !usable) warnings.push("Budget ignored: it must be between 1 and 100000 rupees.");
  const [user] = await db.insert(users).values({
    diet: readDiet(data.diet), allergens, city,
    address: `City centre, ${city}`, ...CITY_CENTRES[city], budget: usable ? wanted : null,
  }).returning();
  return { user, warnings, ...(await issueToken(db, user.id, "mcp", now)) };
}

/** For the "Try the demo" button: a throwaway account with a profile that shows the guardrails at work. */
export async function createDemoUser(db: Database, now = new Date()) {
  const city: City = "Bengaluru";
  const [user] = await db.insert(users).values({
    diet: "veg", allergens: ["peanut"], city, address: "Demo address, MG Road", ...CITY_CENTRES[city], budget: 500,
  }).returning();
  return { user, ...(await issueToken(db, user.id, "session", now)) };
}

/** What the browser and the AI may see. Never includes the password hash. */
export function publicProfile(user: User) {
  return {
    email: user.email, diet: user.diet, allergens: user.allergens, city: user.city, address: user.address, budget: user.budget,
  };
}
