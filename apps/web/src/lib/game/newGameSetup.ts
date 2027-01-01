// The last New Game setup (player count, island), remembered for the current
// app session so returning to New Game after a game starts where the last one
// did. Held in memory, not localStorage: a page reload starts fresh, which
// keeps the form predictable and stops a remembered island from surprising
// someone who explicitly reloaded. The rules mode is deliberately not
// remembered — it is a per-game choice, and pre-selecting it overrode the
// form's default in ways that broke both tests and returning players'
// expectations. Your name and Renown goal are remembered separately
// (playerName.ts, renownGoal.ts); other people's typed names are never stored.

import { ISLANDS } from "@manors-menaces/content";

export interface NewGameSetup {
  count: number;
  island: string;
}

const DEFAULTS: NewGameSetup = { count: 3, island: "" };
let lastSetup: NewGameSetup | null = null;

/**
 * The setup you last started a game with this session, or the defaults.
 * Anything the content no longer offers (an island that was removed) falls
 * back to the default instead of breaking the form.
 */
export function rememberedSetup(): NewGameSetup {
  if (!lastSetup) return { ...DEFAULTS };
  return {
    count: [2, 3, 4].includes(lastSetup.count) ? lastSetup.count : DEFAULTS.count,
    island: ISLANDS.some((i) => i.id === lastSetup!.island) ? lastSetup.island : DEFAULTS.island,
  };
}

export function rememberSetup(setup: NewGameSetup): void {
  lastSetup = { ...setup };
}
