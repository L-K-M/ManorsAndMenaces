import { describe, expect, it, vi } from "vitest";
import * as rules from "@manors-menaces/rules";
import { createRulesEngine, createRng, getLegalBannerRegions, getPlayerBanners, seedRng, standardRuleset, type GameRng, type GameState, type RegionId } from "@manors-menaces/rules";
import { optimizeBanners } from "../src/index.js";
import { setupGame, testContent } from "../../rules/test/helpers.js";

const engine = createRulesEngine(testContent());
const ctx = engine.ctx;

const g = setupGame(standardRuleset(2));
const state: GameState = g.state;
const p1 = g.p1;

const optsFor = (level: "easy" | "normal" | "hard", rng: GameRng) => ({ level, rng });

describe("banner search", () => {
  it.each(["easy", "normal", "hard"] as const)("scores each adjacent harvest once per search on %s", (level) => {
    const pairs = getPlayerBanners(state, p1).flatMap((b) => {
      const holding = state.holdings[b.holdingId]!;
      return ctx.board.site(holding.siteId).adjacentRegionIds.map((r) => [b.id, r]);
    });
    expect(pairs.length).toBeGreaterThan(0);
    const harvest = vi.spyOn(rules, "computeBannerHarvest");
    try {
      optimizeBanners(ctx, state, p1, optsFor(level, createRng(seedRng("b3"))));
      expect(harvest.mock.calls.map(([, , b, r]) => [b.id, r])).toEqual(expect.arrayContaining(pairs));
      expect(harvest).toHaveBeenCalledTimes(pairs.length);
    } finally {
      harvest.mockRestore();
    }
  });

  it("normal and hard find the same assignment on a small board", () => {
    const normal = optimizeBanners(ctx, state, p1, optsFor("normal", createRng(seedRng("b1"))));
    const hard = optimizeBanners(ctx, state, p1, optsFor("hard", createRng(seedRng("b1"))));
    expect(hard).toEqual(normal);
  });

  it("is deterministic per seed and only assigns legal Regions", () => {
    const a = optimizeBanners(ctx, state, p1, optsFor("normal", createRng(seedRng("b2"))));
    const b = optimizeBanners(ctx, state, p1, optsFor("normal", createRng(seedRng("b2"))));
    expect(a).toEqual(b);
    // Replay the final draft: every Banner's Region must stay legal.
    const draft: Record<string, RegionId | null> = {};
    for (const banner of getPlayerBanners(state, p1)) draft[banner.id] = banner.regionId;
    for (const [bannerId, regionId] of Object.entries(a)) draft[bannerId] = regionId;
    for (const banner of getPlayerBanners(state, p1)) {
      const regionId = draft[banner.id] ?? null;
      if (regionId === null) continue;
      expect(getLegalBannerRegions(ctx, state, banner.id, draft), `${banner.id} -> ${regionId}`).toContain(regionId);
    }
  });

  it("preserves the Easy decision stream across a seeded Banner search", () => {
    const rng = createRng(seedRng("b3"));
    optimizeBanners(ctx, state, p1, optsFor("easy", rng));
    // A saved decision stream must resume with the same next choice.
    expect(rng.state).toEqual([3991127721, 3012680811, 177666246, 579789620]);
  });
});
