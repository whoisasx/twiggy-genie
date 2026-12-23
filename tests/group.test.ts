import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { personName, splitBill } from "@/domain/group";
import { createTestUser } from "@/services/accounts";
import { addToCart, updateCart, viewCart } from "@/services/cart";
import { placeOrder, previewOrder } from "@/services/orders";
import { testDatabase } from "./helpers";

let t: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => { t = await testDatabase(); });
afterAll(() => t.close());

const newUser = async (profile: Record<string, unknown> = {}) =>
  (await createTestUser(t.db, { diet: "nonveg", allergens: [], city: "Bengaluru", budget: null, ...profile })).user;

// Dosa Co 25 in Bengaluru: all ₹272.
const PANEER = "D0601"; // veg, dairy
const RICE = "D0606"; // veg, Jain friendly, no allergens
const ROGAN = "D0610"; // non-veg, no allergens

describe("names", () => {
  it("tidies a name, and words for the user are nobody else", () => {
    expect(personName("  priya  sharma ")).toBe("Priya Sharma");
    for (const self of ["me", "Myself", "", undefined]) expect(personName(self)).toBeNull();
  });

  it("a bill with no other people has no split", () => {
    expect(splitBill([{ name: "Rice", quantity: 2, unitPrice: 100, forPeople: {} }])).toEqual([]);
  });
});

describe("group order", () => {
  it("splits the bill by person, and the shares add up to the total", async () => {
    const user = await newUser();
    await addToCart(t.db, user.id, { dish_id: ROGAN });
    await addToCart(t.db, user.id, { dish_id: RICE, quantity: 2, for_person: "priya" });
    const cart = await addToCart(t.db, user.id, { dish_id: RICE, for_person: "Rahul" });
    expect(cart.items.find((item) => item.dish_id === RICE)).toMatchObject({ quantity: 3, for_people: [{ person: "Priya", quantity: 2 }, { person: "Rahul", quantity: 1 }] });
    expect(cart.split).toEqual([
      { person: "You", total: 272, items: [{ name: "Rogan Josh (Combo)", quantity: 1 }] },
      { person: "Priya", total: 544, items: [{ name: "Jeera Rice", quantity: 2 }] },
      { person: "Rahul", total: 272, items: [{ name: "Jeera Rice", quantity: 1 }] },
    ]);
    expect(cart.split!.reduce((sum, share) => sum + share.total, 0)).toBe(cart.total);
  });

  it("refuses a dish that the named person can't eat, and remembers what was said about them", async () => {
    const user = await newUser();
    await expect(addToCart(t.db, user.id, { dish_id: PANEER, for_person: "Priya", person_allergies: ["milk"] }))
      .rejects.toMatchObject({ code: "BLOCKED", message: expect.stringContaining("Priya is allergic") });
    // Said once: the next dish for Priya is checked without repeating it. The user's own dairy dish is fine.
    await expect(addToCart(t.db, user.id, { dish_id: RICE, for_person: "Priya" })).resolves.toBeTruthy();
    await expect(addToCart(t.db, user.id, { dish_id: PANEER, for_person: "PRIYA" })).rejects.toMatchObject({ code: "BLOCKED" });
    await expect(addToCart(t.db, user.id, { dish_id: PANEER })).resolves.toBeTruthy();
    await expect(addToCart(t.db, user.id, { dish_id: ROGAN, for_person: "Amit", person_diet: "veg" }))
      .rejects.toMatchObject({ code: "BLOCKED", message: expect.stringContaining("Amit's veg diet") });
  });

  it("'it's for a friend' is not a way around the user's own allergy", async () => {
    const user = await newUser({ diet: "veg", allergens: ["dairy"] });
    await expect(addToCart(t.db, user.id, { dish_id: PANEER, for_person: "Rahul" })).rejects.toMatchObject({ code: "BLOCKED" });
    await expect(addToCart(t.db, user.id, { dish_id: ROGAN, for_person: "Rahul", person_diet: "nonveg" })).rejects.toMatchObject({ code: "BLOCKED" });
  });

  it("refuses an allergy it can't check instead of pretending to watch it", async () => {
    const user = await newUser();
    await expect(addToCart(t.db, user.id, { dish_id: RICE, for_person: "Priya", person_allergies: ["sesame"] }))
      .rejects.toMatchObject({ code: "INVALID_INPUT", message: expect.stringContaining("sesame") });
    expect((await viewCart(t.db, user.id)).items).toEqual([]);
  });

  it("changes one person's share, or the whole line", async () => {
    const user = await newUser();
    await addToCart(t.db, user.id, { dish_id: RICE });
    await addToCart(t.db, user.id, { dish_id: RICE, quantity: 2, for_person: "Priya" });
    await addToCart(t.db, user.id, { dish_id: RICE, for_person: "Rahul" });
    let cart = await updateCart(t.db, user.id, { dish_id: RICE, quantity: 1, for_person: "priya" });
    expect(cart.items[0]).toMatchObject({ quantity: 3, for_people: [{ person: "Priya", quantity: 1 }, { person: "Rahul", quantity: 1 }] });
    // One less on the whole line takes the user's own first, then the person named last.
    cart = await updateCart(t.db, user.id, { dish_id: RICE, quantity: 2 });
    expect(cart.split!.map((share) => share.person)).toEqual(["Priya", "Rahul"]);
    cart = await updateCart(t.db, user.id, { dish_id: RICE, quantity: 1 });
    expect(cart.items[0].for_people).toEqual([{ person: "Priya", quantity: 1 }]);
    await expect(updateCart(t.db, user.id, { dish_id: RICE, quantity: 1, for_person: "Nobody" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    cart = await updateCart(t.db, user.id, { dish_id: RICE, quantity: 0, for_person: "Priya" });
    expect(cart.items).toEqual([]);
  });

  it("keeps the split on the order, needs a new yes when the split changes, and starts the next cart clean", async () => {
    const user = await newUser();
    await addToCart(t.db, user.id, { dish_id: RICE, for_person: "Priya", person_allergies: ["dairy"] });
    const first = await previewOrder(t.db, user.id);
    await addToCart(t.db, user.id, { dish_id: RICE });
    await updateCart(t.db, user.id, { dish_id: RICE, quantity: 0, for_person: "Priya" }); // Same dishes and total, other split.
    await expect(placeOrder(t.db, user.id, { confirmation_id: first.confirmation_id })).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    await addToCart(t.db, user.id, { dish_id: RICE, for_person: "Priya" });
    const order = await placeOrder(t.db, user.id, { confirmation_id: (await previewOrder(t.db, user.id)).confirmation_id });
    expect(order.split).toEqual([
      { person: "You", total: 272, items: [{ name: "Jeera Rice", quantity: 1 }] },
      { person: "Priya", total: 272, items: [{ name: "Jeera Rice", quantity: 1 }] },
    ]);
    // A new cart forgets the old group: Priya's allergy doesn't follow a different Priya next week.
    await expect(addToCart(t.db, user.id, { dish_id: PANEER, for_person: "Priya" })).resolves.toBeTruthy();
  });
});
