export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export type City = (typeof CITIES)[number];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

/** The only allergens the dataset labels, so the only ones we can promise to check. */
export const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"] as const;
export type Allergen = (typeof ALLERGENS)[number];

/** The parts of a profile that the safety rules need. */
export interface SafetyProfile {
  diet: Diet;
  allergens: Allergen[];
  city: City;
  /** Rupees per order. Null means the user has not set one. */
  budget: number | null;
}

/** The parts of a dish that the safety rules need. */
export interface SafetyDish {
  id: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  allergens: Allergen[];
}
