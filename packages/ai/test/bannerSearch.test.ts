import { describe, expect, it } from "vitest";
import { createRng, getLegalBannerRegions, getPlayerBanners, seedRng, standardRuleset, type GameRng, type GameState, type RegionId } from "@manors-menaces/rules";
import { optimizeBanners } from "../src/index.js";
import { setupGame, testContent } from "../../rules/test/helpers.js";
import { createRulesEngine } from "@manors-menaces/rules";

const engine = createRulesEngine(testContent());
const ctx = engine.ctx;

const g = setupGame(standardRuleset(2));
const state: GameState = g.state;
const p1 = g.p1;

const optsFor = (level: "easy" | "normal" | "hard", rng: GameRng) => ({ level, rng });

describe("banner search", () => {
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

  it("draws Easy's noise once per Banner-Region pair, not per search node", () => {
    const base = createRng(seedRng("b3"));
    let floats = 0;
    const rng: GameRng = {
      get state() {
        return base.state;
      },
      nextUint32: () => base.nextUint32(),
      nextInt: (n) => base.nextInt(n),
      nextFloat: () => {
        floats++;
        return base.nextFloat();
      },
      shuffle: (items) => base.shuffle(items),
      pick: (items) => base.pick(items),
    };
    optimizeBanners(ctx, state, p1, optsFor("easy", rng));
    let pairs = 0;
    for (const banner of getPlayerBanners(state, p1)) {
      const h = state.holdings[banner.holdingId];
      if (h) pairs += ctx.board.site(h.siteId).adjacentRegionIds.length;
    }
    // optimizeBanners may run the search twice (Charge bonus), so a multiple of the pair count.
    expect(pairs).toBeGreaterThan(0);
    expect(floats % pairs).toBe(0);
    expect(floats).toBeLessThanOrEqual(2 * pairs);
  });
});
