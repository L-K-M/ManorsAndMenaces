import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SeatConfig } from "@manors-menaces/protocol";
import { chooseAction } from "@manors-menaces/ai";
import { RULESET_VERSION, createRng, getLegalActions, getLegalMenaceDestinations, mvpRuleset, seedRng, type GameCommand, type GameState } from "@manors-menaces/rules";
import { engineFor } from "../src/lib/game/engine.js";

type SessionModule = typeof import("../src/lib/game/session.svelte.js");
let GameSession: SessionModule["GameSession"];
let currentActor: SessionModule["currentActor"];
let settings: (typeof import("../src/lib/stores/settings.svelte.js"))["settings"];

beforeAll(async () => {
  // session.svelte.ts is a runes module: outside the Svelte compiler `$state`
  // is an ordinary global call, so the identity stands in for it.
  const identity = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(identity, { raw: identity }));
  ({ GameSession, currentActor } = await import("../src/lib/game/session.svelte.js"));
  ({ settings } = await import("../src/lib/stores/settings.svelte.js"));
  // Shared view, so the session's localActor is whichever human must act.
  settings.privacyCurtain = false;
});

const seats: SeatConfig[] = [
  { playerId: "P1", displayName: "Alice", kind: "human", color: 0 },
  { playerId: "P2", displayName: "Bertram", kind: "human", color: 1 },
];

const engine = engineFor("greenvale");

/** A new local game, played through setup into the Main phase for P1. */
function sessionAtMain(): { session: InstanceType<SessionModule["GameSession"]>; state: GameState } {
  let state = engine.createGame({
    matchId: "local-session-test",
    seed: "session-test",
    rulesetVersion: RULESET_VERSION,
    ruleset: mvpRuleset(2),
    players: [
      { id: "P1", displayName: "Alice" },
      { id: "P2", displayName: "Bertram" },
    ],
  });
  const rng = createRng(seedRng("setup"));
  for (let step = 0; state.status === "setup" && step < 60; step++) {
    const actor = currentActor(state);
    if (!actor) break;
    const intent = chooseAction(engine, state, actor, { level: "easy", rng });
    if (!intent) break;
    const command = { ...intent, commandId: `setup-${step}`, matchId: state.matchId, playerId: actor } as GameCommand;
    const r = engine.applyCommand(state, command);
    if (!r.accepted || !r.newState) break;
    state = r.newState;
  }
  const session = new GameSession({ mapId: "greenvale", seats, initialState: state, state, autosave: false });
  return { session, state };
}

/** A session at a fresh game's first setup step. */
function freshSession(): InstanceType<SessionModule["GameSession"]> {
  return GameSession.create({ seats, ruleset: mvpRuleset(2), seed: "session-fresh", autosave: false });
}

describe("GameSession undo", () => {
  async function bufferedRoute(session: InstanceType<SessionModule["GameSession"]>): Promise<string> {
    const actor = session.localActor!;
    session.debug({
      commandId: `d-grant-${actor}`,
      matchId: session.authoritative.matchId,
      playerId: actor,
      type: "debug_grant",
      targetPlayerId: actor,
      resources: { timber: 5, stone: 5 },
    });
    const legal = getLegalActions(session.ctx, session.draft, actor);
    expect(legal?.mode).toBe("main");
    const routeId = legal!.routes[0]!;
    expect(await session.perform({ type: "build_route", routeId })).toBe(true);
    return routeId;
  }

  it("buffers an undo-safe main-phase action, and undo takes it back", async () => {
    const { session } = sessionAtMain();
    const routeId = await bufferedRoute(session);
    expect(session.buffered.length).toBe(1);
    expect(session.canUndo).toBe(true);
    session.undo();
    expect(session.buffered.length).toBe(0);
    expect(session.canUndo).toBe(false);
    expect(Object.keys(session.draft.routeOwners)).not.toContain(routeId);
    session.destroy();
  });

  it("refuses to undo while a batch is in flight", async () => {
    const { session } = sessionAtMain();
    await bufferedRoute(session);
    expect(session.buffered.length).toBe(1);
    // A submit in flight is about to replace the undo stack; undo must wait.
    session.busy = true;
    session.undo();
    expect(session.buffered.length).toBe(1);
    expect(session.canUndo).toBe(false);
    session.busy = false;
    session.undo();
    expect(session.buffered.length).toBe(0);
    session.destroy();
  });
});

describe("GameSession debug commands", () => {
  it("logs the debug command's events and advances the state", () => {
    const session = freshSession();
    const before = session.log.length;
    const menaceId = Object.keys(session.authoritative.menaces)[0]!;
    const destination = getLegalMenaceDestinations(session.ctx, session.authoritative, menaceId)[0]!;
    const revision = session.authoritative.revision;
    session.debug({ commandId: "debug-1", matchId: session.authoritative.matchId, playerId: "P1", type: "debug_move_menace", menaceId, destination });
    expect(session.authoritative.revision).toBe(revision + 1);
    // The move belongs in the Chronicle, like any committed batch's.
    const entries = session.log.slice(before);
    expect(entries.some((e) => e.raw?.type === "menace_moved")).toBe(true);
    session.destroy();
  });
});

describe("saving a local rival's decision", () => {
  it("resumes a held choice without spending randomness twice", async () => {
    vi.useFakeTimers();
    const rivals = seats.map((s) => ({ ...s, kind: "ai" as const, aiLevel: "easy" as const, rivalId: "tally_nib" }));
    const session = GameSession.create({ seats: rivals, ruleset: mvpRuleset(2), seed: "held-choice", autosave: false });
    let resumed: InstanceType<typeof GameSession> | undefined;
    try {
      session.setFastForwardAi(true);
      const before = session.toSaveFile();
      const held = vi.fn(() => true);
      const release = session.holdAi(held);
      await vi.advanceTimersByTimeAsync(0);
      expect(held).toHaveBeenCalled();
      const saved = session.toSaveFile();
      expect(saved.aiRngState).toBeDefined();
      expect(saved.aiRngState).toEqual(before.aiRngState);
      expect(saved.state.revision).toBe(before.state.revision);

      resumed = GameSession.fromSave(saved, { autosave: false });
      resumed.setFastForwardAi(true);
      session.holdAi(() => session.history.length > 0);
      resumed.holdAi(() => resumed!.history.length > 0);
      release();
      await vi.advanceTimersByTimeAsync(0);
      const after = session.toSaveFile();
      expect(after.state.revision).toBe(before.state.revision + 1);
      expect(after.aiRngState).not.toEqual(before.aiRngState);
      expect(resumed.toSaveFile().aiRngState).toEqual(after.aiRngState);
      expect(resumed.authoritative).toEqual(after.state);
    } finally {
      session.destroy();
      resumed?.destroy();
      vi.useRealTimers();
    }
  });
});
