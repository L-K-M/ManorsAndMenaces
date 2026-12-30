import { describe, expect, it } from "vitest";
import { runAiUntilHuman } from "@manors-menaces/ai";
import type { SeatConfig } from "@manors-menaces/protocol";
import { RULESET_VERSION, createRng, hashState, mvpRuleset, seedRng, standardRuleset, type GameState, type RulesetConfig } from "@manors-menaces/rules";
import { engineFor, mapFor } from "../src/lib/game/engine.js";
import { ReplayPlayer } from "../src/lib/game/replayPlayer.js";
import { replayHistory } from "../src/lib/game/replay.js";

/** Time for a test in which the AI plays a whole standard match first: seconds here, more on a busy CI machine. */
const MATCH_TIMEOUT_MS = 30_000;

/** A finished game with its full command history, played by the AI. */
function finishedMatch(seed: string, playerCount: number, ruleset: RulesetConfig) {
  const engine = engineFor("greenvale");
  const names = ["Ysolde", "Wat", "Maud", "Ruth"].slice(0, playerCount);
  const seats: SeatConfig[] = names.map((displayName, i) => ({ playerId: `P${i + 1}`, displayName, kind: "human", color: i }));
  const initial = engine.createGame({
    matchId: `local-${seed}`,
    seed,
    rulesetVersion: RULESET_VERSION,
    ruleset,
    players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })),
  });
  const rng = createRng(seedRng(`${seed}-ai`));
  const { state, commands } = runAiUntilHuman(engine, initial, () => true, () => ({ level: "normal", rng }), 20_000);
  expect(state.status).toBe("finished");
  return { engine, initial, commands, final: state };
}

/** Every state of a linear replay, for comparing against ReplayPlayer seeks. */
function allStates(engine: ReturnType<typeof engineFor>, initial: GameState, commands: readonly import("@manors-menaces/rules").GameCommand[]): GameState[] {
  const states: GameState[] = [initial];
  replayHistory(engine, initial, commands, (s) => states.push(s.after));
  return states;
}

describe("ReplayPlayer", () => {
  it("replays every command and reaches the saved state exactly", () => {
    const m = finishedMatch("rp-full", 3, standardRuleset(3, { targetRenown: 15 }));
    const player = new ReplayPlayer(m.engine, mapFor("greenvale"), m.initial, m.commands, m.final);
    expect(player.complete).toBe(true);
    expect(player.steps.length).toBe(m.commands.length);
    expect(hashState(player.stateAt(player.steps.length - 1))).toBe(hashState(m.final));
    expect(player.stateAt(-1)).toBe(m.initial);
    expect(player.lastRound).toBeGreaterThanOrEqual(player.firstRound);
  }, MATCH_TIMEOUT_MS);

  it("keeps one state per round and seeks to the same states as a linear replay", () => {
    const m = finishedMatch("rp-seek", 3, standardRuleset(3, { targetRenown: 15 }));
    const player = new ReplayPlayer(m.engine, mapFor("greenvale"), m.initial, m.commands, m.final);
    const reference = allStates(m.engine, m.initial, m.commands);
    const indices = [0, 1, Math.floor(m.commands.length / 3), Math.floor(m.commands.length / 2), m.commands.length - 1];
    // Plus every round start, where the kept states are used directly.
    for (const r of [player.firstRound, player.lastRound]) indices.push(player.roundStartIndex(r));
    for (const i of indices) {
      // reference[0] is the initial state; stateAt(i) is after command i.
      expect(hashState(player.stateAt(i)), `stateAt(${i})`).toBe(hashState(reference[i + 1]!));
      expect(player.roundOf(i)).toBe(Math.max(1, reference[i + 1]!.round));
    }
    // Round starts really are round boundaries.
    const startIdx = player.roundStartIndex(player.lastRound);
    expect(player.roundOf(startIdx)).toBe(player.lastRound);
    if (startIdx > 0) expect(player.roundOf(startIdx - 1)).toBeLessThan(player.lastRound);
  }, MATCH_TIMEOUT_MS);

  it("a history that stops early is incomplete but still browsable", () => {
    const m = finishedMatch("rp-short", 2, mvpRuleset(2));
    const truncated = m.commands.slice(0, Math.max(1, Math.floor(m.commands.length / 2)));
    const player = new ReplayPlayer(m.engine, mapFor("greenvale"), m.initial, truncated, m.final);
    expect(player.complete).toBe(false);
    expect(player.steps.length).toBe(truncated.length);
    const reference = allStates(m.engine, m.initial, truncated);
    expect(hashState(player.stateAt(truncated.length - 1))).toBe(hashState(reference[truncated.length]!));
  });

  it("accumulates the Chronicle step by step", () => {
    const m = finishedMatch("rp-log", 2, mvpRuleset(2));
    const player = new ReplayPlayer(m.engine, mapFor("greenvale"), m.initial, m.commands, m.final);
    expect(player.logAt(-1).length).toBeLessThanOrEqual(player.logAt(0).length);
    expect(player.logAt(player.steps.length - 1).length).toBeGreaterThan(player.logAt(-1).length);
    // The last entries name the winner, as the live Chronicle does.
    expect(player.logAt(player.steps.length - 1).some((e) => e.kind === "important" || e.kind === "omen")).toBe(true);
  });

  it("stays quick on a long match: one build, one state per round, fast seeks", () => {
    const m = finishedMatch("rp-perf", 3, standardRuleset(3, { targetRenown: 30 }));
    const buildStart = performance.now();
    const player = new ReplayPlayer(m.engine, mapFor("greenvale"), m.initial, m.commands, m.final);
    const buildMs = performance.now() - buildStart;
    const seeks = 120;
    const seekStart = performance.now();
    let acc = 0;
    for (let k = 0; k < seeks; k++) {
      const i = Math.floor(((k * 7919) % (player.steps.length + 1)) - 1 + 1) - 1; // spread over [-1, last]
      acc += hashState(player.stateAt(Math.max(-1, Math.min(player.steps.length - 1, i)))).length;
    }
    const seekMs = (performance.now() - seekStart) / seeks;
    console.log(`replay perf: ${m.commands.length} commands, ${player.lastRound - player.firstRound + 1} rounds, build ${buildMs.toFixed(0)} ms, seek ${seekMs.toFixed(2)} ms avg (${acc})`);
    expect(player.complete).toBe(true);
    expect(buildMs).toBeLessThan(15_000);
    expect(seekMs).toBeLessThan(50);
  }, MATCH_TIMEOUT_MS);
});
