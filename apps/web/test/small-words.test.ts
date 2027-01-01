import { describe, expect, it } from "vitest";
import { t, hasKey } from "../src/lib/i18n.js";

// Small words in the player panel and above the hand: counts of 0, 1 and 2
// must read naturally. Singular forms use the ".one" key suffix, chosen by
// count at the call site — the same pattern #142 uses for the Chronicle.

function countKey(base: string, count: number): string {
  return t(count === 1 ? `${base}.one` : base, { count });
}

describe("small words: count plurals", () => {
  const cases = [
    ["ui.manors_count", "Manor", "Manors"],
    ["ui.strongholds_count", "Stronghold", "Strongholds"],
    ["ui.routes_count", "route", "routes"],
    ["ui.cards_count", "card", "cards"],
  ] as const;

  for (const [base, singular, plural] of cases) {
    it(`${base}: 0 reads "${plural}"`, () => {
      expect(hasKey(base)).toBe(true);
      expect(hasKey(`${base}.one`)).toBe(true);
      expect(countKey(base, 0)).toBe(`0 ${plural}`);
    });

    it(`${base}: 1 reads "1 ${singular}"`, () => {
      expect(countKey(base, 1)).toBe(`1 ${singular}`);
    });

    it(`${base}: 2 reads "2 ${plural}"`, () => {
      expect(countKey(base, 2)).toBe(`2 ${plural}`);
    });
  }
});

describe("small words: hand title", () => {
  it("ui.your_hand exists for the single-human case", () => {
    expect(hasKey("ui.your_hand")).toBe(true);
    expect(t("ui.your_hand")).toBe("Your hand");
  });

  it("ui.players_hand keeps the name for hot-seat", () => {
    expect(t("ui.players_hand", { name: "Alice" })).toBe("Alice's hand");
    expect(t("ui.players_hand", { name: "You" })).toBe("You's hand");
  });
});
