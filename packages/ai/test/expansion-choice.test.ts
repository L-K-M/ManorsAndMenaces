import { describe, expect, it } from "vitest";
import { createRulesEngine, type GameState, type PlayerId, type ResourceType } from "@manors-menaces/rules";
import { BASE_NEED, planExpansion, siteValue } from "../src/expansion.js";
import { engine, routeId, setupGame, testContent } from "../../rules/test/helpers.js";

const base = testContent();
const weightedResources: Record<string, ResourceType> = {
  R1: "essence",
  R2: "essence",
  R3: "iron",
  R4: "grain",
  R5: "iron",
  R6: "essence",
  R7: "iron",
  R8: "timber",
};
const weightedEngine = createRulesEngine({
  ...base,
  board: {
    ...base.board,
    regions: base.board.regions.map((region) => ({ ...region, resource: weightedResources[region.id] ?? region.resource })),
  },
});

/**
 * Keep one Manor and one Route from the normal setup. Optionally put a rival
 * Manor on s5 to close the direct path and leave s3 and s9 as the useful
 * choices. Only planner inputs are changed; this is a synthetic position.
 */
function position(withBlocker = false): { state: GameState; me: PlayerId } {
  const g = setupGame();
  const keepRoute = routeId(1, 2);
  const holdings = Object.fromEntries(Object.entries(g.state.holdings).filter(([, h]) => h.siteId === "s1"));
  if (withBlocker) {
    const opponent = Object.values(g.state.holdings).find((h) => h.ownerId === g.p2)!;
    const blocker = { ...opponent, id: "holding_test_s5", siteId: "s5", ownerId: g.p2, type: "manor" as const };
    holdings[blocker.id] = blocker;
  }
  const state: GameState = {
    ...g.state,
    ruleset: { ...g.state.ruleset, activeMenaces: [] },
    holdings,
    routeOwners: { [keepRoute]: g.p1 },
    banners: {},
    menaces: {},
    activeEffects: [],
    ruinedSiteIds: [],
  };
  return { state, me: g.p1 };
}

describe("expansion planning choices", () => {
  it("uses Site value to break a same-distance tie", () => {
    const { state, me } = position();
    const near = siteValue(engine.ctx, state, "s3", BASE_NEED);
    const other = siteValue(engine.ctx, state, "s5", BASE_NEED);
    expect(other).toBeGreaterThan(near);
    expect(planExpansion(engine.ctx, state, me)).toMatchObject({
      siteId: "s5",
      routes: 1,
      path: [routeId(2, 5)],
    });
  });

  it("prefers the nearest open Site over a farther richer one", () => {
    const { state, me } = position(true);
    const near = siteValue(weightedEngine.ctx, state, "s3", BASE_NEED);
    const far = siteValue(weightedEngine.ctx, state, "s9", BASE_NEED);
    expect(far).toBeGreaterThan(near);
    expect(planExpansion(weightedEngine.ctx, state, me)).toMatchObject({
      siteId: "s3",
      routes: 1,
      path: [routeId(2, 3)],
    });
  });
});
