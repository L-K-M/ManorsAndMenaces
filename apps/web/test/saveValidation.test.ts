import { beforeAll, describe, expect, it, vi } from "vitest";
import { SAVE_SCHEMA_VERSION, type SaveFile, type SeatConfig } from "@manors-menaces/protocol";
import { RULESET_VERSION, mvpRuleset, type GameState } from "@manors-menaces/rules";
import { engineFor } from "../src/lib/game/engine.js";
// saveValidation is pure (currentActor lives in actor.js, not the runes
// module), so it imports statically, without faking `$state`.
import { checkSave } from "../src/lib/game/saveValidation.js";

type SessionModule = typeof import("../src/lib/game/session.svelte.js");
let GameSession: SessionModule["GameSession"];

beforeAll(async () => {
  // Only the session itself is a runes module: outside the Svelte compiler
  // `$state` is an ordinary global call, so the identity stands in for it.
  const identity = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(identity, { raw: identity }));
  ({ GameSession } = await import("../src/lib/game/session.svelte.js"));
});

const engine = engineFor("greenvale");

const seats: SeatConfig[] = [
  { playerId: "P1", displayName: "Alice", kind: "human", color: 0 },
  { playerId: "P2", displayName: "Bertram", kind: "human", color: 1 },
];

function validSave(): SaveFile {
  const state = engine.createGame({
    matchId: "local-v",
    seed: "v",
    rulesetVersion: RULESET_VERSION,
    ruleset: mvpRuleset(2),
    players: [
      { id: "P1", displayName: "Alice" },
      { id: "P2", displayName: "Bertram" },
    ],
  });
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    rulesetVersion: RULESET_VERSION,
    savedAt: "2026-01-01T00:00:00.000Z",
    mapId: "greenvale",
    seats,
    initialState: state,
    state,
    commandHistory: [],
  };
}

describe("checkSave", () => {
  it("accepts a well-formed save with no warning", () => {
    expect(checkSave(validSave())).toEqual({ ok: true, warning: null });
  });

  it("warns — but still opens — a save from another ruleset version", () => {
    const save = { ...validSave(), rulesetVersion: "0.0.1" };
    expect(checkSave(save)).toEqual({ ok: true, warning: "ui.save_other_ruleset" });
  });

  it("refuses a save naming an unknown map", () => {
    const save = { ...validSave(), mapId: "no-such-island@layout" };
    expect(checkSave(save)).toEqual({ ok: false, reason: "ui.save_unknown_map" });
    // Without the check, opening it throws inside fromSave — the unhandled
    // rejection this gate prevents.
    expect(() => GameSession.fromSave(save)).toThrow(/Unknown map/);
  });

  it("refuses saves whose seats do not match the state's players one-to-one", () => {
    expect(checkSave({ ...validSave(), seats: [] })).toEqual({ ok: false, reason: "ui.save_bad_seats" });
    expect(checkSave({ ...validSave(), seats: [...seats, { playerId: "P3", displayName: "Ghost", kind: "human" as const, color: 2 }] })).toEqual({
      ok: false,
      reason: "ui.save_bad_seats",
    });
    expect(checkSave({ ...validSave(), seats: seats.slice(0, 1) })).toEqual({ ok: false, reason: "ui.save_bad_seats" });
  });

  it("rejects a repeated turn and an actor without a seat", () => {
    const save = validSave();
    const state = { ...save.state, turnOrder: ["P1", "P1"] };
    expect(checkSave({ ...save, state })).toEqual({ ok: false, reason: "ui.save_bad_seats" });
    const ghost = { ...save.state.players.P1!, id: "P9" };
    const unseated = { ...save.state, activePlayerId: ghost.id, players: { ...save.state.players, P9: ghost } };
    expect(checkSave({ ...save, state: unseated }).ok).toBe(false);
  });

  it("refuses a save whose state is missing a player or a live actor", () => {
    const missing = validSave();
    delete (missing.state.players as Record<string, unknown>).P2;
    expect(checkSave(missing)).toEqual({ ok: false, reason: "ui.save_corrupt" });
    const noActor = validSave();
    (noActor.state as GameState & { activePlayerId: string }).activePlayerId = "P9";
    expect(checkSave(noActor)).toEqual({ ok: false, reason: "ui.save_corrupt" });
  });

  it("refuses a save whose opening Chronicle cannot be derived", () => {
    const save = validSave();
    (save.initialState as { pending: unknown }).pending = { kind: "charge", playerId: "P1", chargeIds: null };
    expect(checkSave(save)).toEqual({ ok: false, reason: "ui.save_corrupt" });
  });
});
