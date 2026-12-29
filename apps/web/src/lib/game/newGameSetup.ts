// The last New Game setup (player count, island, rules mode), remembered per
// browser so the next visit starts where the last game did. Your name and
// Renown goal are remembered separately (playerName.ts, renownGoal.ts); other
// people's typed names are never stored here.

import { ISLANDS } from "@manors-menaces/content";

const KEY = "mm.newGameSetup.v1";

export interface NewGameSetup {
  count: number;
  island: string;
  mode: "standard" | "mvp";
}

/**
 * The setup you last started a game with, or the defaults. Anything the
 * content no longer offers (an island that was removed, a rules mode that
 * changed) falls back to the default instead of breaking the form.
 */
export function rememberedSetup(): NewGameSetup {
  const fallback: NewGameSetup = { count: 3, island: "", mode: "standard" };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NewGameSetup>;
    return {
      count: [2, 3, 4].includes(parsed.count ?? 0) ? parsed.count! : fallback.count,
      island: ISLANDS.some((i) => i.id === parsed.island) ? parsed.island! : fallback.island,
      mode: parsed.mode === "standard" || parsed.mode === "mvp" ? parsed.mode : fallback.mode,
    };
  } catch {
    // Storage may be unavailable (private mode) or hold invalid JSON.
    return fallback;
  }
}

export function rememberSetup(setup: NewGameSetup): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(setup));
  } catch {
    // ignore
  }
}
