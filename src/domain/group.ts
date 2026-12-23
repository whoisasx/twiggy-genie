import type { Allergen, Diet, SafetyDish } from "./types";
import { checkDish, type Violation } from "./safety";

export interface Member { diet?: Diet; allergens: Allergen[] }
export interface SplitLine { name: string; quantity: number; unitPrice: number; forPeople: Record<string, number> }

/** Words that mean the user themself, not another person. */
const SELF = new Set(["me", "myself", "self", "i", "you", "mine", "user", "main", "mujhe", "mere liye", "apne liye"]);

/** A name as it is kept: trimmed, single spaces, first letters upper case. Null when it means the user. */
export function personName(raw: string | undefined): string | null {
  const name = (raw ?? "").replace(/\s+/g, " ").trim();
  if (!name || SELF.has(name.toLowerCase())) return null;
  return name.replace(/(^|\s)\p{L}/gu, (letter) => letter.toUpperCase());
}

/** The same rules as for the user, worded for another person. A member with no stated diet may eat everything. */
export function checkDishFor(person: string, member: Member, dish: SafetyDish): Violation[] {
  return checkDish({ diet: member.diet ?? "nonveg", allergens: member.allergens, city: "Bengaluru", budget: null }, dish).map((violation) =>
    violation.code === "ALLERGEN"
      ? { ...violation, message: `${dish.name} contains ${violation.allergens.join(", ")}, and ${person} is allergic to it.` }
      : { ...violation, message: `${dish.name} does not fit ${person}'s ${member.diet} diet.` });
}

/** What each person owes. Empty when every dish is the user's own, so a normal order looks as before. */
export function splitBill(lines: SplitLine[]) {
  if (!lines.some((line) => Object.keys(line.forPeople).length > 0)) return [];
  const shares = new Map<string, { person: string; items: { name: string; quantity: number }[]; total: number }>();
  const give = (person: string, line: SplitLine, quantity: number) => {
    if (quantity <= 0) return;
    const share = shares.get(person) ?? { person, items: [], total: 0 };
    share.items.push({ name: line.name, quantity });
    share.total += quantity * line.unitPrice;
    shares.set(person, share);
  };
  for (const line of lines) {
    const others = Object.values(line.forPeople).reduce((sum, quantity) => sum + quantity, 0);
    give("You", line, line.quantity - others);
    for (const [person, quantity] of Object.entries(line.forPeople)) give(person, line, quantity);
  }
  return [...shares.values()].sort((a, b) => Number(b.person === "You") - Number(a.person === "You"));
}
