// Validates a save before it is opened (spec §63). Stored data is untrusted:
// older builds, other tabs, hand-edited files. A hard failure keeps the save in
// the list but refuses to open it (opening it could crash on an unknown map or
// leave a stuck game whose seat nobody plays); a different ruleset version is
// only a warning, because rejecting it would wipe every save at each balance
// bump. Pure; App.svelte turns the reasons into translated messages.

import { mapById } from "@manors-menaces/content";
import type { SaveFile } from "@manors-menaces/protocol";
import { RULESET_VERSION, getLegalActions } from "@manors-menaces/rules";
import { currentActor } from "./actor.js";
import { engineFor, mapFor } from "./engine.js";
import { openingLog } from "./log.js";

export type SaveCheck =
  /** Opens; `warning` is an i18n key to note in the Chronicle, or null. */
  | { ok: true; warning: string | null }
  /** Refuses to open; `reason` is an i18n key shown in the Load dialog. */
  | { ok: false; reason: string };

/**
 * What a save needs to open: a known map, seats one-to-one with the state's
 * players, a live actor the engine accepts, and a readable opening Chronicle.
 */
export function checkSave(save: SaveFile): SaveCheck {
  // A save is untrusted input: anything unexpected inside it is "corrupt",
  // never an exception the caller has to catch.
  try {
    if (!mapById(save.mapId)) return { ok: false, reason: "ui.save_unknown_map" };
    const turnOrder = save.state.turnOrder ?? [];
    const seatIds = (save.seats ?? []).map((s) => s.playerId);
    const seated = new Set(seatIds);
    const oneToOne = seated.size > 0 && seated.size === seatIds.length && seated.size === turnOrder.length && new Set(turnOrder).size === seated.size && turnOrder.every((id) => seated.has(id));
    if (!oneToOne) return { ok: false, reason: "ui.save_bad_seats" };
    if (turnOrder.some((id) => !save.state.players[id])) return { ok: false, reason: "ui.save_corrupt" };
    const actor = currentActor(save.state);
    if (save.state.status !== "finished" && (!actor || !seated.has(actor) || !save.state.players[actor])) return { ok: false, reason: "ui.save_corrupt" };
    if (actor) getLegalActions(engineFor(save.mapId).ctx, save.state, actor);
    // fromSave derives the opening Chronicle from this; a malformed pending
    // decision would throw there.
    openingLog(save.initialState, mapFor(save.mapId));
    return { ok: true, warning: save.rulesetVersion === RULESET_VERSION ? null : "ui.save_other_ruleset" };
  } catch {
    return { ok: false, reason: "ui.save_corrupt" };
  }
}
