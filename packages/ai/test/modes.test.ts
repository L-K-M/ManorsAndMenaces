import { describe, expect, it } from "vitest";
import { createRng, getLegalActions, seedRng, type CommandIntent, type GameCommand, type GameState, type PlayerId } from "@manors-menaces/rules";
import { chooseAction } from "../src/index.js";
import { cardWorth } from "../src/evaluate.js";
import { act, engine, setupGame, cardTestRuleset as standardRuleset } from "../../rules/test/helpers.js";

// The AI's non-main modes (reaction, prophecy, discard) had no direct tests
// (ANALYSIS `tooling-ai-modes-untested`).

const ctx = engine.ctx;

let seq = 0;
function asCmd(state: GameState, playerId: PlayerId, intent: CommandIntent): GameCommand {
  return { ...intent, commandId: `m${++seq}`, matchId: state.matchId, playerId };
}

function drawCard(s: GameState, playerId: PlayerId, cardDefId: string): GameState {
  const r = engine.applyDebugCommand(s, { type: "debug_draw_card", commandId: `d${++seq}`, matchId: s.matchId, playerId, targetPlayerId: playerId, cardDefId });
  if (!r.newState) throw new Error(r.error?.code);
  return r.newState;
}

const decide = (s: GameState, playerId: PlayerId, level: "easy" | "normal" | "hard" = "normal") =>
  chooseAction(engine, s, playerId, { level, rng: createRng(seedRng(`mode-${seq}`)) });

describe("reaction mode", () => {
  it("counters a Fire Bolt on its own Route at normal and hard", () => {
    const g = setupGame(standardRuleset(2));
    // P2 owns the route s3-s6 (placed during setup); give P2 a Counterspell.
    let s = drawCard(g.state, g.p2, "counterspell");
    s = drawCard(s, g.p1, "fire_bolt");
    const bolt = s.players[g.p1]?.hand[0] as string;
    const routeId = Object.keys(s.routeOwners).find((r) => s.routeOwners[r] === g.p2) as string;
    s = act(s, g.p1, { type: "play_card", cardId: bolt, target: { effect: "fire_bolt", routeId } }).state;
    expect(s.pending?.kind).toBe("reaction");
    for (const level of ["normal", "hard"] as const) {
      const intent = decide(s, g.p2, level);
      expect(intent, level).toMatchObject({ type: "react" });
      expect(engine.applyCommand(s, asCmd(s, g.p2, intent as CommandIntent)).accepted).toBe(true);
    }
  });

  it("passes a Spell that does not hurt it", () => {
    const g = setupGame(standardRuleset(2));
    let s = drawCard(g.state, g.p2, "counterspell");
    s = drawCard(s, g.p1, "the_plague");
    const plague = s.players[g.p1]?.hand[0] as string;
    // P1's own Site s1: P2 has no Banners there, so the Plague does not hurt P2.
    s = act(s, g.p1, { type: "play_card", cardId: plague, target: { effect: "the_plague", siteId: "s1" } }).state;
    expect(s.pending?.kind).toBe("reaction");
    expect(decide(s, g.p2)).toMatchObject({ type: "pass_reaction" });
  });
});

describe("prophecy mode", () => {
  function prophecyState(handSize: number): { s: GameState; p1: PlayerId } {
    const g = setupGame(standardRuleset(2));
    let s = drawCard(g.state, g.p1, "very_minor_prophecy");
    const fillers = ["knight_errant", "druids_blessing", "fire_bolt", "sabotage"];
    for (let i = 0; i < handSize; i++) s = drawCard(s, g.p1, fillers[i % fillers.length] as string);
    s = act(s, g.p1, { type: "play_card", cardId: s.players[g.p1]?.hand.find((c) => c.startsWith("very_minor_prophecy")) as string, target: { effect: "very_minor_prophecy" } }).state;
    expect(s.pending?.kind).toBe("prophecy");
    return { s, p1: g.p1 };
  }

  it("orders the best card first when it means to buy next", () => {
    const { s, p1 } = prophecyState(0);
    const pending = s.pending?.kind === "prophecy" ? s.pending : null;
    expect(pending).not.toBeNull();
    const intent = decide(s, p1);
    expect(intent?.type).toBe("resolve_prophecy");
    if (intent?.type !== "resolve_prophecy") return;
    const worths = new Map((pending as { cardIds: string[] }).cardIds.map((c) => [c, cardWorth(ctx, s, c)]));
    const best = Math.max(...worths.values());
    expect(worths.get(intent.order[0] as string)).toBe(best);
  });

  it("orders the worst card first when a rival draws first", () => {
    const { s, p1 } = prophecyState(4); // hand at 4: above the card goal
    const pending = s.pending?.kind === "prophecy" ? s.pending : null;
    const intent = decide(s, p1);
    expect(intent?.type).toBe("resolve_prophecy");
    if (intent?.type !== "resolve_prophecy" || !pending) return;
    const worths = new Map((pending as { cardIds: string[] }).cardIds.map((c) => [c, cardWorth(ctx, s, c)]));
    const worst = Math.min(...worths.values());
    expect(worths.get(intent.order[0] as string)).toBe(worst);
  });
});

describe("discard mode", () => {
  it("discards the least valuable cards and keeps a Counterspell", () => {
    const g = setupGame(standardRuleset(2));
    // Hand limit is 7: draw to 9 so the end phase owes 2 discards.
    let s = drawCard(g.state, g.p1, "counterspell");
    // Only cards with no Menace requirement, so every one is in the test deck.
    for (const def of ["knight_errant", "druids_blessing", "fog_of_confusion", "sabotage", "robin_of_the_glade", "wizard_interference", "arcane_exchange", "disgrace"]) s = drawCard(s, g.p1, def);
    expect(s.players[g.p1]?.hand.length).toBe(9);
    s = act(s, g.p1, { type: "end_main_phase" }).state;
    s = act(s, g.p1, { type: "assign_banners", assignments: {} }).state;
    const legal = getLegalActions(ctx, s, g.p1);
    expect(legal.mode).toBe("end");
    expect(legal.mustDiscard).toBe(2);
    const intent = decide(s, g.p1);
    expect(intent?.type).toBe("discard_cards");
    if (intent?.type !== "discard_cards") return;
    expect(intent.cardIds).toHaveLength(2);
    expect(intent.cardIds.some((c) => c.startsWith("counterspell"))).toBe(false);
    // And the engine accepts it.
    expect(engine.applyCommand(s, asCmd(s, g.p1, intent)).accepted).toBe(true);
  });
});
