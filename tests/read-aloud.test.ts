import { describe, expect, it } from "vitest";
import { forSpeech, pickVoice, takeSentences, toneFor } from "@/ui/read-aloud";

describe("replies read aloud", () => {
  it("drops markdown and says prices as words", () => {
    expect(forSpeech("Two options:\n\n- **Masala Dosa** at Dosa Co 25, ₹272\n- *Idli*, ₹1,250")).toBe("Two options: Masala Dosa at Dosa Co 25, 272 rupees. Idli, 1250 rupees");
  });

  it("keeps a long reply short and says where the rest is", () => {
    const spoken = forSpeech("This is one sentence of a long reply. ".repeat(40));
    expect(spoken.length).toBeLessThan(760);
    expect(spoken.endsWith("The rest is on the screen.")).toBe(true);
  });

  it("says each sentence as soon as it is complete, and never cuts a price or rating in two", () => {
    expect(takeSentences("Great pick! The dosa is ₹1.5 off, rated 4.8. Shall I")).toEqual({
      sentences: ["Great pick!", "The dosa is ₹1.5 off, rated 4.8."], rest: " Shall I",
    });
    expect(takeSentences("Still writing")).toEqual({ sentences: [], rest: "Still writing" });
    expect(takeSentences("One\nTwo. ").sentences).toEqual(["One", "Two."]);
  });

  it("prefers a natural Indian English voice, and a Hindi one for Hindi script", () => {
    const voices = [
      { name: "Microsoft David", lang: "en-US" }, { name: "Microsoft Heera", lang: "en-IN" },
      { name: "Microsoft Neerja Online (Natural)", lang: "en-IN" }, { name: "Google हिन्दी", lang: "hi-IN" },
    ];
    expect(pickVoice(voices, false)?.name).toBe("Microsoft Neerja Online (Natural)");
    expect(pickVoice(voices, true)?.name).toBe("Google हिन्दी");
    expect(pickVoice([{ name: "Anna", lang: "de-DE" }], false)).toBeUndefined();
  });

  it("would rather have a natural voice with another accent than a flat one with the right accent", () => {
    const voices = [{ name: "Microsoft Heera - English (India)", lang: "en-IN" }, { name: "Google UK English Female", lang: "en-GB" }];
    expect(pickVoice(voices, false)?.name).toBe("Google UK English Female");
    expect(pickVoice([voices[0]], false)?.name).toBe("Microsoft Heera - English (India)");
  });

  it("lifts its voice for a question, brightens for good news, and smooths what a voice stumbles on", () => {
    expect(toneFor("Shall I place the order?").pitch).toBeGreaterThan(toneFor("The total is 544 rupees.").pitch);
    expect(toneFor("Great pick!").rate).toBeGreaterThan(toneFor("Shall I place the order?").rate);
    expect(forSpeech("Chole Bhature (Regular) – ₹272, about 26 min & no dairy.")).toBe("Chole Bhature, Regular, 272 rupees, about 26 minutes and no dairy.");
  });
});
