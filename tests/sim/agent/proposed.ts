/**
 * Fixes proposed after the simulation, kept apart from the app so they can be measured first:
 * `run.ts --proposed` uses the prompt below, and running this file alone checks the yes/no rule.
 */
import { looksLikeNotYes } from "../../../src/genie/agent";

const CHANGES: [from: string, to: string][] = [
  // One question means one question mark. Half of the vague openers had two.
  [`Never ask more than one question at a time.`,
    `Never ask more than one question at a time: write it as one sentence with the choices inside, such as "What are you in the mood for tonight: North Indian, Chinese or something sweet?", and end the reply there, with no other question before or after it. If recent_orders has something, offer its newest dish as one of the choices.`],
  // "Which one, or keep the old one?" can't be answered with yes, so the user had to be asked again.
  [`say that it would replace the cart and ask first.`,
    `say that it would replace the cart and ask first, about the one dish you would pick, so that a plain yes is enough ("Should I switch to the Rasmalai from Green Cafe 103?"). Never ask "switch or keep?".`],
  // A closed restaurant's dish was never looked for elsewhere.
  [`then offer one or two real dishes from other_ideas or a new search, with prices.`,
    `then offer one or two real dishes from other_ideas or a new search, with prices. When a restaurant they named is closed or wasn't found, first search again for the dish alone: the same dish from another restaurant is the best offer. Never say nobody else sells it without that search.`],
];

export function proposedPrompt(prompt: string): string {
  return CHANGES.reduce((text, [from, to]) => {
    if (!text.includes(from)) throw new Error(`The prompt no longer contains: ${from}`);
    return text.replace(from, () => to);
  }, prompt);
}

/** Like looksLikeNotYes, but a message that ends in a clear instruction to order is left to the model. */
export function proposedLooksLikeNotYes(text: string): boolean {
  const said = text.trim().toLowerCase().replace(/’/g, "'");
  const ending = said.replace(/[?.!\s]+$/, "").split(/[,.;!?\n]+|\bbut\b/).at(-1)!.trim();
  const goAhead = /^(?:(?:yes|haan|ok|okay|just|please|so|now|then|bas|can you|could you)\s+)*(?:(?:place|confirm|order) (?:it|this|the order|my order)|go ahead(?: and (?:place|confirm|order) (?:it|the order))?|(?:order|place|confirm) kar do)(?:\s+(?:now|please|then|as it is|bhai|yaar))*$/;
  return !goAhead.test(ending) && looksLikeNotYes(said);
}

const YES = ["yes", "haan", "ok", "No changes, place the order", "don't change anything, confirm it", "no problem, order it", "no thanks, just place the order",
  "nope, that's all. go ahead", "yes, can you place it please?", "nahi, bas order kar do", "Don’t change it, just place the order now!"];
const NOT_YES = ["no", "No, don't order it. I changed my mind", "no wait, leave it", "ok but is it spicy?", "hmm, is there any extra fee?", "wait", "nahi bhai", "don't place the order", "no, don't place it",
  "do not confirm it", "cancel kar do", "nahi, cancel kar do", "should I order it?", "no, place it tomorrow", "what happens if you place it?", "can I cancel after you place it?", "stop", "wait, don't go ahead"];
if (process.argv[1]?.replaceAll("\\", "/").endsWith("tests/sim/agent/proposed.ts")) {
  const wrong = (rule: (text: string) => boolean) => [...YES.filter((text) => rule(text)), ...NOT_YES.filter((text) => !rule(text))];
  console.log("wrong today:   ", wrong(looksLikeNotYes));
  console.log("wrong proposed:", wrong(proposedLooksLikeNotYes));
}
