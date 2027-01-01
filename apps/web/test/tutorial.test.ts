import { describe, expect, it } from "vitest";
import { clone, mvpRuleset, type GameState, type PlayerId } from "@manors-menaces/rules";
import { taskKeyFor, tutorialSteps } from "../src/lib/game/tutorial.js";
import { engine, playGame } from "./helpers.js";

// The coach's advance conditions (spec §55). The Royal Writ step used to
// advance on the first harvest alone — which lands at the start of the
// player's next turn, before they had a turn with the lesson on screen.

/** A real MVP mid-game state to edit, so conditions read real Holdings etc. */
const base: GameState = (() => {
  const { initial, commands } = playGame(mvpRuleset(2), "tutorial-steps", 2, 400);
  let s = initial;
  for (const c of commands) {
    const next = engine.applyCommand(s, c).newState;
    if (!next) break;
    s = next;
    if (s.round >= 2 && s.phase === "main" && !s.pending && s.status === "playing") return s;
  }
  throw new Error("the AI game never reached a Main phase in round 2");
})();

const me = base.activePlayerId;
const rival = base.turnOrder.find((id) => id !== me) as PlayerId;
const steps = tutorialSteps(me);

function edit(change: (s: GameState) => void): GameState {
  const s = clone(base);
  change(s);
  return s;
}

describe("tutorial coach steps", () => {
  it("has nine steps, the last waiting for the player", () => {
    expect(steps).toHaveLength(9);
    expect(steps[8]?.done(base, me)).toBe(false);
  });

  it("the Royal Writ step does not advance on a harvest alone", () => {
    // The old condition: any harvest advanced the Writ lesson, at the start
    // of the player's next turn, before they could act on it.
    const s = edit((c) => {
      c.players[me]!.stats.resourcesHarvestedTotal = 5;
      c.players[me]!.stats.writsIssued = 0;
      c.round = 2;
    });
    expect(steps[4]?.done(s, me)).toBe(false);
  });

  it("the Royal Writ step advances when a Writ is issued", () => {
    const s = edit((c) => {
      c.players[me]!.stats.writsIssued = 1;
      c.round = 2;
    });
    expect(steps[4]?.done(s, me)).toBe(true);
  });

  it("the Royal Writ step escapes when no target ever comes up", () => {
    const early = edit((c) => {
      c.players[me]!.stats.writsIssued = 0;
      c.round = 3;
    });
    expect(steps[4]?.done(early, me)).toBe(false);
    const late = edit((c) => {
      c.players[me]!.stats.writsIssued = 0;
      c.round = 4;
    });
    expect(steps[4]?.done(late, me)).toBe(true);
  });

  it("the first-turn step waits for the player's turn to end", () => {
    const myTurn = edit((c) => {
      c.players[me]!.firstHarvestSkipped = true;
      c.activePlayerId = me;
    });
    expect(steps[3]?.done(myTurn, me)).toBe(false);
    const rivalTurn = edit((c) => {
      c.players[me]!.firstHarvestSkipped = true;
      c.activePlayerId = rival;
    });
    expect(steps[3]?.done(rivalTurn, me)).toBe(true);
  });

  it("the Warden step advances on a moved Menace or the round escape", () => {
    const moved = edit((c) => {
      c.players[me]!.stats.menacesMoved = 1;
      c.round = 2;
    });
    expect(steps[5]?.done(moved, me)).toBe(true);
    const early = edit((c) => {
      c.players[me]!.stats.menacesMoved = 0;
      c.round = 4;
    });
    expect(steps[5]?.done(early, me)).toBe(false);
    const late = edit((c) => {
      c.players[me]!.stats.menacesMoved = 0;
      c.round = 5;
    });
    expect(steps[5]?.done(late, me)).toBe(true);
  });

  it("shows the task only while the human can act", () => {
    const step = steps[0]!;
    expect(taskKeyFor(step, true)).toBe(step.taskKey);
    expect(taskKeyFor(step, false)).toBe("tutorial.wait");
  });
});
