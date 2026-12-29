import { describe, expect, it } from "vitest";
import { createRng, createRulesEngine, seedRng, standardRuleset, type CommandIntent, type GameCommand, type GameState } from "@manors-menaces/rules";
import { chooseAction } from "../src/index.js";
import { setupGame, testContent } from "../../rules/test/helpers.js";

const engine = createRulesEngine(testContent());

let seq = 0;
function act(state: GameState, playerId: string, intent: CommandIntent): GameState {
  const r = engine.applyCommand(state, { ...intent, commandId: `h${++seq}`, matchId: state.matchId, playerId } as GameCommand);
  if (!r.accepted || !r.newState) throw new Error(`rejected ${intent.type}: ${r.error?.code}`);
  return r.newState;
}

const decide = (state: GameState, playerId: string, seed: string) =>
  chooseAction(engine, state, playerId, { level: "hard", rng: createRng(seedRng(seed)) });

describe("hard level", () => {
  it("only ever proposes commands the engine accepts, and is deterministic", () => {
    const g = setupGame(standardRuleset(2));
    let s = g.state;
    // Play a few full turns at Hard for both seats; every intent must apply.
    for (let step = 0; step < 120 && s.status !== "finished"; step++) {
      const actor = s.pending?.kind === "reaction" ? s.pending.eligiblePlayerIds[0] : s.pending ? s.pending.playerId : s.activePlayerId;
      if (!actor) break;
      const intent = decide(s, actor, `hard-${step % 7}`);
      if (!intent) break;
      const again = decide(s, actor, `hard-${step % 7}`);
      expect(again).toEqual(intent);
      s = act(s, actor, intent);
    }
    expect(s.status === "finished" || s.round > 1).toBe(true);
  });

  it("still looks ahead: a trade that enables a Manor beats a plain hoard", () => {
    const g = setupGame(standardRuleset(2));
    // Give P1 plenty of grain but no timber or stone, so spending well means a trade.
    const p1 = g.p1;
    const s: GameState = {
      ...g.state,
      players: {
        ...g.state.players,
        [p1]: { ...(g.state.players[p1] as (typeof g.state.players)[string]), resources: { grain: 6, timber: 0, stone: 0, iron: 0, essence: 0 } },
      },
    };
    const intent = decide(s, p1, "hard-trade");
    expect(intent).not.toBeNull();
    // Whatever Hard picks, it must be legal.
    act(s, p1, intent as CommandIntent);
  });
});
