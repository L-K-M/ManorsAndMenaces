// Play-style personalities for the named rivals (content `RIVALS` ids): each
// overrides a few evaluator weights, so the six rivals do not all play the
// same game even at the same difficulty level (ANALYSIS `ai-idea-personalities-advisor`).
// Ids are plain strings so this package does not depend on content; unknown
// or absent ids mean the default weights.

import type { AiWeights } from "./evaluate.js";

export type WeightOverrides = Partial<AiWeights>;

/**
 * One profile per named rival, matched to its title. The overrides are
 * deliberate and small: enough to change what the rival prefers, not enough
 * to break the shared heuristics.
 */
export const RIVAL_PLAYSTYLES: Readonly<Record<string, WeightOverrides>> = {
  // "Measure twice. Build once." — wary of Menaces, likes having Sites to build on.
  lord_mumble: { menacePressureOnSelf: 1.6, buildOptions: 1.4, stock: 0.8 },
  // "Every road is a bridge if you charge enough." — grows the network above all.
  grum: { networkReach: 2.0, expansion: 2.0, buildOptions: 0.6 },
  // "Everything has a price. Yours is higher." — harvest and stock first.
  madame_quill: { nextHarvest: 1.8, stock: 1.3, denial: 0.25 },
  // "Why negotiate when you can notarise?" — aims trouble at whoever leads.
  sir_brash: { denial: 0.45, menacePressureOnOpponents: 0.5, rivalRoutes: 1.3, rivalRenown: 0.9 },
  // "There is an invoice." — hoards resources and cards, hates waste.
  tally_nib: { stock: 1.4, hand: 1.8, wasted: 1.4 },
  // "The turnips and I have an understanding." — quests and Menaces against rivals.
  lady_fennick: { questProgress: 2.2, menacePressureOnOpponents: 0.45, menacePressureOnSelf: 0.6 },
};

/** The weight overrides for a rival id, or undefined for the default play style. */
export function personalityWeights(rivalId: string | null | undefined): WeightOverrides | undefined {
  return rivalId ? RIVAL_PLAYSTYLES[rivalId] : undefined;
}
