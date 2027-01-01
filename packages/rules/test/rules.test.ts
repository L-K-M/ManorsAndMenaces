import { describe, expect, it } from "vitest";
import {
  createRng,
  asyncRuleset,
  BALANCE,
  enumerateCardTargets,
  getBannerRegionOptions,
  getHarvestPreview,
  getLegalActions,
  getLegalBannerRegions,
  getRenown,
  getRenownSources,
  hashState,
  holdingAt,
  redactState,
  seedRng,
  HIDDEN_CARD,
  RULESET_VERSION,
  type GameState,
  type PlayerId,
  type RulesetConfig,
} from "../src/index.js";
import { act, engine, grant, mvpRuleset, newGame, passTurn, reject, routeId, setupGame, cardTestRuleset as standardRuleset } from "./helpers.js";

const ctx = engine.ctx;

describe("rng", () => {
  it("is deterministic for a seed and serializable", () => {
    const a = createRng(seedRng("x"));
    const b = createRng(seedRng("x"));
    const seqA = Array.from({ length: 5 }, () => a.nextUint32());
    expect(Array.from({ length: 5 }, () => b.nextUint32())).toEqual(seqA);
    const resumed = createRng(a.state);
    expect(resumed.nextUint32()).toBe(a.nextUint32());
  });
  it("nextInt stays in range and shuffle is a permutation", () => {
    const r = createRng(seedRng("y"));
    for (let i = 0; i < 1000; i++) {
      const v = r.nextInt(7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(7);
    }
    const items = [1, 2, 3, 4, 5, 6];
    expect([...r.shuffle(items)].sort()).toEqual(items);
  });
});

describe("setup (§28)", () => {
  it("uses snake order and reverse Banner order", () => {
    const s = newGame();
    const [p1, p2] = s.turnOrder;
    expect(s.setup?.placementOrder).toEqual([p1, p2, p2, p1]);
    expect(s.setup?.bannerAssignmentOrder).toEqual([p2, p1]);
    expect(s.activePlayerId).toBe(p1);
  });
  it("in three seats draws which seat opens the draft (§129.13)", () => {
    const game3 = (seed: string) =>
      engine.createGame({
        matchId: "m",
        seed,
        rulesetVersion: RULESET_VERSION,
        ruleset: standardRuleset(3),
        players: [
          { id: "A", displayName: "Alice" },
          { id: "B", displayName: "Bob" },
          { id: "C", displayName: "Carol" },
        ],
      });
    // The snake shape and reverse Banner order hold whatever seat starts.
    const s = game3("draft-shape");
    const [d1, d2, d3] = s.setup?.placementOrder ?? [];
    expect(s.setup?.placementOrder).toEqual([d1, d2, d3, d3, d2, d1]);
    expect(s.setup?.bannerAssignmentOrder).toEqual([d3, d2, d1]);
    expect(new Set([d1, d2, d3])).toEqual(new Set(s.turnOrder));
    expect(s.activePlayerId).toBe(d1);
    // Over seeds every seat opens the draft, and the drawn opener always
    // acts first in setup.
    const games = Array.from({ length: 12 }, (_, i) => game3(`draft-${i}`));
    expect(new Set(games.map((g) => g.setup?.placementOrder[0])).size).toBe(3);
    for (const g of games) expect(g.activePlayerId).toBe(g.setup?.placementOrder[0]);
    for (const p of [2, 4]) {
      const g = engine.createGame({
        matchId: "m",
        seed: "draft-fixed",
        rulesetVersion: RULESET_VERSION,
        ruleset: standardRuleset(p),
        players: Array.from({ length: p }, (_, i) => ({ id: `P${i}`, displayName: `P${i}` })),
      });
      expect(g.setup?.placementOrder[0]).toBe(g.turnOrder[0]);
    }
  });
  it("enforces spacing and route adjacency", () => {
    let s = newGame();
    const [p1, p2] = s.turnOrder as [PlayerId, PlayerId];
    s = act(s, p1, { type: "place_initial_manor", siteId: "s1" }).state;
    reject(s, p1, { type: "place_initial_route", routeId: routeId(5, 6) }, "NOT_CONNECTED");
    s = act(s, p1, { type: "place_initial_route", routeId: routeId(1, 2) }).state;
    reject(s, p2, { type: "place_initial_manor", siteId: "s2" }, "SITE_TOO_CLOSE");
    reject(s, p1, { type: "place_initial_manor", siteId: "s5" }, "NOT_ACTIVE_PLAYER");
  });
  it("grants starting resources after the second Manor only", () => {
    const { state, p1, p2 } = setupGame();
    // p2's second Manor is s7: R3 stone, R6 timber, R8 stone.
    expect(state.players[p2]?.resources).toMatchObject({ stone: 2, timber: 1, grain: 0 });
    // p1's second Manor is s9: R4 iron, R7 grain, R8 stone.
    expect(state.players[p1]?.resources).toMatchObject({ iron: 1, grain: 1, stone: 1 });
  });
  it("starts turn 1 in Main phase with no Harvest, and Banners unsettled", () => {
    const { state, p1 } = setupGame();
    expect(state.status).toBe("playing");
    expect(state.activePlayerId).toBe(p1);
    expect(state.phase).toBe("main");
    expect(state.players[p1]?.resources.grain).toBe(1);
    expect(Object.values(state.banners).every((b) => !b.settled)).toBe(true);
  });
});

describe("building (§12–13)", () => {
  it("builds Routes only from the network and not through enemy Holdings", () => {
    const { state, p1, p2 } = setupGame();
    let s = grant(state, p1, { timber: 5, stone: 5 });
    reject(s, p1, { type: "build_route", routeId: routeId(4, 7) }, "NOT_CONNECTED");
    s = act(s, p1, { type: "build_route", routeId: routeId(2, 3) }).state; // ends at p2's Manor on s3
    expect(s.routeOwners[routeId(2, 3)]).toBe(p1);
    // s3 holds p2's Manor, so p1 cannot continue from it.
    expect(ctx.board.routesAt("s3").map((r) => r.id)).toContain(routeId(3, 6));
    reject(s, p1, { type: "build_route", routeId: routeId(2, 3) }, "ROUTE_OCCUPIED");
    void p2;
  });
  it("builds Manors at Route ends with spacing, paying the cost", () => {
    const { state, p1 } = setupGame();
    let s = grant(state, p1, { timber: 5, stone: 5, grain: 5 });
    s = act(s, p1, { type: "build_route", routeId: routeId(1, 4) }).state;
    s = act(s, p1, { type: "build_route", routeId: routeId(4, 5) }).state;
    reject(s, p1, { type: "build_manor", siteId: "s4" }, "SITE_TOO_CLOSE");
    const before = s.players[p1]?.resources;
    s = act(s, p1, { type: "build_manor", siteId: "s5" }).state;
    const after = s.players[p1]?.resources;
    expect(after?.grain).toBe((before?.grain ?? 0) - 1);
    expect(getRenown(ctx, s, p1)).toBe(3);
    expect(Object.values(s.banners).filter((b) => b.ownerId === p1)).toHaveLength(3);
  });
  it("upgrades to a Stronghold with a second Banner and +1 Renown", () => {
    const { state, p1 } = setupGame();
    reject(state, p1, { type: "upgrade_holding", siteId: "s1" }, "INSUFFICIENT_RESOURCES");
    let s = grant(state, p1, { grain: 2, iron: 2 });
    const { state: s2, events } = act(s, p1, { type: "upgrade_holding", siteId: "s1" });
    s = s2;
    expect(getRenown(ctx, s, p1)).toBe(3);
    const upgraded = events.find((e) => e.type === "holding_upgraded");
    expect(upgraded).toBeTruthy();
    expect(Object.values(s.banners).filter((b) => b.ownerId === p1)).toHaveLength(3);
    reject(s, p1, { type: "upgrade_holding", siteId: "s1" }, "ALREADY_STRONGHOLD");
  });
  it("reports a distinct error when the Site already holds a Stronghold", () => {
    const { state, p1 } = setupGame();
    let s = grant(state, p1, { grain: 2, iron: 2 });
    s = act(s, p1, { type: "upgrade_holding", siteId: "s1" }).state;
    reject(s, p1, { type: "upgrade_holding", siteId: "s1" }, "ALREADY_STRONGHOLD");
  });
});

describe("banners (§14)", () => {
  it("enforces adjacency, capacity and the Stronghold restriction", () => {
    const { state, p1, p2, bannerOf } = setupGame();
    let s = act(state, p1, { type: "end_main_phase" }).state;
    const b1 = bannerOf(p1, "s1");
    reject(s, p1, { type: "assign_banners", assignments: { [b1]: "R4" } }, "BANNER_NOT_ADJACENT");
    reject(s, p1, { type: "assign_banners", assignments: { [b1]: "R5" } }, "REGION_FULL"); // p2 holds R5
    reject(s, p1, { type: "assign_banners", assignments: { [bannerOf(p2, "s3")]: null } }, "BANNER_NOT_OWNED");
    s = act(s, p1, { type: "assign_banners", assignments: { [b1]: "R6" } }).state;
    expect(s.banners[b1]?.regionId).toBe("R6");

    // Stronghold on s3 for p2: both Banners cannot share R2 (capacity 2).
    s = act(s, p1, { type: "end_turn" }).state;
    s = grant(s, p2, { grain: 2, iron: 2 });
    s = act(s, p2, { type: "upgrade_holding", siteId: "s3" }).state;
    s = act(s, p2, { type: "end_main_phase" }).state;
    const [x, y] = Object.values(s.banners).filter((b) => s.holdings[b.holdingId]?.siteId === "s3").map((b) => b.id) as [string, string];
    reject(s, p2, { type: "assign_banners", assignments: { [x]: "R2", [y]: "R2" } }, "STRONGHOLD_BANNERS_SAME_REGION");
    s = act(s, p2, { type: "assign_banners", assignments: { [x]: "R2", [y]: "R7" } }).state;
    expect(s.banners[y]?.regionId).toBe("R7");
  });

  it("says why each Region next to a Banner's Holding is blocked", () => {
    const { state, p1, p2, bannerOf } = setupGame();
    const b1 = bannerOf(p1, "s1");
    const blocks = (id: string, draft: Record<string, string | null>) =>
      Object.fromEntries(getBannerRegionOptions(ctx, state, id, draft).map((o) => [o.regionId, o.blockedBy]));

    // s1 touches R1 (its own), R5 (p2's) and R6 (empty).
    expect(blocks(b1, {})).toEqual({ R1: null, R5: "full_rival", R6: null });
    // p1's other Banner filling R6 is theirs to move; p2's in R1 is not.
    const b9 = bannerOf(p1, "s9");
    const p2s7 = bannerOf(p2, "s7");
    const draft = { [b1]: null, [b9]: "R6", [p2s7]: "R1" };
    expect(blocks(b1, draft)).toEqual({ R1: "full_rival", R5: "full_rival", R6: "full_own" });
    expect(getLegalBannerRegions(ctx, state, b1, draft)).toEqual([]);
  });

  it("blocks the Region holding a Stronghold's other Banner", () => {
    const { state, p1, p2 } = setupGame();
    let s = act(state, p1, { type: "end_main_phase" }).state;
    s = act(s, p1, { type: "assign_banners", assignments: {} }).state;
    s = act(s, p1, { type: "end_turn" }).state;
    s = grant(s, p2, { grain: 2, iron: 2 });
    s = act(s, p2, { type: "upgrade_holding", siteId: "s3" }).state;
    const [x, y] = Object.values(s.banners).filter((b) => s.holdings[b.holdingId]?.siteId === "s3").map((b) => b.id) as [string, string];
    // s3 touches R2 (capacity 2), R5 and R7. p1's Banners fill R5 and R7.
    const [p1a, p1b] = Object.values(s.banners).filter((b) => b.ownerId === p1).map((b) => b.id) as [string, string];
    const draft = { [x]: "R2", [y]: null, [p1a]: "R5", [p1b]: "R7" };
    const options = getBannerRegionOptions(ctx, s, y, draft);
    expect(Object.fromEntries(options.map((o) => [o.regionId, o.blockedBy]))).toEqual({ R2: "stronghold_pair", R5: "full_rival", R7: "full_rival" });
  });
});

describe("harvest (§15, §31)", () => {
  it("produces from Banners from the second turn and settles them", () => {
    const { state, p1, p2 } = setupGame();
    let s = passTurn(state); // p1 turn 1 (skipped harvest) → p2 turn 1 (skipped)
    expect(s.activePlayerId).toBe(p2);
    s = passTurn(s); // → p1 turn 2: harvest R1 grain + R8 stone
    expect(s.activePlayerId).toBe(p1);
    expect(s.players[p1]?.resources).toMatchObject({ grain: 2, stone: 2 });
    expect(Object.values(s.banners).filter((b) => b.ownerId === p1).every((b) => b.settled)).toBe(true);
  });
  it("Toll Troll blocks, Witch converts, Dragon diverts into its Hoard", () => {
    const rs = { ...standardRuleset(4), activeMenaces: ["toll_troll", "young_dragon", "bog_witch"] as const };
    const { state, p1, bannerOf } = setupGame({ ...rs, activeMenaces: [...rs.activeMenaces] });
    // p1: s9 Banner on R8 (Dragon). Move p1's s1 Banner to R6 (timber, no menace).
    let s = act(state, p1, { type: "end_main_phase" }).state;
    s = act(s, p1, { type: "assign_banners", assignments: { [bannerOf(p1, "s9")]: "R7" } }).state; // Witch region
    s = act(s, p1, { type: "end_turn" }).state;
    s = passTurn(s);
    // R1 grain (no menace) +1 grain; R7 grain converted to essence.
    const p = s.players[p1];
    expect(p?.resources.essence).toBe(1);
    expect(p?.resources.grain).toBe(2);
    const preview = getHarvestPreview(ctx, s, p1, { [bannerOf(p1, "s9")]: "R4" });
    expect(preview.banners.find((b) => b.regionId === "R4")?.notes).toContain("blocked_by_troll");
    const dragonPreview = getHarvestPreview(ctx, s, p1, { [bannerOf(p1, "s9")]: "R8" });
    expect(dragonPreview.banners.find((b) => b.regionId === "R8")).toMatchObject({ amount: 0, notes: ["taken_by_dragon"] });
  });
});

describe("market & trading posts (§17)", () => {
  it("trades 3:1 up to twice a turn", () => {
    const { state, p1 } = setupGame();
    let s = grant(state, p1, { timber: 9 });
    s = act(s, p1, { type: "trade", give: "timber", receive: "iron" }).state;
    s = act(s, p1, { type: "trade", give: "timber", receive: "iron" }).state;
    reject(s, p1, { type: "trade", give: "timber", receive: "iron" }, "MARKET_LIMIT_REACHED");
    expect(s.players[p1]?.resources).toMatchObject({ timber: 3, iron: 3 });
  });
  it("trading posts give 2:1 only to their holder", () => {
    const { state, p1, p2 } = setupGame();
    reject(grant(state, p1, { stone: 4 }), p1, { type: "trade", give: "stone", receive: "iron", tradePostSiteId: "s7" }, "NO_TRADE_POST");
    let s = passTurn(state);
    s = act(s, p2, { type: "trade", give: "stone", receive: "iron", tradePostSiteId: "s7" }).state;
    expect(s.players[p2]?.resources).toMatchObject({ stone: 0, iron: 1 });
  });
});

describe("Royal Writ (§14.7)", () => {
  it("requires a settled target next to one of your Holdings and pays a bribe", () => {
    const { state, p1, p2, bannerOf } = setupGame();
    const target = bannerOf(p2, "s3"); // on R5, adjacent to p1's s1
    let s = grant(state, p1, { essence: 2, grain: 1 });
    reject(s, p1, { type: "issue_royal_writ", targetBannerId: target, bribe: "grain" }, "BANNER_NOT_SETTLED");
    s = passTurn(s); // p2 turn 1 (skip)
    s = passTurn(s); // p1 turn 2 harvest
    s = passTurn(s); // p2 turn 2 harvest → p2 Banners settled
    s = passTurn(s); // p1 turn 3
    expect(s.banners[target]?.settled).toBe(true);
    const p2Grain = s.players[p2]?.resources.grain ?? 0;
    reject(s, p1, { type: "issue_royal_writ", targetBannerId: bannerOf(p2, "s7"), bribe: "grain" }, "BANNER_NOT_ADJACENT");
    s = act(s, p1, { type: "issue_royal_writ", targetBannerId: target, bribe: "grain" }).state;
    expect(s.banners[target]).toMatchObject({ regionId: null, settled: false });
    expect(s.players[p2]?.resources.grain).toBe(p2Grain + 1);
    reject(s, p1, { type: "issue_royal_writ", targetBannerId: bannerOf(p2, "s7"), bribe: "grain" }, "WRIT_LIMIT_REACHED");
    // p1 can now take R5 with the s1 Banner.
    s = act(s, p1, { type: "end_main_phase" }).state;
    s = act(s, p1, { type: "assign_banners", assignments: { [bannerOf(p1, "s1")]: "R5" } }).state;
    expect(s.banners[bannerOf(p1, "s1")]?.regionId).toBe("R5");
  });
  it("pays the bribe to the supply, not the owner, when bribeToOwner is off", () => {
    const base = standardRuleset(2);
    const rs: RulesetConfig = { ...base, writ: { ...base.writ, bribeToOwner: false } };
    const { state, p1, p2, bannerOf } = setupGame(rs);
    const target = bannerOf(p2, "s3"); // on R5, adjacent to p1's s1
    let s = grant(state, p1, { essence: 2, grain: 2 });
    s = passTurn(s);
    s = passTurn(s);
    s = passTurn(s);
    s = passTurn(s); // p2's round-2 Harvest settles their Banners
    expect(s.banners[target]?.settled).toBe(true);
    const p2Grain = s.players[p2]?.resources.grain ?? 0;
    const p1Grain = s.players[p1]?.resources.grain ?? 0;
    const p1Essence = s.players[p1]?.resources.essence ?? 0;
    const { state: s2, events } = act(s, p1, { type: "issue_royal_writ", targetBannerId: target, bribe: "grain" });
    s = s2;
    expect(s.banners[target]).toMatchObject({ regionId: null, settled: false });
    expect(s.players[p2]?.resources.grain).toBe(p2Grain); // no bribe reaches the owner
    expect(s.players[p1]?.resources.grain).toBe(p1Grain - 1); // the bribe goes to the supply
    expect(s.players[p1]?.resources.essence).toBe(p1Essence - 1);
    expect(events.some((e) => e.type === "resource_transferred")).toBe(false);
  });
});

describe("Warden (§26.1)", () => {
  it("moves a Menace for Essence + Grain once per turn and counts for Quests", () => {
    const { state, p1 } = setupGame();
    let s = grant(state, p1, { essence: 2, grain: 2 });
    reject(s, p1, { type: "hire_warden", menaceId: "menace_toll_troll", destination: { kind: "region", regionId: "R4" } }, "ILLEGAL_MENACE_TARGET");
    reject(s, p1, { type: "hire_warden", menaceId: "menace_toll_troll", destination: { kind: "route", routeId: "r12" } }, "ILLEGAL_MENACE_TARGET");
    s = act(s, p1, { type: "hire_warden", menaceId: "menace_toll_troll", destination: { kind: "region", regionId: "R5" } }).state;
    expect(s.menaces["menace_toll_troll"]?.location).toEqual({ kind: "region", regionId: "R5" });
    expect(s.players[p1]?.stats.menacesMoved).toBe(1);
    reject(s, p1, { type: "hire_warden", menaceId: "menace_toll_troll", destination: { kind: "region", regionId: "R3" } }, "WARDEN_LIMIT_REACHED");
  });
});

describe("Menace side effects (§22, §25)", () => {
  it("Highwayman requires a toll to build through his Route", () => {
    const rs = { ...mvpRuleset(), activeMenaces: ["highwayman" as const] };
    const { state, p1 } = setupGame(rs);
    // p1 owns r69; Highwayman sits on r56 (unowned). Build r56 from s6? s6 is a network site via r69.
    let s = grant(state, p1, { timber: 3, stone: 3, grain: 3 });
    s = act(s, p1, { type: "build_route", routeId: "r56" }).state;
    // Building r45 from s5 now relies on r56 (Highwayman) → toll required.
    reject(s, p1, { type: "build_route", routeId: "r45" }, "INVALID_PAYMENT");
    s = act(s, p1, { type: "build_route", routeId: "r45", tollPayment: "grain" }).state;
    expect(s.routeOwners["r45"]).toBe(p1);
  });
  it("Goblin Tinkers add a surcharge of the builder's choice on their Site, for a Manor and for an upgrade", () => {
    const rs = { ...mvpRuleset(), activeMenaces: ["goblin_tinkers" as const] };
    const { state, p1, p2 } = setupGame(rs);
    let s = passTurn(state); // p2's turn
    s = grant(s, p2, { timber: 3, stone: 3, grain: 5, iron: 5 });
    // p2 owns r36 (s3–s6): build r56 so s5 becomes an open network Site.
    s = act(s, p2, { type: "build_route", routeId: "r56" }).state;
    const moved = engine.applyDebugCommand(s, { type: "debug_move_menace", commandId: "d", matchId: s.matchId, playerId: p2, menaceId: "menace_goblin_tinkers", destination: { kind: "site", siteId: "s5" } });
    expect(moved.accepted).toBe(true);
    s = moved.newState as GameState;
    // A Manor on the Tinkers' Site is refused without the surcharge, accepted with it.
    reject(s, p2, { type: "build_manor", siteId: "s5" }, "INVALID_PAYMENT");
    const grainBefore = s.players[p2]?.resources.grain ?? 0;
    s = act(s, p2, { type: "build_manor", siteId: "s5", extraPayment: "grain" }).state;
    expect(holdingAt(s, "s5")?.ownerId).toBe(p2);
    expect(s.players[p2]?.resources.grain).toBe(grainBefore - 2); // 1 Manor cost + 1 surcharge
    // An upgrade on a Tinkers' Site pays the surcharge too.
    const moved2 = engine.applyDebugCommand(s, { type: "debug_move_menace", commandId: "d", matchId: s.matchId, playerId: p2, menaceId: "menace_goblin_tinkers", destination: { kind: "site", siteId: "s3" } });
    expect(moved2.accepted).toBe(true);
    s = moved2.newState as GameState;
    reject(s, p2, { type: "upgrade_holding", siteId: "s3" }, "INVALID_PAYMENT");
    s = act(s, p2, { type: "upgrade_holding", siteId: "s3", extraPayment: "iron" }).state;
    expect(holdingAt(s, "s3")?.type).toBe("stronghold");
    void p1;
  });
});

describe("cards (§18–19)", () => {
  function withCards(): { s: GameState; p1: PlayerId; p2: PlayerId; bannerOf: (p: PlayerId, site: string) => string } {
    const g = setupGame(standardRuleset(2));
    return { s: g.state, p1: g.p1, p2: g.p2, bannerOf: g.bannerOf };
  }
  const give = (s: GameState, p: PlayerId, card: string): GameState => {
    const r = engine.applyDebugCommand(s, { type: "debug_draw_card", commandId: "d", matchId: s.matchId, playerId: p, targetPlayerId: p, cardDefId: card });
    if (!r.newState) throw new Error(r.error?.code);
    return r.newState;
  };
  it("buying draws from the deck and costs Grain + Iron + Essence", () => {
    let { s, p1 } = withCards();
    s = grant(s, p1, { grain: 1, iron: 1, essence: 1 });
    const deck = s.cardDeck.length;
    s = act(s, p1, { type: "buy_card" }).state;
    expect(s.cardDeck.length).toBe(deck - 1);
    expect(s.players[p1]?.hand).toHaveLength(1);
  });
  it("limits one non-reaction card per turn", () => {
    let { s, p1 } = withCards();
    s = give(give(s, p1, "festival_at_the_inn"), p1, "festival_at_the_inn");
    const [c1, c2] = s.players[p1]?.hand as [string, string];
    s = act(s, p1, { type: "play_card", cardId: c1, target: { effect: "festival_at_the_inn", choice: "iron" } }).state;
    reject(s, p1, { type: "play_card", cardId: c2, target: { effect: "festival_at_the_inn", choice: "iron" } }, "CARD_LIMIT_REACHED");
  });
  it("Counterspell opens a reaction window and cancels a Spell", () => {
    let { s, p1, p2, bannerOf } = withCards();
    s = give(s, p1, "wizard_interference");
    s = give(s, p2, "counterspell");
    const wiz = s.players[p1]?.hand[0] as string;
    const counter = s.players[p2]?.hand[0] as string;
    const target = bannerOf(p2, "s3"); // R5 → R2 or R7
    s = act(s, p1, { type: "play_card", cardId: wiz, target: { effect: "wizard_interference", bannerId: target, regionId: "R2" } }).state;
    expect(s.pending?.kind).toBe("reaction");
    reject(s, p1, { type: "end_main_phase" }, "PENDING_DECISION");
    expect(getLegalActions(ctx, s, p2).mode).toBe("reaction");
    s = act(s, p2, { type: "react", cardId: counter }).state;
    expect(s.pending).toBeUndefined();
    expect(s.banners[target]?.regionId).toBe("R5");
    expect(s.discardPile).toEqual(expect.arrayContaining([wiz, counter]));
  });
  it("Wizard's Interference resolves after everyone passes", () => {
    let { s, p1, p2, bannerOf } = withCards();
    s = give(s, p1, "wizard_interference");
    s = give(s, p2, "counterspell");
    const wiz = s.players[p1]?.hand[0] as string;
    const target = bannerOf(p2, "s3");
    s = act(s, p1, { type: "play_card", cardId: wiz, target: { effect: "wizard_interference", bannerId: target, regionId: "R7" } }).state;
    s = act(s, p2, { type: "pass_reaction" }).state;
    expect(s.banners[target]).toMatchObject({ regionId: "R7", settled: false });
  });
  it("refuses to buy a card or prophesy with the deck and discard both empty", () => {
    let { s, p1 } = withCards();
    s = give(s, p1, "very_minor_prophecy");
    const card = s.players[p1]?.hand[0] as string;
    s = { ...s, cardDeck: [], discardPile: [], setAsideCardIds: [] };
    s = grant(s, p1, { grain: 1, iron: 1, essence: 1 });
    reject(s, p1, { type: "buy_card" }, "DECK_EMPTY");
    reject(s, p1, { type: "play_card", cardId: card, target: { effect: "very_minor_prophecy" } }, "DECK_EMPTY");
  });
  it("Very Minor Prophecy reorders the top of the deck", () => {
    let { s, p1 } = withCards();
    s = give(s, p1, "very_minor_prophecy");
    const card = s.players[p1]?.hand[0] as string;
    s = act(s, p1, { type: "play_card", cardId: card, target: { effect: "very_minor_prophecy" } }).state;
    // p2 holds no Counterspell, so it resolves straight away.
    expect(s.pending?.kind).toBe("prophecy");
    const top = s.pending?.kind === "prophecy" ? s.pending.cardIds : [];
    const reversed = [...top].reverse();
    s = act(s, p1, { type: "resolve_prophecy", order: reversed }).state;
    expect(s.cardDeck.slice(0, 3)).toEqual(reversed);
  });
  it("Dragon Whisperer chooses which Hoard resource to take", () => {
    const rs = { ...standardRuleset(2), activeMenaces: ["toll_troll" as const, "young_dragon" as const] };
    const g = setupGame(rs);
    let s: GameState = { ...g.state, menaces: { ...g.state.menaces, "menace_young_dragon": { ...g.state.menaces["menace_young_dragon"]!, state: { hoard: { grain: 1, iron: 1 } } } } };
    s = give(s, g.p1, "dragon_whisperer");
    const card = s.players[g.p1]?.hand[0] as string;
    const dest = { kind: "region" as const, regionId: "R2" };
    // A mixed Hoard offers one take variant per resource type.
    const forDest = enumerateCardTargets(ctx, s, g.p1, card).filter(
      (t) => t.effect === "dragon_whisperer" && (t.destination as { regionId: string }).regionId === "R2",
    );
    expect(forDest.map((t) => (t as { take?: string }).take).sort()).toEqual(["grain", "iron"]);
    // The chosen resource is the one taken (p1 already holds 1 iron from setup).
    const ironBefore = s.players[g.p1]?.resources.iron ?? 0;
    s = act(s, g.p1, { type: "play_card", cardId: card, target: { effect: "dragon_whisperer", destination: dest, take: "iron" } }).state;
    expect(s.players[g.p1]?.resources.iron).toBe(ironBefore + 1);
    expect(s.menaces["menace_young_dragon"]?.state.hoard).toEqual({ grain: 1 });
    expect(s.menaces["menace_young_dragon"]?.location).toEqual(dest);
  });
  it("enumerates Dragon Whisperer without take when the Hoard holds one type", () => {
    const rs = { ...standardRuleset(2), activeMenaces: ["toll_troll" as const, "young_dragon" as const] };
    const g = setupGame(rs);
    let s: GameState = { ...g.state, menaces: { ...g.state.menaces, "menace_young_dragon": { ...g.state.menaces["menace_young_dragon"]!, state: { hoard: { grain: 2 } } } } };
    s = give(s, g.p1, "dragon_whisperer");
    const card = s.players[g.p1]?.hand[0] as string;
    const forDest = enumerateCardTargets(ctx, s, g.p1, card).filter(
      (t) => t.effect === "dragon_whisperer" && (t.destination as { regionId: string }).regionId === "R2",
    );
    expect(forDest).toEqual([{ effect: "dragon_whisperer", destination: { kind: "region", regionId: "R2" } }]);
    reject(
      s,
      g.p1,
      { type: "play_card", cardId: card, target: { effect: "dragon_whisperer", destination: { kind: "region", regionId: "R2" }, take: "iron" } },
      "INVALID_CARD_TARGET",
    );
  });
  it("Fog of Confusion breaks connectivity until the caster's next turn", () => {
    let { s, p1, p2 } = withCards();
    s = give(s, p1, "fog_of_confusion");
    const fog = s.players[p1]?.hand[0] as string;
    s = act(s, p1, { type: "play_card", cardId: fog, target: { effect: "fog_of_confusion", routeId: "r78" } }).state;
    s = passTurn(s);
    s = grant(s, p2, { timber: 2, stone: 2 });
    // p2 can still build from s7 (their Holding), but not from s8 via the fogged Route.
    reject(s, p2, { type: "build_route", routeId: "r58" }, "NOT_CONNECTED");
    s = passTurn(s); // p1's next turn starts → fog expires
    expect(s.activeEffects).toHaveLength(0);
  });
});

describe("quests (§27)", () => {
  it("claims a complete Quest and refills at end of turn", () => {
    const { state, p1 } = setupGame(standardRuleset(2));
    let s = state;
    // Force Monster Problems to be revealed.
    s = { ...s, revealedQuestIds: ["monster_problems", "kings_highway", "stone_and_timber"], questDeck: ["prosperous_estates", "the_safer_road"] };
    reject(s, p1, { type: "claim_quest", questId: "monster_problems" }, "QUEST_NOT_COMPLETE");
    s = { ...s, players: { ...s.players, [p1]: { ...(s.players[p1] as GameState["players"][string]), stats: { ...(s.players[p1] as GameState["players"][string]).stats, menacesMoved: 3 } } } };
    s = act(s, p1, { type: "claim_quest", questId: "monster_problems" }).state;
    expect(getRenown(ctx, s, p1)).toBe(3);
    reject(s, p1, { type: "claim_quest", questId: "monster_problems" }, "QUEST_NOT_AVAILABLE");
    s = passTurn(s);
    expect(s.revealedQuestIds).toHaveLength(3);
    expect(s.revealedQuestIds).toContain("prosperous_estates");
  });
  it("itemises Renown by source, summing to the total", () => {
    const { state, p1 } = setupGame(standardRuleset(2));
    let s: GameState = { ...state, revealedQuestIds: ["monster_problems", "kings_highway", "stone_and_timber"] };
    const player = s.players[p1] as GameState["players"][string];
    s = { ...s, players: { ...s.players, [p1]: { ...player, bonusRenown: 1, stats: { ...player.stats, menacesMoved: 3 } } } };
    s = act(s, p1, { type: "claim_quest", questId: "monster_problems" }).state;
    s = act(grant(s, p1, { grain: 2, iron: 2 }), p1, { type: "upgrade_holding", siteId: "s1" }).state;

    const sources = getRenownSources(ctx, s, p1);
    expect(sources.manors).toEqual({ count: 1, renown: 1 });
    expect(sources.strongholds).toEqual({ count: 1, renown: 2 });
    expect(sources.quests).toEqual([{ questId: "monster_problems", renown: ctx.quest("monster_problems").renown }]);
    expect(sources.bonus).toBe(1);
    expect(sources.total).toBe(getRenown(ctx, s, p1));
    expect(sources.manors.renown + sources.strongholds.renown + sources.quests[0]!.renown + sources.bonus).toBe(sources.total);
  });
});

describe("quest connectivity", () => {
  it("King's Highway ignores the Highwayman but not Fog", async () => {
    const { getQuestProgress } = await import("../src/index.js");
    const rs = { ...standardRuleset(2), activeMenaces: ["highwayman" as const] };
    const { state, p1 } = setupGame(rs);
    // p1 owns s1 (+r12) and s9 (+r69). Connect s1→s9: r12 exists; build r23? s3 is p2's Manor.
    // Route via s2-s5-s6: r25, r56 (Highwayman), r69 owned.
    let s = grant(state, p1, { timber: 4, stone: 4, grain: 2 });
    s = act(s, p1, { type: "build_route", routeId: "r25" }).state;
    // Building the Highwayman's own Route from s6 does not pass through it: no toll.
    s = act(s, p1, { type: "build_route", routeId: "r56" }).state;
    expect(s.menaces["menace_highwayman"]?.location).toEqual({ kind: "route", routeId: "r56" });
    expect(getQuestProgress(ctx, s, p1, "kings_highway").complete).toBe(true);
    // Fog on r25 breaks the connection.
    s = { ...s, activeEffects: [{ kind: "fog", routeId: "r25", sourcePlayerId: "X" }] };
    expect(getQuestProgress(ctx, s, p1, "kings_highway").complete).toBe(false);
  });
});

describe("review regressions", () => {
  it("rejects prototype-chain ids instead of crashing", () => {
    const { state, p1 } = setupGame();
    const r = engine.applyDebugCommand(state, { type: "debug_grant", commandId: "x", matchId: "m1", playerId: p1, targetPlayerId: "__proto__", resources: { grain: 1 } });
    expect(r.accepted).toBe(false);
    reject(state, "__proto__", { type: "end_main_phase" }, "UNKNOWN_ENTITY");
    reject(state, p1, { type: "hire_warden", menaceId: "__proto__", destination: { kind: "region", regionId: "R1" } }, "UNKNOWN_ENTITY");
  });
  it("only allows discarding exactly down to the hand limit", () => {
    const { state, p1 } = setupGame(standardRuleset(2));
    let s = act(state, p1, { type: "end_main_phase" }).state;
    s = act(s, p1, { type: "assign_banners", assignments: {} }).state;
    s = { ...s, players: { ...s.players, [p1]: { ...(s.players[p1] as GameState["players"][string]), hand: ["festival_at_the_inn#1"] } } };
    reject(s, p1, { type: "discard_cards", cardIds: ["festival_at_the_inn#1"] }, "INVALID_COMMAND");
  });
  it("leaves cards for inactive Menaces out of the deck", () => {
    const s = newGame({ ...standardRuleset(2), activeMenaces: ["toll_troll"] });
    expect(s.cardDeck.some((c) => c.startsWith("dragon_whisperer#"))).toBe(false);
    expect(s.cardDeck.some((c) => c.startsWith("bribe_the_troll#"))).toBe(true);
  });
});

describe("rulesets", () => {
  it.each([[2, 15], [3, 15], [4, 13]])("targets the Standard and async Renown goal with %i players", (players, target) => {
    expect(standardRuleset(players).targetRenown).toBe(target);
    expect(asyncRuleset(players).targetRenown).toBe(target);
  });
  it("keeps Core at 10 Renown", () => {
    expect(mvpRuleset().targetRenown).toBe(10);
  });
  it("grants seatBonus resources when play begins", () => {
    const { state, p1, p2 } = setupGame({ ...mvpRuleset(), seatBonus: [{}, { essence: 2 }] });
    expect(state.players[p2]?.resources.essence).toBe(2);
    expect(state.players[p1]?.resources.essence).toBe(0);
  });
  it("compensates the later seats in a three-player game (§129.4)", () => {
    expect(standardRuleset(3).seatBonus).toEqual([{}, { timber: 1 }, { timber: 1, stone: 1 }]);
    expect(asyncRuleset(3).seatBonus).toEqual(standardRuleset(3).seatBonus);
    expect(mvpRuleset(3).seatBonus).toEqual([{}, { timber: 1 }, { timber: 1 }]);
    for (const players of [2, 4]) {
      expect(standardRuleset(players).seatBonus).toBeUndefined();
      expect(asyncRuleset(players).seatBonus).toBeUndefined();
      expect(mvpRuleset(players).seatBonus).toBeUndefined();
    }
    // Rulesets get fresh copies, so a game cannot mutate BALANCE's tables.
    const seatBonus = standardRuleset(3).seatBonus;
    expect(seatBonus).toHaveLength(BALANCE.seatBonus.standard.length);
    seatBonus?.forEach((bonus, i) => expect(bonus).not.toBe(BALANCE.seatBonus.standard[i]));
    const mvpSeatBonus = mvpRuleset(3).seatBonus;
    expect(mvpSeatBonus).toHaveLength(BALANCE.seatBonus.mvp.length);
    mvpSeatBonus?.forEach((bonus, i) => expect(bonus).not.toBe(BALANCE.seatBonus.mvp[i]));
  });
  it("plays two-player Standard games with equal turns (§129.4)", () => {
    expect(standardRuleset(2).equalTurns).toBe(true);
    expect(asyncRuleset(2).equalTurns).toBe(true);
    for (const players of [3, 4]) expect(standardRuleset(players).equalTurns).toBeUndefined();
    for (const players of [2, 3, 4]) expect(mvpRuleset(players).equalTurns).toBeUndefined();
  });
  it("draws the setup draft's opener only in three-player games (§129.13)", () => {
    for (const ruleset of [standardRuleset(3), asyncRuleset(3), mvpRuleset(3)]) expect(ruleset.setupDraftRotation).toBe(true);
    for (const players of [2, 4]) {
      expect(standardRuleset(players).setupDraftRotation).toBeUndefined();
      expect(asyncRuleset(players).setupDraftRotation).toBeUndefined();
      expect(mvpRuleset(players).setupDraftRotation).toBeUndefined();
    }
  });
});

describe("victory (§7)", () => {
  it.each([13, 14, 15])("checks the Standard target at %i Renown", (renown) => {
    const { state, p1 } = setupGame({ ...standardRuleset(2), equalTurns: false });
    const result = engine.applyDebugCommand(state, { type: "debug_set_bonus_renown", commandId: "target", matchId: "m1", playerId: p1, targetPlayerId: p1, value: renown - getRenown(ctx, state, p1) });
    expect(result.accepted).toBe(true);
    const ended = passTurn(result.newState as GameState);
    expect(ended.status).toBe(renown >= 15 ? "finished" : "playing");
    if (renown >= 15) expect(ended.winnerId).toBe(p1);
  });
  it.each([10, 12])("honors a saved Standard target of %i Renown", (targetRenown) => {
    // A ruleset saved before 0.10.0 has no equalTurns.
    const legacy: RulesetConfig = { ...standardRuleset(2), targetRenown };
    delete legacy.equalTurns;
    const { state, p1 } = setupGame(legacy);
    const restored = JSON.parse(JSON.stringify(state)) as GameState;
    const result = engine.applyDebugCommand(restored, { type: "debug_set_bonus_renown", commandId: "legacy-target", matchId: "m1", playerId: p1, targetPlayerId: p1, value: targetRenown - getRenown(ctx, restored, p1) });
    expect(result.accepted).toBe(true);
    const ended = passTurn(result.newState as GameState);
    expect(ended.ruleset.targetRenown).toBe(targetRenown);
    expect(ended.status).toBe("finished");
    expect(ended.winnerId).toBe(p1);
  });
  it("ends the game at end of turn when the target is reached", () => {
    const { state, p1 } = setupGame();
    const r = engine.applyDebugCommand(state, { type: "debug_set_bonus_renown", commandId: "x", matchId: "m1", playerId: p1, targetPlayerId: p1, value: 8 });
    let s = r.newState as GameState;
    expect(getRenown(ctx, s, p1)).toBe(10);
    s = passTurn(s);
    expect(s.status).toBe("finished");
    expect(s.winnerId).toBe(p1);
    reject(s, s.activePlayerId, { type: "end_turn" }, "GAME_NOT_ACTIVE");
  });
  it("with equalTurns, finishes the round before declaring the winner", () => {
    const { state, p1, p2 } = setupGame({ ...mvpRuleset(), equalTurns: true });
    const r = engine.applyDebugCommand(state, { type: "debug_set_bonus_renown", commandId: "x", matchId: "m1", playerId: p1, targetPlayerId: p1, value: 8 });
    let s = passTurn(r.newState as GameState);
    expect(s.status).toBe("playing");
    expect(s.endTriggered).toBe(true);
    // p2 overtakes during the final turn of the round.
    const r2 = engine.applyDebugCommand(s, { type: "debug_set_bonus_renown", commandId: "y", matchId: "m1", playerId: p2, targetPlayerId: p2, value: 9 });
    s = passTurn(r2.newState as GameState);
    expect(s.status).toBe("finished");
    expect(s.winnerId).toBe(p2);
  });
});

describe("engine properties", () => {
  it("never mutates its input", () => {
    const { state, p1 } = setupGame();
    const before = hashState(state);
    engine.applyCommand(state, { type: "end_main_phase", commandId: "z", matchId: "m1", playerId: p1 });
    engine.applyCommand(state, { type: "build_route", routeId: "nope", commandId: "z", matchId: "m1", playerId: p1 });
    expect(hashState(state)).toBe(before);
  });
  it("increments the revision per accepted command and rejects unknown ids", () => {
    const { state, p1 } = setupGame();
    const r = engine.applyCommand(state, { type: "end_main_phase", commandId: "z", matchId: "m1", playerId: p1 });
    expect(r.newState?.revision).toBe(state.revision + 1);
    reject(state, p1, { type: "build_route", routeId: "nope" }, "UNKNOWN_ENTITY");
  });
  it("redacts other hands and the deck", () => {
    const { state, p1, p2 } = setupGame(standardRuleset(2));
    let s = grant(state, p1, { grain: 1, iron: 1, essence: 1 });
    s = act(s, p1, { type: "buy_card" }).state;
    const view = redactState(s, p2);
    expect(view.players[p1]?.hand).toEqual([HIDDEN_CARD]);
    expect(view.cardDeck.every((c) => c === HIDDEN_CARD)).toBe(true);
    expect(redactState(s, p1).players[p1]?.hand).toEqual(s.players[p1]?.hand);
  });
  it("reveals only the player currently asked to react", () => {
    const s = setupGame(standardRuleset(2)).state;
    const pending = { kind: "reaction" as const, cardId: "wizard_interference#1", sourcePlayerId: "A", target: { effect: "very_minor_prophecy" as const }, eligiblePlayerIds: ["B", "C"] };
    const view = redactState({ ...s, pending }, "A");
    expect(view.pending?.kind === "reaction" && view.pending.eligiblePlayerIds).toEqual(["B"]);
  });
  it("applies batches atomically", () => {
    const { state, p1 } = setupGame();
    const good = { type: "end_main_phase" as const, commandId: "1", matchId: "m1", playerId: p1 };
    const bad = { type: "end_main_phase" as const, commandId: "2", matchId: "m1", playerId: p1 };
    const r = engine.applyBatch(state, [good, bad]);
    expect(r.accepted).toBe(false);
    expect(r.error?.code).toBe("WRONG_PHASE");
  });
  it("emits events that share no object with the input or the new state", () => {
    const { state, p1 } = setupGame(standardRuleset(2));
    const s = grant(state, p1, { essence: 2, grain: 2 });
    const inputBefore = hashState(s);
    const r = engine.applyCommand(s, { type: "hire_warden", menaceId: "menace_toll_troll", destination: { kind: "region", regionId: "R1" }, commandId: "z", matchId: "m1", playerId: p1 });
    expect(r.accepted).toBe(true);
    const ev = r.events.find((e) => e.type === "menace_moved");
    expect(ev?.type).toBe("menace_moved");
    if (ev?.type === "menace_moved") {
      // Mutating the event must not touch the input state or the new state.
      (ev.to as { regionId: string }).regionId = "MUTATED";
      (ev.from as { regionId: string }).regionId = "MUTATED";
    }
    expect(hashState(s)).toBe(inputBefore);
    expect(r.newState?.menaces["menace_toll_troll"]?.location).toEqual({ kind: "region", regionId: "R1" });
  });
});
