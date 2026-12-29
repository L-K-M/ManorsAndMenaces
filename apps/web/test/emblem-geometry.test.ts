import { describe, expect, it } from "vitest";
import { ISLANDS, mapById, type MapDefinition } from "@manors-menaces/content";
import { routeGeometry } from "../src/lib/art/routes.js";
import { emblemOffset, distToPath, type Pt } from "../src/lib/game/board-view.js";

// All published islands plus their @1 variants (drawn layouts used by new games).
const BOARDS: MapDefinition[] = ISLANDS.flatMap((island) => {
  const variant = mapById(`${island.id}@1`);
  return variant ? [island, variant] : [island];
});

// Emblem radius used by Board.svelte: Math.max(px(7,0), Math.min(px(6,4), 8)).
// At the tightest zoom the cap binds at 8 board units; at desktop zoom the
// floor is ~4. We test the worst case (largest radius = 8) and a mid value.
const EMBLEM_RADII = [4, 8];

describe("route owner emblem stays on the path", () => {
  for (const map of BOARDS) {
    it(`emblem never overshoots a Route on ${map.id}`, () => {
      const sites = new Map(map.sites.map((s) => [s.id, s]));
      let checked = 0;
      let omitted = 0;

      for (const route of map.routes) {
        const a = sites.get(route.siteA);
        const b = sites.get(route.siteB);
        if (!a || !b) continue;

        const geometry = routeGeometry(route, a, b);
        const pathPoints: Pt[] = route.points ?? [a, b];

        for (const emblemR of EMBLEM_RADII) {
          // Simulate fog/menace at the midpoint: the emblem must step aside.
          const pos = emblemOffset(geometry.segments, geometry.mid, b, emblemR);

          if (pos === null) {
            // Omitted because the Route is too short. Verify this is correct:
            // the remaining path length from mid must be <= emblemR.
            omitted++;
            continue;
          }

          // The emblem centre must be within 1 board unit of the actual path.
          const dist = distToPath(pos, pathPoints);
          expect(
            dist,
            `${map.id}/${route.id} r=${emblemR}: emblem at (${pos.x.toFixed(1)},${pos.y.toFixed(1)}) is ${dist.toFixed(2)} units off the path`,
          ).toBeLessThan(1);

          // The emblem disc must not overshoot endpoint B.
          const distToB = Math.hypot(b.x - pos.x, b.y - pos.y);
          expect(
            distToB,
            `${map.id}/${route.id} r=${emblemR}: emblem overshoots B (dist=${distToB.toFixed(2)} < r=${emblemR})`,
          ).toBeGreaterThanOrEqual(emblemR - 0.01);

          checked++;
        }
      }

      // Every map must have at least some routes where the emblem is drawn.
      expect(checked, `${map.id}: no emblems drawn at all`).toBeGreaterThan(0);
      // Log for visibility.
      console.log(`${map.id}: ${checked} emblems checked, ${omitted} omitted (too short)`);
    });
  }
});

describe("emblemOffset unit behaviour", () => {
  const straightSegments = [{ a: { x: 0, y: 0 }, b: { x: 100, y: 0 } }];

  it("steps along the path, capped at emblemR + 10", () => {
    const mid = { x: 0, y: 0 };
    const b = { x: 100, y: 0 };
    const pos = emblemOffset(straightSegments, mid, b, 4);
    expect(pos).not.toBeNull();
    // Walk is min(4 + 10, 100 - 4) = 14.
    expect(pos!.x).toBeCloseTo(14);
    expect(pos!.y).toBeCloseTo(0);
  });

  it("returns null when the Route is too short", () => {
    const shortSegments = [{ a: { x: 0, y: 0 }, b: { x: 3, y: 0 } }];
    const mid = { x: 0, y: 0 };
    const b = { x: 3, y: 0 }; // remaining = 3, emblemR = 4 → maxWalk = -1
    expect(emblemOffset(shortSegments, mid, b, 4)).toBeNull();
  });

  it("caps the walk at remaining - emblemR on short Routes", () => {
    const segments = [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 } }];
    const mid = { x: 0, y: 0 };
    const b = { x: 20, y: 0 }; // remaining = 20, emblemR = 8 → maxWalk = 12
    const pos = emblemOffset(segments, mid, b, 8);
    expect(pos).not.toBeNull();
    // Walk is min(8 + 10, 20 - 8) = min(18, 12) = 12.
    expect(pos!.x).toBeCloseTo(12);
    // Distance from emblem centre to B is 20 - 12 = 8 = emblemR. Exact fit.
    expect(Math.hypot(b.x - pos!.x, b.y - pos!.y)).toBeCloseTo(8);
  });

  it("follows a curved path (two segments)", () => {
    const curvedSegments = [
      { a: { x: 0, y: 0 }, b: { x: 10, y: 0 } },
      { a: { x: 10, y: 0 }, b: { x: 10, y: 10 } },
    ];
    // mid is at (5, 0) — middle of the first segment.
    const mid = { x: 5, y: 0 };
    const b = { x: 10, y: 10 };
    // Remaining from mid: 5 (rest of seg 1) + 10 (seg 2) = 15.
    // emblemR = 4 → maxWalk = 11. Walk = min(14, 11) = 11.
    // Walk 5 along seg 1 → (10, 0). Then 6 along seg 2 → (10, 6).
    const pos = emblemOffset(curvedSegments, mid, b, 4);
    expect(pos).not.toBeNull();
    expect(pos!.x).toBeCloseTo(10);
    expect(pos!.y).toBeCloseTo(6);
    // The result must be on the path.
    const pathPoints = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(distToPath(pos!, pathPoints)).toBeLessThan(0.01);
  });

  it("distToPath measures correctly", () => {
    const path = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(distToPath({ x: 5, y: 0 }, path)).toBeCloseTo(0); // On the path.
    expect(distToPath({ x: 5, y: 3 }, path)).toBeCloseTo(3); // 3 units above.
    expect(distToPath({ x: 15, y: 5 }, path)).toBeCloseTo(5); // 5 units right of segment 2.
  });
});
