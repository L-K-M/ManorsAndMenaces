import { describe, expect, it } from "vitest";
import {
  ALL_MENACES,
  CARD_EFFECT_IDS,
  HARVEST_NOTES,
  QUEST_CONDITION_IDS,
  RULESET_VERSION,
  chargeDeckFor,
  clone,
  createRulesEngine,
  getLegalActions,
  type CommandIntent,
  enumerateCardTargets,
  evaluateQuestCondition,
  standardRuleset,
  type CardType,
  type QuestConditionId,
  type GameState,
} from "@manors-menaces/rules";
import { CARDS, CHARGES, EN, GREENVALE_MAP, ISLANDS, MAPS, MENACES, QUESTS, rulesContentFor, toBoardTopology, type MapDefinition } from "../src/index.js";

const content = rulesContentFor();
const engine = createRulesEngine(content);

function newGame(players: number): GameState {
  return engine.createGame({
    matchId: `m${players}`,
    seed: `content-${players}`,
    rulesetVersion: RULESET_VERSION,
    ruleset: standardRuleset(players),
    players: Array.from({ length: players }, (_, i) => ({ id: `P${i + 1}`, displayName: `P${i + 1}` })),
  });
}

const expectKey = (key: string | undefined): void => {
  expect(key, "missing key").toBeDefined();
  expect(EN[key as string], `EN has no text for ${key}`).toBeTruthy();
};

describe("card definitions (§19, §39)", () => {
  it("have unique ids and text for every key", () => {
    expect(new Set(CARDS.map((c) => c.id)).size).toBe(CARDS.length);
    for (const c of CARDS) {
      expectKey(c.nameKey);
      expectKey(c.rulesTextKey);
      expectKey(c.flavorTextKey);
      expectKey(`card.type.${c.type}`);
    }
  });
  it("use every effect the engine implements, once each", () => {
    expect(CARDS.map((c) => c.effectId).sort()).toEqual([...CARD_EFFECT_IDS].sort());
  });
  it("make up the 53-card deck", () => {
    expect(CARDS.reduce((n, c) => n + c.copies, 0)).toBe(53);
  });
  it("reach the rules engine with their requirements", () => {
    for (const c of CARDS) {
      const rules = content.cards.find((r) => r.id === c.id);
      expect(rules).toMatchObject({ effectId: c.effectId, copies: c.copies, type: c.type });
      expect(rules?.requiresMenace).toBe(c.requiresMenace);
      expect(rules?.requiresMenacePair).toBe(c.requiresMenacePair);
      expect(rules?.setAside).toBe(c.setAside);
    }
    expect(content.cards.filter((c) => c.setAside).map((c) => c.id)).toEqual(["ragnarok"]);
  });
  it("tell what happens to a burned Holding's Banners, as the engine does", () => {
    // The engine destroys a burned Manor's Banners with it (burnManor ->
    // removeHolding -> removeBanner; a rebuilt Manor gets a fresh Banner at
    // home) and removes one Banner when a Stronghold is knocked back to a
    // Manor (reduceStronghold). packages/rules/test/new-cards.test.ts proves
    // both, and spec §19.15/§19.24/§19.26 say "burns down with its Banner".
    // Every card that burns or reduces a Holding must say so in its rules
    // text, or players learn the loss only after it happens.
    for (const id of ["dragons_landing", "raiders", "siege_fireball"] as const) {
      expect(EN[`card.${id}.rules`], `${id} rules text never mentions the Banner loss`).toMatch(/banner/i);
    }
    // The confirmation dialog is the last thing a player reads before the
    // card resolves (CONFIRMED_CARDS in the web ui store): every confirmation
    // text of a card that destroys or reduces a Holding must say so too.
    // Dragons Landing -> target.landing, Siege Fireball -> target.fireball;
    // Ragnarök and The Plague confirm too but destroy no Holding.
    for (const key of ["target.landing", "target.fireball"] as const) {
      expect(EN[key], `${key} never mentions the Banner loss`).toMatch(/banner/i);
    }
    // The Chronicle and feed sentences for the same events carry the loss as
    // well (log.* / feed.* asserted exactly in apps/web/test).
    for (const key of [
      "log.holding_destroyed",
      "log.raided",
      "log.fireballed",
      "log.besieged",
      "feed.dragon_burned",
      "feed.dragon_burned_you",
      "feed.dragon_reduced",
      "feed.dragon_reduced_you",
      "feed.raided",
      "feed.raided_you",
      "feed.fireballed",
      "feed.fireballed_you",
      "feed.besieged",
      "feed.besieged_you",
    ] as const) {
      expect(EN[key], `${key} never mentions the Banner loss`).toMatch(/banner/i);
    }
  });
});

describe("standard decks by player count", () => {
  const deckOf = (players: number) => newGame(players).cardDeck.map((c) => c.split("#")[0]);
  it.each([2, 3, 4])("%i players: Ragnarök waits outside the draw pile", (players) => {
    const s = newGame(players);
    expect(s.setAsideCardIds).toEqual(["ragnarok#1"]);
    expect(s.cardDeck.some((c) => c.startsWith("ragnarok#"))).toBe(false);
  });
  it("2 players: no Dragon Whisperer, Treasure Hunter or Teleportation Mishap", () => {
    const deck = deckOf(2);
    expect(deck).toHaveLength(47);
    expect(deck).not.toContain("dragon_whisperer");
    expect(deck).not.toContain("treasure_hunter");
    expect(deck).not.toContain("teleportation_mishap");
  });
  it.each([3, 4])("%i players: the full deck, since two Region Menaces can swap", (players) => {
    const deck = deckOf(players);
    expect(deck).toHaveLength(52);
    expect(deck.filter((c) => c === "teleportation_mishap")).toHaveLength(2);
    expect(deck.filter((c) => c === "treasure_hunter")).toHaveLength(1);
  });
  // Checked through target enumeration, not the predicate setup uses. A
  // Menace's kind of place never changes, so the opening board decides it.
  it.each([2, 3, 4])("%i players: deals Teleportation Mishap only when it has a target", (players) => {
    const s = newGame(players);
    const dealt = s.cardDeck.some((c) => c.startsWith("teleportation_mishap#"));
    const targets = enumerateCardTargets(engine.ctx, s, "P1", "teleportation_mishap#1");
    expect(targets.length > 0).toBe(dealt);
  });
});

describe("quest definitions (§27, §40)", () => {
  it("have unique ids and text for every key", () => {
    expect(new Set(QUESTS.map((q) => q.id)).size).toBe(QUESTS.length);
    for (const q of QUESTS) {
      expectKey(q.nameKey);
      expectKey(q.descriptionKey);
    }
  });
  it("use every condition the engine implements, once each", () => {
    expect(QUESTS.map((q) => q.conditionId).sort()).toEqual([...QUEST_CONDITION_IDS].sort());
  });
  it("state the same number the engine checks", () => {
    const s = newGame(3);
    const counted = [
      "friend_of_the_forest",
      "monster_problems",
      "grand_tour",
      "diverse_realm",
      "patron_of_heroes",
      "arcane_scholar",
      "prosperous_estates",
      "far_reaches",
    ] as const;
    for (const id of counted) {
      const { target } = evaluateQuestCondition(engine.ctx, s, "P1", id);
      expect(EN[`quest.${id}.description`], id).toMatch(new RegExp(`\\b${target}\\b`));
    }
  });

  // "Play N <type> cards" Quests must be reachable with the cards actually in
  // the draw pile (set-aside cards such as Ragnarök join it only near the
  // end). Model a player who draws CARDS_DRAWN cards over a match
  // (hypergeometric, ignoring reshuffles, which only help) and require a fair
  // chance of drawing enough of that type. With 3 Heroes in the 20-card
  // 2-player deck, Patron of Heroes at 3 gave under 2%; at 2 it gave about 20%.
  const CARDS_DRAWN = 6;
  const MIN_CHANCE = 0.15;
  const choose = (n: number, k: number): number => (k < 0 || k > n ? 0 : Array.from({ length: k }, (_, i) => (n - i) / (i + 1)).reduce((a, b) => a * b, 1));
  const atLeast = (deck: number, hits: number, draws: number, need: number): number => {
    let p = 0;
    for (let k = need; k <= Math.min(hits, draws); k++) p += (choose(hits, k) * choose(deck - hits, draws - k)) / choose(deck, draws);
    return p;
  };
  const playQuests: [QuestConditionId, CardType][] = [
    ["patron_of_heroes", "hero"],
    ["arcane_scholar", "spell"],
  ];
  it.each([2, 3, 4])("card-play Quests are reachable with %i players", (players) => {
    const s = newGame(players);
    const typeOf = (id: string) => content.cards.find((c) => id.startsWith(`${c.id}#`))?.type;
    for (const [quest, type] of playQuests) {
      const need = evaluateQuestCondition(engine.ctx, s, "P1", quest).target;
      const hits = s.cardDeck.filter((c) => typeOf(c) === type).length;
      expect(atLeast(s.cardDeck.length, hits, CARDS_DRAWN, need), `${quest} with ${players} players`).toBeGreaterThanOrEqual(MIN_CHANCE);
    }
  });
});

describe("Sealed Charge definitions (§27A)", () => {
  it("have unique ids and text for every key", () => {
    expect(new Set(CHARGES.map((c) => c.id)).size).toBe(CHARGES.length);
    for (const c of CHARGES) {
      expectKey(c.nameKey);
      expectKey(c.descriptionKey);
    }
  });
  it("reach the rules engine", () => {
    expect(content.charges).toEqual(CHARGES.map((c) => ({ id: c.id, goal: c.goal })));
  });
  it("state the number the engine checks, and name the landmark or Menace", () => {
    for (const c of CHARGES) {
      const text = EN[c.descriptionKey] ?? "";
      const g = c.goal;
      if (g.kind === "landmark") expect(text, c.id).toContain(EN[`landmark.${g.landmarkId}`]);
      else expect(text, c.id).toContain(`${g.count} `);
      if (g.kind === "menace") expect(text, c.id).toContain(EN[`menace.${g.menaceType}.name`]);
      if (g.kind === "banners") expect(text, c.id).toContain(EN[`resource.${g.resource}`]);
    }
  });
  it("can all be met on every island: its landmarks and enough Regions are there", () => {
    expect(ISLANDS.length).toBeGreaterThan(10);
    for (const map of ISLANDS) {
      const ctx = createRulesEngine({ ...content, board: toBoardTopology(map) }).ctx;
      const everything = { ...standardRuleset(4), activeMenaces: [...ALL_MENACES] };
      expect(chargeDeckFor(ctx, everything), map.id).toEqual(CHARGES.map((c) => c.id));
    }
  });
  it.each([
    [2, ["troll_herder", "friend_of_outlaws"]],
    [3, ["troll_herder", "dragon_tamer"]],
    [4, ["troll_herder", "dragon_tamer", "witchs_errand"]],
  ] as const)("%i players: a deck of 12 plus the Menaces in play", (players, menaces) => {
    const deck = chargeDeckFor(engine.ctx, standardRuleset(players, { sealedCharges: true }));
    expect(deck).toHaveLength(12 + menaces.length);
    expect(deck.filter((id) => CHARGES.find((c) => c.id === id)?.goal.kind === "menace")).toEqual(menaces);
  });
});

describe("other text keys", () => {
  it("cover every Menace, Harvest note, landmark, Route kind and resource", () => {
    for (const m of MENACES) {
      expectKey(m.nameKey);
      expectKey(m.rulesTextKey);
      expectKey(m.flavorTextKey);
    }
    for (const note of HARVEST_NOTES) expectKey(`harvest.${note}`);
    for (const map of Object.values(MAPS)) {
      for (const l of map.landmarks) expectKey(`landmark.${l.id}`);
      for (const r of map.routes) expectKey(`route.${r.kind}`);
      for (const r of map.regions) expectKey(`resource.${r.resource}`);
    }
  });
  it('call Routes "Routes" in rules and help text (the spec\'s term)', () => {
    // Names and flavour text (rival mottos included) may say "road"; rules,
    // help and tutorial text may not.
    const offenders = Object.entries(EN).filter(([key, text]) => key !== "route.road" && !/\.(name|flavor|motto)$/.test(key) && /\broads?\b/i.test(text));
    expect(offenders).toEqual([]);
  });
  it("explain the Warden's guard and what Buy Card does in the tool help texts", () => {
    // hireWarden sets guardedBy: until the start of the hirer's next turn no
    // rival may hire a Warden to move that Menace, while cards still can
    // (§26.1). The Warden's help text must say so, and every action-bar tool
    // needs a real help text (Buy Card once borrowed cost.card, which made
    // its tooltip repeat the price and explain nothing).
    expect(EN["help.warden"], "help.warden never mentions the guard").toMatch(/guard/i);
    for (const key of ["help.route", "help.manor", "help.stronghold", "help.market", "help.writ", "help.warden", "help.card"]) expectKey(key);
    // The refusal a rival sees when tapping a guarded Menace must say what
    // gets past the guard, for every card (§26.1), not just imply it.
    expect(EN["error.MENACE_GUARDED"], "the guard refusal never says cards can still move it").toMatch(/cards can still move/i);
    expectKey("inspect.menace_guarded");
  });
});

describe("rulesContentFor", () => {
  it("refuses a map that fails validation", () => {
    const broken: MapDefinition = { ...clone(GREENVALE_MAP), id: "broken", questParams: { kingsHighway: ["site_01", "site_01"] } };
    MAPS[broken.id] = broken;
    try {
      expect(() => rulesContentFor(broken.id)).toThrow(/Map broken is invalid: .*King's Highway/);
    } finally {
      delete MAPS[broken.id];
    }
  });
});


describe("Standard opening hands on the real map", () => {
  it.each([2, 3, 4])("deals exactly two private cards to all %i seats when setup finishes", (players) => {
    let state = newGame(players);
    const initialDeck = state.cardDeck.length;
    for (let step = 0; state.status === "setup" && step < 30; step++) {
      expect(Object.values(state.players).every((p) => p.hand.length === 0)).toBe(true);
      const playerId = state.activePlayerId;
      const legal = getLegalActions(engine.ctx, state, playerId);
      const intent: CommandIntent = legal.mode === "setup_manor"
        ? { type: "place_initial_manor", siteId: legal.initialManorSites[0]! }
        : legal.mode === "setup_route"
          ? { type: "place_initial_route", routeId: legal.initialRoutes[0]! }
          : { type: "assign_initial_banners", assignments: {} };
      const result = engine.applyCommand(state, { ...intent, matchId: state.matchId, playerId, commandId: `setup-${step}` });
      expect(result.accepted, JSON.stringify(result.error)).toBe(true);
      state = result.newState!;
    }
    expect(state.status).toBe("playing");
    for (const player of Object.values(state.players)) expect(player.hand).toHaveLength(2);
    expect(state.cardDeck).toHaveLength(initialDeck - 2 * players);
    expect(new Set(Object.values(state.players).flatMap((p) => p.hand)).size).toBe(2 * players);
  });
});
