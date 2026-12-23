import { describe, expect, it } from "vitest";
import { forSpeech } from "@/ui/read-aloud";

describe("replies read aloud", () => {
  it("drops markdown and says prices as words", () => {
    expect(forSpeech("Two options:\n\n- **Masala Dosa** at Dosa Co 25, ₹272\n- *Idli*, ₹1,250")).toBe("Two options: Masala Dosa at Dosa Co 25, 272 rupees. Idli, 1250 rupees");
  });

  it("keeps a long reply short and says where the rest is", () => {
    const spoken = forSpeech("This is one sentence of a long reply. ".repeat(40));
    expect(spoken.length).toBeLessThan(760);
    expect(spoken.endsWith("The rest is on the screen.")).toBe(true);
  });
});
