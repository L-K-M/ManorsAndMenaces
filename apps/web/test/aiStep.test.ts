import { describe, expect, it } from "vitest";
import type { CommandIntent, GameState, PlayerId } from "@manors-menaces/rules";
import { AiPace, aiPaceDelayMs, aiStepPace, endsFastForward, resolveAiStep, type AiStep } from "../src/lib/game/aiStep.js";
import { act, cmd, engine, give, mvpRuleset, newGame, setupGame, standardRuleset as rulesetAtGoal, cardTestRuleset as standardRuleset } from "../../../packages/rules/test/helpers.js";

const resolve = (s: GameState, actor: PlayerId, intent: CommandIntent | null) => resolveAiStep(engine, s, actor, intent, (i) => cmd(s, actor, i));

/** A 2-player game where p2 must answer p1's Wizard's Interference. */
function pendingReaction() {
  const g = setupGame(standardRuleset(2));
  let s = g.state;
  for (const [pid, card] of [[g.p1, "wizard_interference"], [g.p2, "counterspell"]] as const) {
    const r = engine.applyDebugCommand(s, { type: "debug_draw_card", commandId: "d", matchId: s.matchId, playerId: pid, targetPlayerId: pid, cardDefId: card });
    s = r.newState as GameState;
  }
  const wiz = s.players[g.p1]?.hand[0] as string;
  s = act(s, g.p1, { type: "play_card", cardId: wiz, target: { effect: "wizard_interference", bannerId: g.bannerOf(g.p2, "s3"), regionId: "R7" } }).state;
  return { s, p2: g.p2 };
}

describe("resolveAiStep", () => {
  it("commits the AI's own choice when it is legal", () => {
    const { state, p1 } = setupGame();
    const step = resolve(state, p1, { type: "end_main_phase" });
    expect(step?.command.type).toBe("end_main_phase");
    expect(step?.fellBack).toBe(false);
  });

  it("falls back to a progression move when the choice is rejected", () => {
    const { state, p1 } = setupGame();
    const step = resolve(state, p1, { type: "build_route", routeId: "r99" });
    expect(step?.command.type).toBe("end_main_phase");
    expect(step?.fellBack).toBe(true);
  });

  // Regression: the web client only knew the phase-based moves, so a bad
  // choice during a pending reaction stalled the game with no message.
  it("passes a pending reaction instead of stalling", () => {
    const { s, p2 } = pendingReaction();
    expect(s.pending?.kind).toBe("reaction");
    const step = resolve(s, p2, { type: "end_main_phase" });
    expect(step?.command.type).toBe("pass_reaction");
    expect(step?.fellBack).toBe(true);
  });

  // Regression: a missing decision (the AI returned null or failed) was
  // dropped silently instead of progressing.
  it("progresses when the AI produced no decision", () => {
    const { state, p1 } = setupGame();
    const step = resolve(state, p1, null);
    expect(step?.command.type).toBe("end_main_phase");
    expect(step?.fellBack).toBe(true);
  });
});

describe("AI pacing", () => {
  const paceOf = (s: GameState, actor: PlayerId, intent: CommandIntent) => aiStepPace(resolve(s, actor, intent) as AiStep);

  it("gives invisible steps no beat and visible ones a full beat", () => {
    const { state, p1, bannerOf } = setupGame();
    expect(paceOf(state, p1, { type: "end_main_phase" })).toBe(AiPace.Quiet);
    const assigning = act(state, p1, { type: "end_main_phase" }).state;
    expect(paceOf(assigning, p1, { type: "assign_banners", assignments: {} })).toBe(AiPace.Quiet);
    expect(paceOf(assigning, p1, { type: "assign_banners", assignments: { [bannerOf(p1, "s1")]: "R6" } })).toBe(AiPace.Visible);
    const ending = act(assigning, p1, { type: "assign_banners", assignments: {} }).state;
    expect(paceOf(ending, p1, { type: "end_turn" })).toBe(AiPace.Handover);
  });

  it("keeps a Sealed Charge choice quiet: nothing on the table changes", () => {
    const s = newGame({ ...mvpRuleset(), sealedCharges: true });
    const pending = s.pending?.kind === "charge" ? s.pending : null;
    expect(paceOf(s, pending?.playerId as string, { type: "choose_charge", chargeId: pending?.chargeIds[0] as string })).toBe(AiPace.Quiet);
    // A choice the engine rejects falls back to keeping the first Charge drawn.
    expect(resolve(s, pending?.playerId as string, { type: "end_main_phase" })?.command).toMatchObject({ type: "choose_charge", chargeId: pending?.chargeIds[0] });
  });

  // Regression (review): at goal 25 the End Turn that reveals a Charge got
  // the handover's half beat, and the choice after it, which starts the next
  // turn, got none.
  it("shows a Charge revealed at End Turn, and hands over once the next one is kept", () => {
    const g = setupGame({ ...rulesetAtGoal(2, { targetRenown: 25 }), sealedCharges: true });
    let s = g.state;
    // p1's Manor on s1 and Banner in R1 already meet the test content's Royal Castle Charge.
    s = { ...s, pending: { kind: "charge", playerId: g.p1, chargeIds: ["castle"] } };
    s = act(s, g.p1, { type: "choose_charge", chargeId: "castle" }).state;
    s = act(s, g.p1, { type: "end_main_phase" }).state;
    s = act(s, g.p1, { type: "assign_banners", assignments: {} }).state;
    const reveal = resolve(s, g.p1, { type: "end_turn" }) as AiStep;
    expect(reveal.events.map((e) => e.type)).toContain("charge_revealed");
    expect(aiStepPace(reveal)).toBe(AiPace.Visible);

    const next = reveal.newState.pending?.kind === "charge" ? reveal.newState.pending.chargeIds : [];
    const keep = resolve(reveal.newState, g.p1, { type: "choose_charge", chargeId: next[0] as string }) as AiStep;
    expect(keep.events.map((e) => e.type)).toContain("turn_started");
    expect(aiStepPace(keep)).toBe(AiPace.Handover);
  });

  it("treats a pass that resolves the Spell as visible", () => {
    const { s, p2 } = pendingReaction();
    expect(paceOf(s, p2, { type: "pass_reaction" })).toBe(AiPace.Visible);
  });

  it("scales with the animation speed and keeps a short beat when animations are off", () => {
    expect(aiPaceDelayMs(AiPace.Visible, 1)).toBe(550);
    expect(aiPaceDelayMs(AiPace.Handover, 1)).toBe(275);
    expect(aiPaceDelayMs(AiPace.Visible, 0.45)).toBe(248);
    expect(aiPaceDelayMs(AiPace.Visible, 0)).toBe(120);
    expect(aiPaceDelayMs(AiPace.Handover, 0)).toBe(0);
    for (const scale of [0, 0.45, 1]) expect(aiPaceDelayMs(AiPace.Quiet, scale)).toBe(0);
  });
});

describe("endsFastForward", () => {
  const g = setupGame(standardRuleset(2));
  const human = (id: PlayerId) => id === g.p1;

  it("ends when a human seat's own turn starts", () => {
    expect(endsFastForward([{ type: "turn_started", playerId: g.p1, turnNumber: 2, round: 1 }], human)).toBe(true);
  });

  it("keeps going when a computer seat's turn starts", () => {
    expect(endsFastForward([{ type: "turn_started", playerId: g.p2, turnNumber: 2, round: 1 }], human)).toBe(false);
    expect(endsFastForward([], human)).toBe(false);
  });

  // Regression (review): the flag used to clear as soon as any human had to
  // act, so a reaction window in the middle of a rival's turn ended the
  // skipping before the human's own turn. Only a turn_started for a human
  // seat ends it now.
  it("keeps going through a reaction window opened in the middle of a rival's turn", () => {
    let s = g.state;
    for (const [pid, card] of [[g.p1, "wizard_interference"], [g.p2, "counterspell"]] as const) s = give(s, pid, card);
    const wiz = s.players[g.p1]?.hand[0] as string;
    // p2 is the human here; p1 is the rival whose turn it is.
    const isHumanP2 = (id: PlayerId) => id === g.p2;
    const { state, events } = act(s, g.p1, {
      type: "play_card",
      cardId: wiz,
      target: { effect: "wizard_interference", bannerId: g.bannerOf(g.p2, "s3"), regionId: "R7" },
    });
    expect(state.pending?.kind).toBe("reaction");
    // The batch that opens the window carries no turn_started at all, let
    // alone one for the human who must answer.
    expect(events.some((e) => e.type === "turn_started")).toBe(false);
    expect(endsFastForward(events, isHumanP2)).toBe(false);
  });
});
