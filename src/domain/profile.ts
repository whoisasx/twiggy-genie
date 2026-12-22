import { ALLERGENS, CITIES, type Allergen, type City, type Diet } from "./types";

const clean = (value: string) => value.trim().toLowerCase().replace(/[\s-]+/g, "_");

const DIET_ALIASES: Record<string, Diet> = {
  veg: "veg",
  vegetarian: "veg",
  jain: "jain",
  eggetarian: "eggetarian",
  egg: "eggetarian",
  nonveg: "nonveg",
  non_veg: "nonveg",
  non_vegetarian: "nonveg",
};

/** One everyday word can mean several labels: "nuts" must block peanuts and tree nuts. */
const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  tree_nuts: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  milk: ["dairy"],
  lactose: ["dairy"],
  wheat: ["gluten"],
  soya: ["soy"],
  soybean: ["soy"],
  eggs: ["egg"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
};

export function parseDiet(input: string): Diet | null {
  const key = clean(input);
  return Object.hasOwn(DIET_ALIASES, key) ? DIET_ALIASES[key] : null;
}

export function parseCity(input: string): City | null {
  const wanted = clean(input);
  if (wanted === "bangalore") return "Bengaluru";
  return CITIES.find((city) => clean(city) === wanted) ?? null;
}

/**
 * Turns user words into allergen labels. Anything we cannot check is returned in `unknown`,
 * and callers must refuse it: silently dropping an allergy would be dangerous.
 */
export function parseAllergens(input: string[]): { allergens: Allergen[]; unknown: string[] } {
  const found = new Set<Allergen>();
  const unknown: string[] = [];
  for (const raw of input) {
    const word = clean(raw);
    if (!word) continue;
    const exact = ALLERGENS.find((allergen) => allergen === word);
    const matches = exact ? [exact] : Object.hasOwn(ALLERGEN_ALIASES, word) ? ALLERGEN_ALIASES[word] : null;
    if (matches) matches.forEach((allergen) => found.add(allergen));
    else unknown.push(raw.trim());
  }
  return { allergens: [...found], unknown };
}
