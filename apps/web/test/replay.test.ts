import { describe, expect, it } from "vitest";
import { hashState, mvpRuleset, type GameCommand, type RulesEngine } from "@manors-menaces/rules";
import { replayHistory, type ReplayStep } from "../src/lib/game/replay.js";
import { engine, playGame } from "./helpers.js";

const game = playGame(mvpRuleset(), "replay-history", 2, 24);

describe("replayHistory", () => {
  it("visits every accepted command in order and reaches the expected state", () => {
    expect(game.commands.length).toBeGreaterThan(0);
    const initialHash = hashState(game.initial);
    const commandsHash = hashState(game.commands);
    const steps: ReplayStep[] = [];

    const result = replayHistory(engine, game.initial, game.commands, (step) => steps.push(step), game.final);

    expect(result.complete).toBe(true);
    expect(steps.map((step) => step.command)).toEqual(game.commands);
    expect(steps[0]?.before).toEqual(game.initial);
    for (let i = 1; i < steps.length; i++) expect(steps[i]?.before).toEqual(steps[i - 1]?.after);
    expect(hashState(result.final)).toBe(hashState(game.final));
    expect(hashState(game.initial)).toBe(initialHash);
    expect(hashState(game.commands)).toBe(commandsHash);
  });

  it("stops at a rejected command without visiting it", () => {
    const bad: GameCommand = {
      type: "build_route",
      routeId: "missing-route",
      commandId: "bad-command",
      matchId: game.final.matchId,
      playerId: game.final.activePlayerId,
    };
    const steps: ReplayStep[] = [];

    const result = replayHistory(engine, game.initial, [...game.commands, bad], (step) => steps.push(step), game.final);

    expect(result.complete).toBe(false);
    expect(steps).toHaveLength(game.commands.length);
    expect(hashState(result.final)).toBe(hashState(game.final));
  });

  it("reports an incomplete replay when the expected state differs", () => {
    const expected = { ...game.final, revision: game.final.revision + 1 };

    const result = replayHistory(engine, game.initial, game.commands, () => undefined, expected);

    expect(result.complete).toBe(false);
    expect(hashState(result.final)).toBe(hashState(game.final));
  });

  it("turns an engine exception into an incomplete replay without visiting a step", () => {
    const throwingEngine: RulesEngine = {
      ...engine,
      applyCommand: () => {
        throw new Error("damaged saved command");
      },
    };
    let visits = 0;

    const result = replayHistory(throwingEngine, game.initial, [game.commands[0]!], () => {
      visits += 1;
    });

    expect(result.complete).toBe(false);
    expect(result.final).toBe(game.initial);
    expect(visits).toBe(0);
  });
});
