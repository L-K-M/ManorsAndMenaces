// The beam protects Hard's worst-case work: on this saved mid-game position
// (slowest of 12 played 2p games, `heavy-4` step 66) main deepens every
// candidate (~210-255ms on a quiet Mac, more on CI); with the beam it deepens
// only HARD_DEEPEN_BEAM of them (~35-55ms there). The test counts the work
// through AiOptions.stats, not milliseconds, so it measures the code and not
// the machine. The named export alone also fails on main, where no beam exists.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chooseAction, HARD_DEEPEN_BEAM, type AiWorkStats } from "@manors-menaces/ai";
import { GREENVALE_MAP, rulesContentFor } from "@manors-menaces/content";
import { createRulesEngine, createRng, seedRng, type GameState } from "@manors-menaces/rules";

const engine = createRulesEngine(rulesContentFor(GREENVALE_MAP.id));
const fixture = JSON.parse(readFileSync(new URL("../fixtures/hard-heavy-position.json", import.meta.url), "utf8")) as { state: GameState };

describe("hard beam", () => {
  it("is exported and set to the measured 20", () => {
    expect(HARD_DEEPEN_BEAM).toBe(20);
  });

  it("deepens at most HARD_DEEPEN_BEAM candidates on the heaviest position", () => {
    const stats: AiWorkStats = { deepenable: 0, deepened: 0 };
    const intent = chooseAction(engine, fixture.state, "P1", { level: "hard", rng: createRng(seedRng("heavy-rep0")), stats });
    expect(intent).not.toBeNull();
    // With the beam, at most HARD_DEEPEN_BEAM candidates get the one-step deepening.
    expect(stats.deepened).toBeLessThanOrEqual(HARD_DEEPEN_BEAM);
    expect(stats.deepened).toBe(Math.min(HARD_DEEPEN_BEAM, stats.deepenable));
    // This position has more candidates than the beam, so without the beam
    // (main) all of them would be deepened: more work than the beam allows.
    expect(stats.deepenable).toBeGreaterThan(HARD_DEEPEN_BEAM);
  });
});
