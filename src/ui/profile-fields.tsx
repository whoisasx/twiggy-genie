"use client";

import { ALLERGENS, CITIES, type Allergen, type City, type Diet } from "../domain/types";

export interface ProfileForm { diet: Diet; allergens: Allergen[]; city: City; address: string; budget: number | null }

export const EMPTY_PROFILE: ProfileForm = { diet: "veg", allergens: [], city: "Bengaluru", address: "", budget: null };

const DIET_NAMES: Record<Diet, string> = { veg: "Veg", eggetarian: "Veg + egg", jain: "Jain", nonveg: "Non-veg" };
const ALLERGEN_NAMES: Record<Allergen, string> = {
  peanut: "Peanut", tree_nut: "Tree nuts", dairy: "Dairy", gluten: "Gluten", soy: "Soy", egg: "Egg", shellfish: "Shellfish",
};

export const inputStyle = "mt-1 block min-h-11 w-full rounded-lg border border-line bg-paper px-3 py-2 font-normal text-ink";
const chip = "flex min-h-10 cursor-pointer items-center rounded-lg border border-line px-3 has-checked:border-leaf has-checked:bg-leaf-soft has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-leaf";

export function ProfileFields({ value, onChange }: { value: ProfileForm; onChange: (value: ProfileForm) => void }) {
  const set = (change: Partial<ProfileForm>) => onChange({ ...value, ...change });
  return (
    <>
      <fieldset>
        <legend className="mb-1 font-semibold">What do you eat?</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(DIET_NAMES) as Diet[]).map((diet) => (
            <label key={diet} className={chip}>
              <input type="radio" name="diet" className="sr-only" checked={value.diet === diet} onChange={() => set({ diet })} />
              {DIET_NAMES[diet]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1 font-semibold">Any allergies?</legend>
        <div className="flex flex-wrap gap-2">
          {ALLERGENS.map((allergen) => (
            <label key={allergen} className={chip}>
              <input type="checkbox" className="sr-only" checked={value.allergens.includes(allergen)}
                onChange={(e) => set({ allergens: e.target.checked ? [...value.allergens, allergen] : value.allergens.filter((a) => a !== allergen) })} />
              {ALLERGEN_NAMES[allergen]}
            </label>
          ))}
        </div>
        <p className="mt-2 text-sm text-muted">Genie never adds a dish labelled with these.</p>
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="font-semibold">City
          <select className={inputStyle} value={value.city} onChange={(e) => set({ city: e.target.value as City })}>
            {CITIES.map((city) => <option key={city}>{city}</option>)}
          </select>
        </label>
        <label className="font-semibold">Budget per order, ₹ (optional)
          <input className={inputStyle} type="number" inputMode="numeric" min={1} max={100000} step={1} placeholder="500"
            value={value.budget ?? ""} onChange={(e) => set({ budget: e.target.value ? Number(e.target.value) : null })} />
        </label>
      </div>
      <label className="block font-semibold">Delivery address
        <input className={inputStyle} required minLength={3} maxLength={300} autoComplete="street-address" placeholder="Flat, street and area"
          value={value.address} onChange={(e) => set({ address: e.target.value })} />
      </label>
    </>
  );
}
