// Who must act next. Pure, so modules that must not pull in the session's
// runes (saveValidation, tests) can use it too.

import type { GameState, PlayerId } from "@manors-menaces/rules";

/** Who must act next: reaction, prophecy and Charge (§27A) decisions come before the active player. */
export function currentActor(state: GameState): PlayerId | null {
  if (state.status === "finished") return null;
  if (state.pending?.kind === "reaction") return state.pending.eligiblePlayerIds[0] ?? null;
  if (state.pending?.kind === "prophecy" || state.pending?.kind === "charge") return state.pending.playerId;
  return state.activePlayerId;
}
