import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { rulesContentFor } from "@manors-menaces/content";
import { createRulesEngine, getRenown, hashState, type GameState } from "@manors-menaces/rules";
import { cardCount, checkHandsExplained, checkInvariants } from "./playoutInvariants.js";
import { applyReplayStep, changedFields, type ReplayFixture } from "./replayFixtureUtils.js";

const fixtureDir = fileURLToPath(new URL("../fixtures/replays/", import.meta.url));
const coverageFile = fileURLToPath(new URL("../fixtures/replay-coverage.json", import.meta.url));
const fixtures = readdirSync(fixtureDir)
  .filter((name) => name.endsWith(".json"))
  .sort()
  .map((name) => JSON.parse(readFileSync(join(fixtureDir, name), "utf8")) as ReplayFixture);

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const fields = (before: GameState, after: GameState): string => {
  const changed = changedFields(before, after);
  const shown = changed.slice(0, 16);
  return `${shown.join(", ") || "none"}${changed.length > shown.length ? ` ... ${changed.length - shown.length} more` : ""}`;
};

function replay(fixture: ReplayFixture): void {
  const engine = createRulesEngine(rulesContentFor(fixture.mapId));
  let state = engine.createGame(fixture.config);
  expect(hashState(state), `${fixture.name}: initial state`).toBe(fixture.initialHash);
  const cards = cardCount(state);
  for (const [index, step] of fixture.steps.entries()) {
    const before = state;
    let result: ReturnType<typeof applyReplayStep>;
    try {
      result = applyReplayStep(engine, state, step);
    } catch (error) {
      throw new Error(`${fixture.name}: replay failed at step ${index + 1} (${step.command.commandId} ${step.command.type}); changed fields before rejection: ${fields(before, state)}\n${message(error)}`, { cause: error });
    }
    state = result.newState;
    try {
      checkInvariants(state, cards, engine.ctx);
      if (step.kind === "command") checkHandsExplained(before, state, result.events);
    } catch (error) {
      throw new Error(`${fixture.name}: invariant failure after step ${index + 1} (${step.command.commandId} ${step.command.type}); changed fields: ${fields(before, state)}\n${message(error)}`, { cause: error });
    }
    const actual = hashState(state);
    if (actual !== step.hash) {
      throw new Error(
        `${fixture.name}: first divergence after step ${index + 1} (${step.command.commandId} ${step.command.type}); expected ${step.hash}, got ${actual}; changed fields in this step: ${fields(before, state)}; fixture recorded: ${step.changed.join(", ") || "none"}`,
      );
    }
    const checkpoint = fixture.roundHashes.find((round) => round.step === index + 1);
    if (checkpoint) expect(actual, `${fixture.name}: round ${checkpoint.round} checkpoint`).toBe(checkpoint.hash);
  }
  expect(hashState(state), `${fixture.name}: final hash`).toBe(fixture.final.hash);
  expect(state.status).toBe(fixture.final.status);
  expect(state.winnerId ?? null).toBe(fixture.final.winnerId);
  expect(state.round).toBe(fixture.final.round);
  const renown = Object.fromEntries(state.turnOrder.map((id) => [id, getRenown(engine.ctx, state, id)]));
  expect(renown).toEqual(fixture.final.renown);
  if (fixture.final.winnerId) expect(renown[fixture.final.winnerId]).toBe(fixture.final.winnerRenown);
}

describe("committed seeded replay fixtures", () => {
  it("replays every command with the playout invariants", () => {
    expect(fixtures.length).toBeGreaterThan(0);
    for (const fixture of fixtures) replay(fixture);
  }, 30_000);

  it("covers the required player counts, rule sets and islands", () => {
    expect(new Set(fixtures.map((fixture) => fixture.config.players.length))).toEqual(new Set([2, 3, 4]));
    expect(new Set(fixtures.map((fixture) => fixture.config.ruleset.name))).toEqual(new Set(["standard", "mvp"]));
    expect(new Set(fixtures.map((fixture) => fixture.mapId))).toEqual(new Set(["greenvale-coastal-v2", "ashmere", "brightwater"]));
  });

  it("covers every card and Menace", () => {
    const coverage = JSON.parse(readFileSync(coverageFile, "utf8")) as { uncoveredCards: string[]; uncoveredMenaces: string[] };
    expect(coverage.uncoveredCards).toEqual([]);
    expect(coverage.uncoveredMenaces).toEqual([]);
  });

  it("compares array contents when reporting changed fields", () => {
    const before = { players: { P1: { hand: ["card#1"] } } } as unknown as GameState;
    const same = { players: { P1: { hand: ["card#1"] } } } as unknown as GameState;
    const changed = { players: { P1: { hand: ["card#2"] } } } as unknown as GameState;
    expect(changedFields(before, same)).toEqual([]);
    expect(changedFields(before, changed)).toEqual(["players.P1.hand"]);
  });
});
