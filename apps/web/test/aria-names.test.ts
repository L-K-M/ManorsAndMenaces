import { describe, expect, it } from "vitest";
import { ISLANDS } from "@manors-menaces/content";
import { routeAriaName, siteAriaName } from "../src/lib/game/log.js";

// Board accessible names (spec §52): every Site and Route on every published
// island must have a unique accessible name, so a screen-reader user can tell
// them apart when tabbing through the board.

describe("board accessible names are unique", () => {
  for (const map of ISLANDS) {
    describe(map.id, () => {
      it("every Site has a unique accessible name", () => {
        const names = map.sites.map((s) => siteAriaName(map, s.id));
        const duplicates = names.filter((n, i) => names.indexOf(n) !== i);
        expect(duplicates, `duplicate Site names on ${map.id}: ${duplicates.join(", ")}`).toEqual([]);
      });

      it("every Route has a unique accessible name", () => {
        const names = map.routes.map((r) => routeAriaName(map, r.id));
        const duplicates = names.filter((n, i) => names.indexOf(n) !== i);
        expect(duplicates, `duplicate Route names on ${map.id}: ${duplicates.join(", ")}`).toEqual([]);
      });

      it("no Site or Route name is a bare placeholder", () => {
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
      });
    });
  }
});
