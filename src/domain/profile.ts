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

/**
 * One everyday word can mean several labels: "nuts" must block peanuts and tree nuts.
 * Keys are written without spaces and in the singular; `allergenKey` brings user words to that form.
 */
const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  peanut: ["peanut"], groundnut: ["peanut"], moongphali: ["peanut"],
  nut: ["peanut", "tree_nut"],
  treenut: ["tree_nut"], cashew: ["tree_nut"], kaju: ["tree_nut"], almond: ["tree_nut"], badam: ["tree_nut"], walnut: ["tree_nut"],
  pistachio: ["tree_nut"], pista: ["tree_nut"], hazelnut: ["tree_nut"], pecan: ["tree_nut"],
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"], paneer: ["dairy"], butter: ["dairy"], ghee: ["dairy"],
  curd: ["dairy"], dahi: ["dairy"], yogurt: ["dairy"], yoghurt: ["dairy"], cream: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"], atta: ["gluten"], barley: ["gluten"], rye: ["gluten"], celiac: ["gluten"], coeliac: ["gluten"],
  soy: ["soy"], soya: ["soy"], soybean: ["soy"], soyabean: ["soy"], tofu: ["soy"],
  egg: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"], lobster: ["shellfish"], crustacean: ["shellfish"],
  // The menu data has no label for fish, so "seafood" can only promise the shellfish part.
  seafood: ["shellfish"],
};

/** "Tree nuts", "tree-nut allergy" and "TREENUTS" all become "treenut". */
function allergenKey(word: string): string | null {
  const bare = word.toLowerCase().replace(/\b(?:allerg(?:y|ies|ic)|intoleran(?:t|ce)|free|products?|sauce|to|no|any|all)\b/g, "").replace(/[^a-z]/g, "");
  return [bare, bare.replace(/s$/, ""), bare.replace(/es$/, "")].find((key) => Object.hasOwn(ALLERGEN_ALIASES, key)) ?? null;
}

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
  // One entry may hold several: "peanut;dairy" is how the contest's own data writes a list.
  for (const raw of input.flatMap((entry) => entry.split(/[,;/&|+]|\band\b/i))) {
    if (!/[a-z]/i.test(raw)) continue;
    const key = allergenKey(raw);
    if (key) ALLERGEN_ALIASES[key].forEach((allergen) => found.add(allergen));
    else unknown.push(raw.trim());
  }
  return { allergens: ALLERGENS.filter((allergen) => found.has(allergen)), unknown };
}
