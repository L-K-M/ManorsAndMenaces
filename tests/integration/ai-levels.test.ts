import { describe, expect, it } from "vitest";
import { runAiUntilHuman, type AiLevel } from "@manors-menaces/ai";
import { rulesContentFor } from "@manors-menaces/content";
import { createRng, createRulesEngine, seedRng, standardRuleset, RULESET_VERSION, type GameState } from "@manors-menaces/rules";

const engine = createRulesEngine(rulesContentFor());

/**
 * One game with a different AI level per seat, as `pnpm simulate --seats
 * easy,normal,hard --rotate` plays them. Each step's command is applied once,
 * inside runAiUntilHuman, and its events and decision time come back with it.
 */
function playMixedSeats(seed: string, levels: AiLevel[], maxRounds = 40): { final: GameState; events: number; decisions: number } {
  let s = engine.createGame({
    matchId: `m-${seed}`,
    seed,
    rulesetVersion: RULESET_VERSION,
    ruleset: standardRuleset(levels.length, { targetRenown: 15 }),
    players: levels.map((_, n) => ({ id: `P${n + 1}`, displayName: `P${n + 1}` })),
  });
  const rng = createRng(seedRng(`ai-${seed}`));
  let events = 0;
  let decisions = 0;
  for (let step = 0; step < 20000 && s.status !== "finished" && s.round <= maxRounds; step++) {
    const r = runAiUntilHuman(engine, s, () => true, (id) => ({ level: levels[s.turnOrder.indexOf(id)] ?? "normal", rng }), 1, () => performance.now());
    if (r.commands.length === 0) break;
    expect(r.events).toHaveLength(r.commands.length);
    expect(r.decisionMs).toHaveLength(r.commands.length);
    events += r.events[0]?.length ?? 0;
    decisions += r.decisionMs.length;
    expect(r.decisionMs.every((ms) => ms >= 0)).toBe(true);
    s = r.state;
  }
  return { final: s, events, decisions };
}

describe("mixed AI levels in one game", () => {
  it("hard,normal,easy finish and report per-step events and latency", () => {
    const { final, events, decisions } = playMixedSeats("mixed-1", ["hard", "normal", "easy"]);
    expect(final.status).toBe("finished");
    expect(final.round).toBeLessThanOrEqual(40);
    expect(events).toBeGreaterThan(0);
    expect(decisions).toBeGreaterThan(0);
  }, 60_000);

  it("two hard seats against one easy finish", () => {
    const { final } = playMixedSeats("mixed-2", ["hard", "hard", "easy"]);
    expect(final.status).toBe("finished");
  }, 60_000);
});
