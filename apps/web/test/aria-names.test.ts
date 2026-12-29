import { describe, expect, it } from "vitest";
import { ISLANDS, drawLayout } from "@manors-menaces/content";
import { routeAriaName, siteAriaName } from "../src/lib/game/log.js";

// Board accessible names (spec §52): every Site and Route on every published
// island AND on drawn layouts must have a unique accessible name, so a
// screen-reader user can tell them apart when tabbing through the board.
// New games use drawn layouts (`<island>@<layout>`), not the published maps.

function checkMap(map: typeof ISLANDS[number], label: string) {
  const siteNames = map.sites.map((s) => siteAriaName(map, s.id));
  const siteDuplicates = siteNames.filter((n, i) => siteNames.indexOf(n) !== i);
  expect(siteDuplicates, `duplicate Site names on ${label}: ${siteDuplicates.join(", ")}`).toEqual([]);

  const routeNames = map.routes.map((r) => routeAriaName(map, r.id));
  const routeDuplicates = routeNames.filter((n, i) => routeNames.indexOf(n) !== i);
  expect(routeDuplicates, `duplicate Route names on ${label}: ${routeDuplicates.join(", ")}`).toEqual([]);

  for (const s of map.sites) {
    const name = siteAriaName(map, s.id);
    expect(name).not.toBe("?");
    expect(name.length).toBeGreaterThan(3);
  }
  for (const r of map.routes) {
    const name = routeAriaName(map, r.id);
    expect(name).not.toBe("?");
    expect(name.length).toBeGreaterThan(3);
  }
}

describe("board accessible names are unique", () => {
  for (const map of ISLANDS) {
    it(`published island ${map.id}`, () => checkMap(map, map.id));
  }

  // Drawn layouts: new games use `<island>@<layout>`, drawn from the seed.
  // Sample a few layouts per island to keep the test fast.
  for (const island of ISLANDS) {
    for (const layout of [1, 42, 1337, 0xdeadbeef]) {
      it(`drawn layout ${island.id}@${layout}`, () => {
        const map = drawLayout(island, layout);
        checkMap(map, `${island.id}@${layout}`);
      });
    }
  }
});

