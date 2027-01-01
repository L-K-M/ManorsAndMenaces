import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GameCommand, GameState } from "@manors-menaces/rules";
import { RULESET_VERSION, mvpRuleset, createRulesEngine } from "@manors-menaces/rules";
import { mapIdForNewGame, rulesContentFor } from "@manors-menaces/content";
import { Store } from "../src/store.js";

// Slow storage and concurrent access: the store must wait for a competing
// writer (busy_timeout) instead of throwing SQLITE_BUSY, and the lobby's
// membership queries are indexed.

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function tempDb(): string {
  dir = mkdtempSync(join(tmpdir(), "mm-store-"));
  return join(dir, "test.sqlite");
}

describe("Store pragmas and indexes", () => {
  it("sets a busy timeout and records its schema version", () => {
    const store = new Store(":memory:");
    // node:sqlite names the busy_timeout column "timeout".
    expect((store.db.prepare("PRAGMA busy_timeout").get() as { timeout: number }).timeout).toBe(5000);
    expect((store.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(1);
    store.db.close();
  });

  it("indexes match_players(user_id)", () => {
    const store = new Store(":memory:");
    const indexes = (store.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'match_players'").all() as { name: string }[]).map((r) => r.name);
    expect(indexes).toContain("match_players_by_user");
    store.db.close();
  });

  it("never lowers an existing schema version", () => {
    const path = tempDb();
    const first = new Store(path);
    first.db.exec("PRAGMA user_version = 7");
    first.db.close();
    const second = new Store(path);
    expect((second.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(7);
    second.db.close();
  });
});

describe("Store across connections", () => {
  function startedMatch(store: Store): { matchId: string; state: GameState } {
    const engine = createRulesEngine(rulesContentFor());
    const state = engine.createGame({
      matchId: "m_store",
      seed: "store",
      rulesetVersion: RULESET_VERSION,
      ruleset: mvpRuleset(2),
      players: [
        { id: "P1", displayName: "Alice" },
        { id: "P2", displayName: "Bob" },
      ],
    });
    store.createUser("u1", "Alice", "h1");
    store.createUser("u2", "Bob", "h2");
    store.createMatch({ id: "m_store", ruleset: mvpRuleset(2), rulesVersion: RULESET_VERSION, mapId: mapIdForNewGame("store"), seed: "store", inviteCode: "ABC123" });
    store.addSeat({ match_id: "m_store", seat: 0, player_id: "P1", user_id: "u1", display_name: "Alice", kind: "human", ai_level: null });
    store.addSeat({ match_id: "m_store", seat: 1, player_id: "P2", user_id: "u2", display_name: "Bob", kind: "human", ai_level: null });
    store.startMatch("m_store", state);
    return { matchId: "m_store", state };
  }

  it("two connections to one file see each other's commits, and the revision guard makes the loser a clean false", () => {
    const path = tempDb();
    const a = new Store(path);
    const b = new Store(path);
    const { matchId, state } = startedMatch(a);
    expect(b.match(matchId)?.revision).toBe(0);
    // A commit through the second connection is visible to the first.
    const command = { type: "end_turn", commandId: "c1", matchId, playerId: "P1" } as unknown as GameCommand;
    const next = { ...state, revision: 1 };
    expect(b.commitBatch(matchId, 0, next, [command])).toBe(true);
    expect(a.match(matchId)?.revision).toBe(1);
    // The same fromRevision now loses the guard instead of throwing.
    expect(a.commitBatch(matchId, 0, { ...state, revision: 2 }, [command])).toBe(false);
    expect(a.match(matchId)?.revision).toBe(1);
    a.db.close();
    b.db.close();
  });
});
