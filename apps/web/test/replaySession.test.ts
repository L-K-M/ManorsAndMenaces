import { beforeAll, describe, expect, it, vi } from "vitest";
import { runAiUntilHuman } from "@manors-menaces/ai";
import { SAVE_SCHEMA_VERSION, type SaveFile, type SeatConfig } from "@manors-menaces/protocol";
import { RULESET_VERSION, createRng, getLegalActions, mvpRuleset, seedRng, type GameState } from "@manors-menaces/rules";
import { engineFor } from "../src/lib/game/engine.js";

// session.svelte.ts and replay.svelte.ts are runes modules: outside the Svelte
// compiler `$state` is an ordinary global call, so the identity stands in.
// localStorage is stubbed so telemetry writes would be observable.
let GameSession: (typeof import("../src/lib/game/session.svelte.js"))["GameSession"];
let currentActor: (typeof import("../src/lib/game/session.svelte.js"))["currentActor"];
let ReplayController: (typeof import("../src/lib/game/replay.svelte.js"))["ReplayController"];
const storage = new Map<string, string>();

beforeAll(async () => {
  const identity = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(identity, { raw: identity }));
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, String(v)),
    removeItem: (k: string) => void storage.delete(k),
  });
  ({ GameSession, currentActor } = await import("../src/lib/game/session.svelte.js"));
  ({ ReplayController } = await import("../src/lib/game/replay.svelte.js"));
});

function finishedSave(seed: string): SaveFile {
  const engine = engineFor("greenvale");
  const seats: SeatConfig[] = [
    { playerId: "P1", displayName: "Alice", kind: "human", color: 0 },
    { playerId: "P2", displayName: "Bertram", kind: "human", color: 1 },
  ];
  const initial = engine.createGame({
    matchId: `local-${seed}`,
    seed,
    rulesetVersion: RULESET_VERSION,
    ruleset: mvpRuleset(2),
    players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })),
  });
  const rng = createRng(seedRng(`${seed}-ai`));
  const { state, commands } = runAiUntilHuman(engine, initial, () => true, () => ({ level: "easy", rng }), 20_000);
  expect(state.status).toBe("finished");
  return { schemaVersion: SAVE_SCHEMA_VERSION, rulesetVersion: RULESET_VERSION, savedAt: "2026-01-01T00:00:00.000Z", mapId: "greenvale", seats, initialState: initial, state, commandHistory: commands };
}

describe("a replay is read-only", () => {
  it("refuses to perform any action and never attempts an autosave write", async () => {
    const replay = new ReplayController(finishedSave("ro-act"));
    expect(replay.session.readonlyMode).toBe(true);
    // There is a legal setup action; a live session would buffer it.
    const actor = currentActor(replay.session.draft);
    const legal = actor ? getLegalActions(replay.session.ctx, replay.session.draft, actor) : null;
    const siteId = legal?.initialManorSites[0];
    expect(siteId).toBeTruthy();
    const ok = await replay.session.perform({ type: "place_initial_manor", siteId: siteId! });
    expect(ok).toBe(false);
    expect(replay.session.buffered.length).toBe(0);
    expect(replay.session.draft).toBe(replay.session.authoritative);
    // No autosave was scheduled or written: a write would fail here (no
    // IndexedDB in node) and set autosaveFailed.
    await replay.session.flushAutosave();
    expect(replay.session.autosaveFailed).toBe(false);
    replay.destroy();
  });

  it("seeking through the whole match records no statistics, writes no autosave, grows no history", async () => {
    storage.clear();
    vi.useFakeTimers();
    try {
      const save = finishedSave("ro-end");
      const replay = new ReplayController(save);
      replay.seek(replay.lastIndex);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(replay.session.authoritative.status).toBe("finished");
      // Telemetry (spec §67) is only recorded by a live game's afterStateChange.
      expect(storage.has("mm.telemetry.v1")).toBe(false);
      expect(replay.session.autosaveFailed).toBe(false);
      expect(replay.session.history.length).toBe(0);
      expect(replay.session.log.length).toBeGreaterThan(0);
      replay.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("schedules no computer player — unlike a live session on the same state", async () => {
    vi.useFakeTimers();
    try {
      const engine = engineFor("greenvale");
      const seats: SeatConfig[] = [
        { playerId: "P1", displayName: "Alice", kind: "human", color: 0 },
        { playerId: "P2", displayName: "Bertram", kind: "ai", aiLevel: "easy", color: 1 },
      ];
      const initial = engine.createGame({
        matchId: "local-ai-guard",
        seed: "ai-guard",
        rulesetVersion: RULESET_VERSION,
        ruleset: mvpRuleset(2),
        players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })),
      });
      // A mid-game state whose actor is the computer seat.
      const mid = structuredClone(initial) as GameState & { setup?: unknown };
      delete mid.setup;
      mid.status = "playing";
      mid.phase = "main";
      mid.activePlayerId = "P2";

      // Control: a live session on this state lets the AI act.
      const live = new GameSession({ mapId: "greenvale", seats, initialState: mid, state: mid, autosave: false });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(live.authoritative).not.toBe(mid);
      live.destroy();

      // A replay session on the same state never schedules the AI.
      const replay = new GameSession({
        mapId: "greenvale",
        seats,
        initialState: mid,
        state: mid,
        transport: { kind: "local", submit: async () => ({ ok: false as const, code: "READ_ONLY" }) },
        readonlyMode: true,
      });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(replay.authoritative).toBe(mid);
      expect(replay.busy).toBe(false);
      replay.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clamps seeks and steps, and play stops at the end", async () => {
    vi.useFakeTimers();
    try {
      const replay = new ReplayController(finishedSave("ro-nav"));
      expect(replay.index).toBe(-1);
      replay.step(1);
      expect(replay.index).toBe(0);
      replay.seek(10_000);
      expect(replay.index).toBe(replay.lastIndex);
      replay.seek(-50);
      expect(replay.index).toBe(-1);
      const round0 = replay.round;
      replay.roundBy(1);
      expect(replay.round).toBeGreaterThan(round0);
      replay.roundBy(-100);
      expect(replay.round).toBe(replay.player.firstRound);
      // Playing runs to the end and pauses there.
      replay.speed = 4;
      replay.play();
      await vi.advanceTimersByTimeAsync(120_000);
      expect(replay.playing).toBe(false);
      expect(replay.index).toBe(replay.lastIndex);
      expect(replay.session.draft.status).toBe("finished");
      replay.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});
