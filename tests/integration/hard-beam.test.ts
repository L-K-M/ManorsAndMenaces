// The beam protects Hard's worst-case latency: on this saved mid-game position
// (slowest of 12 played 2p games, `heavy-4` step 66) main deepens every
// candidate and takes ~210-255ms on this Mac; with the beam it takes ~35-55ms.
// The named export alone also fails on main, where no beam exists.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chooseAction, HARD_DEEPEN_BEAM } from "@manors-menaces/ai";
import { GREENVALE_MAP, rulesContentFor } from "@manors-menaces/content";
import { createRulesEngine, createRng, seedRng, type GameState } from "@manors-menaces/rules";

const engine = createRulesEngine(rulesContentFor(GREENVALE_MAP.id));
const fixture = JSON.parse(readFileSync(new URL("../fixtures/hard-heavy-position.json", import.meta.url), "utf8")) as { state: GameState };

describe("hard beam", () => {
  it("is exported and set to the measured 20", () => {
    expect(HARD_DEEPEN_BEAM).toBe(20);
  });

  it("keeps the heaviest Hard decision well under the un-beamed time", () => {
    const t0 = Date.now();
    const intent = chooseAction(engine, fixture.state, "P1", { level: "hard", rng: createRng(seedRng("heavy-rep0")) });
    const ms = Date.now() - t0;
    expect(intent).not.toBeNull();
    // main: >= 212ms on this Mac across 5 alternating runs; beam: <= 55ms.
    expect(ms).toBeLessThan(150);
  });
});
