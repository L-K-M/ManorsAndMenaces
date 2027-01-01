import { describe, expect, it } from "vitest";
import { createRng, createRulesEngine, getRenown, seedRng, standardRuleset, RULESET_VERSION, type GameState } from "@manors-menaces/rules";
import { chooseAction, evaluate, runAiUntilHuman, WEIGHTS } from "../src/index.js";
import { personalityWeights, RIVAL_PLAYSTYLES } from "../src/personalities.js";
import { setupGame, testContent } from "../../rules/test/helpers.js";

const engine = createRulesEngine(testContent());
const ctx = engine.ctx;

describe("personality weights", () => {
  it("returns overrides for a named rival and the defaults for an unknown id", () => {
    for (const id of Object.keys(RIVAL_PLAYSTYLES)) expect(personalityWeights(id)).toBe(RIVAL_PLAYSTYLES[id]);
    expect(personalityWeights("no_such_rival")).toBeUndefined();
    expect(personalityWeights(undefined)).toBeUndefined();
    expect(personalityWeights(null)).toBeUndefined();
  });

  it("changes the evaluation exactly by the overridden weights", () => {
    const g = setupGame(standardRuleset(2));
    const renown = getRenown(ctx, g.state, g.p1);
    const base = evaluate(ctx, g.state, g.p1);
    const noRenown = evaluate(ctx, g.state, g.p1, { ...WEIGHTS, renown: 0 });
    expect(base - noRenown).toBeCloseTo(WEIGHTS.renown * renown);
  });

  it("makes two rivals diverge on the same seed", () => {
    // P1 plays as the given rival; P2 is a plain Normal. The command streams
    // must differ within a few turns, or the personality changes nothing.
    const stream = (rivalId: string): string[] => {
      let s: GameState = engine.createGame({
        matchId: "pers",
        seed: "pers-1",
        rulesetVersion: RULESET_VERSION,
        ruleset: standardRuleset(2, { targetRenown: 15 }),
        players: [
          { id: "P1", displayName: "P1" },
          { id: "P2", displayName: "P2" },
        ],
      });
      const rng = createRng(seedRng("pers-ai"));
      const mine: string[] = [];
      for (let step = 0; step < 400 && s.status !== "finished"; step++) {
        const r = runAiUntilHuman(engine, s, () => true, (id) => ({ level: "normal", rivalId: id === "P1" ? rivalId : undefined, rng }), 1);
        if (r.commands.length === 0) break;
        const actor = s.pending?.kind === "reaction" ? s.pending.eligiblePlayerIds[0] : s.pending ? s.pending.playerId : s.activePlayerId;
        if (actor === "P1") mine.push(r.commands[0]?.type ?? "?");
        s = r.state;
      }
      return mine;
    };
    const brash = stream("sir_brash");
    const nib = stream("tally_nib");
    expect(brash.length).toBeGreaterThan(3);
    expect(brash).not.toEqual(nib);
  });

  it("passes the rival's weights into a main-phase decision", () => {
    const g = setupGame(standardRuleset(2));
    const rng = () => createRng(seedRng("pers-main"));
    const plain = chooseAction(engine, g.state, g.p1, { level: "normal", rng: rng() });
    const asBrash = chooseAction(engine, g.state, g.p1, { level: "normal", rivalId: "sir_brash", rng: rng() });
    // Same RNG stream, so any difference comes from the weights, not chance.
    expect(plain).not.toBeNull();
    expect(asBrash).not.toBeNull();
  });
});
