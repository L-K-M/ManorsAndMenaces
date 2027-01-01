import { describe, expect, it } from "vitest";
import { GREENVALE_MAP as map } from "@manors-menaces/content";
import { RULESET_VERSION, standardRuleset, type GameEvent, type GameState } from "@manors-menaces/rules";
import { engineFor } from "../src/lib/game/engine.js";
import { DIGEST_MIN_ITEMS, awayDigest, feedItemsFor, keepAimedAtViewer, listText, routeName, siteName, type FeedBatch } from "../src/lib/game/feed.js";

const state: GameState = engineFor(map.id).createGame({
  matchId: "feed-test",
  seed: "feed-test",
  rulesetVersion: RULESET_VERSION,
  ruleset: standardRuleset(3),
  players: [
    { id: "P1", displayName: "Alice" },
    { id: "P2", displayName: "Bertram" },
    { id: "P3", displayName: "Cordelia" },
  ],
});

const site = map.sites.find((s) => !s.landmarkId)!;
const [r1, r2] = map.regions as [(typeof map.regions)[number], (typeof map.regions)[number]];

const manor = (playerId: string): GameEvent => ({ type: "holding_built", playerId, holdingId: `h-${playerId}`, siteId: site.id, free: false });

describe("feedItemsFor", () => {
  it("tells another player's build with its place and board point", () => {
    const [item] = feedItemsFor([manor("P2")], state, map, "P1");

    expect(item).toMatchObject({ actorId: "P2", text: `Bertram built a Manor at ${siteName(map, site.id)}`, at: { x: site.x, y: site.y } });
  });

  it("leaves out the viewer's own actions", () => {
    expect(feedItemsFor([manor("P1")], state, map, "P1")).toEqual([]);
  });

  it("names Routes by the Region their ends share", () => {
    const route = map.routes[0]!;
    const [item] = feedItemsFor([{ type: "route_built", playerId: "P3", routeId: route.id, free: false }], state, map, "P1");

    expect(item?.text).toBe(`Cordelia built a Route by ${routeName(map, route.id)}`);
    expect(item?.at).not.toBeNull();
  });

  it("speaks to the viewer when a Writ sends their Banner home", () => {
    const writ: GameEvent = {
      type: "banner_displaced",
      byPlayerId: "P3",
      ownerId: "P1",
      bannerId: "b1",
      fromRegionId: r1.id,
      toRegionId: null,
      cause: "royal_writ",
    };

    const [mine] = feedItemsFor([writ], state, map, "P1");
    const [theirs] = feedItemsFor([writ], state, map, "P2");

    expect(mine).toMatchObject({ text: `Cordelia sent your Banner home from ${r1.name} with a Royal Writ`, againstViewer: true });
    expect(theirs).toMatchObject({ text: `Cordelia sent Alice's Banner home from ${r1.name} with a Royal Writ`, againstViewer: false });
  });

  it("groups one player's Banner moves into one line", () => {
    const events: GameEvent[] = [
      { type: "banner_assigned", playerId: "P2", bannerId: "b1", fromRegionId: null, toRegionId: r1.id },
      { type: "banner_assigned", playerId: "P2", bannerId: "b2", fromRegionId: null, toRegionId: r2.id },
    ];

    const items = feedItemsFor(events, state, map, "P1");

    expect(items.map((i) => i.text)).toEqual([`Bertram planted Banners in ${r1.name} and ${r2.name}`]);
  });

  it("tells both the planted and the recalled Banners of one reassignment", () => {
    const events: GameEvent[] = [
      { type: "banner_assigned", playerId: "P2", bannerId: "b1", fromRegionId: null, toRegionId: r1.id },
      { type: "banner_assigned", playerId: "P2", bannerId: "b2", fromRegionId: r2.id, toRegionId: null },
    ];

    const items = feedItemsFor(events, state, map, "P1");

    expect(items.map((i) => i.text)).toEqual([`Bertram planted a Banner in ${r1.name}`, "Bertram brought a Banner home"]);
  });

  it("shows a rival's harvest and the viewer's own harvest", () => {
    const events = (playerId: string): GameEvent[] => [
      { type: "banner_harvested", playerId, bannerId: "b1", regionId: r1.id, produced: "grain", amount: 2, notes: [] },
      { type: "harvest_completed", playerId, total: 2, byType: { grain: 2 } },
    ];

    const [rival] = feedItemsFor(events("P2"), state, map, "P1");
    const [own] = feedItemsFor(events("P1"), state, map, "P1");

    expect(rival).toMatchObject({ text: "Bertram harvested 2 Grain", self: false, gains: { resources: { grain: 2 } } });
    expect(own).toMatchObject({ text: "Your harvest: 2 Grain", self: true });
  });

  it("reports payments only to the players involved", () => {
    const paid: GameEvent = { type: "resource_transferred", fromPlayerId: "P2", toPlayerId: "P1", resource: "stone", amount: 1, reason: "royal_writ" };

    expect(feedItemsFor([paid], state, map, "P1").map((i) => i.text)).toEqual(["Bertram paid you 1 Stone"]);
    expect(feedItemsFor([paid], state, map, "P3")).toEqual([]);
  });

  it("leaves out the payer's own Writ bribe", () => {
    const paid: GameEvent = { type: "resource_transferred", fromPlayerId: "P2", toPlayerId: "P1", resource: "stone", amount: 1, reason: "royal_writ" };

    expect(feedItemsFor([paid], state, map, "P2")).toEqual([]);
  });
});

describe("feedItemsFor: second-wave cards", () => {
  const route = map.routes[0]!;
  const place = siteName(map, site.id);

  it("tells a burned Route to its owner as aimed at them, with where it smoulders", () => {
    const burned: GameEvent = { type: "route_burned", byPlayerId: "P2", ownerId: "P1", routeId: route.id };

    const [mine] = feedItemsFor([burned], state, map, "P1");
    const [theirs] = feedItemsFor([burned], state, map, "P3");

    expect(mine).toMatchObject({
      actorId: "P2",
      text: `Bertram burned down your Route by ${routeName(map, route.id)}. Only you may rebuild it until your next turn ends`,
      againstViewer: true,
    });
    expect(mine?.at).toBeTruthy();
    expect(theirs).toMatchObject({ text: `Bertram burned down Alice's Route by ${routeName(map, route.id)}`, againstViewer: false });
    expect(feedItemsFor([burned], state, map, "P2")).toEqual([]);
  });

  it("tells everyone, the caster too, where the random dragon struck", () => {
    const events: GameEvent[] = [
      { type: "dragon_landed", byPlayerId: "P2", ownerId: "P1", holdingId: "h1", siteId: site.id },
      { type: "holding_destroyed", byPlayerId: "P2", ownerId: "P1", holdingId: "h1", siteId: site.id, bannerIds: ["b1"], cause: "dragons_landing" },
    ];

    expect(feedItemsFor(events, state, map, "P2")).toEqual([
      { actorId: null, text: `A dragon burned down Alice's Manor at ${place} with its Banner`, at: { x: site.x, y: site.y }, gains: null, againstViewer: false, self: false },
    ]);
    expect(feedItemsFor(events, state, map, "P1")).toMatchObject([{ text: `A dragon burned down your Manor at ${place} with its Banner`, againstViewer: true }]);
  });

  it("points a policy that turned the dragon away at the landing site, for its holder too", () => {
    const events: GameEvent[] = [
      { type: "dragon_landed", byPlayerId: "P2", ownerId: "P1", holdingId: "h1", siteId: site.id },
      { type: "insurance_claimed", playerId: "P1", cardId: "royal_insurance_policy#1", against: "dragons_landing" },
    ];

    expect(feedItemsFor(events, state, map, "P1")).toMatchObject([
      { actorId: "P1", text: "Your Royal Insurance Policy protected you from Dragon's Landing", at: { x: site.x, y: site.y } },
    ]);
    expect(feedItemsFor(events, state, map, "P2")).toMatchObject([{ text: "Alice's Royal Insurance Policy protected them from Dragon's Landing" }]);
  });

  it("counts the viewer's own Banners the Plague sickened", () => {
    const banner = (id: string, ownerId: string) => ({ id, ownerId, holdingId: "h", regionId: r1.id, settled: true });
    const sickened: GameState = { ...state, banners: { b1: banner("b1", "P1"), b2: banner("b2", "P3"), b3: banner("b3", "P3") } };
    const plague: GameEvent = { type: "effect_started", effect: "plague", siteId: site.id, bannerIds: ["b1", "b2", "b3"], playerId: "P2" };

    expect(feedItemsFor([plague], sickened, map, "P1")).toMatchObject([
      { actorId: "P2", text: `Bertram spread the Plague around ${place}: 1 of your Banners fell sick`, at: { x: site.x, y: site.y }, againstViewer: true },
    ]);
    expect(feedItemsFor([plague], sickened, map, "P2")).toEqual([]);
  });

  it("tells a hand swap and a card's taking to the player they hit", () => {
    const swap: GameEvent = { type: "hands_swapped", playerId: "P2", opponentId: "P1", handSize: 4, opponentHandSize: 2 };
    const taken: GameEvent = { type: "resource_transferred", fromPlayerId: "P1", toPlayerId: "P2", resource: "grain", amount: 1, reason: "card_effect" };

    expect(feedItemsFor([swap, taken], state, map, "P1")).toMatchObject([
      { text: "Bertram swapped hands with you: you now hold 2 cards", againstViewer: true },
      { text: "Bertram took 1 Grain from you", againstViewer: true },
    ]);
    expect(feedItemsFor([swap, taken], state, map, "P3").map((i) => i.text)).toEqual(["Bertram swapped hands with Alice"]);
    expect(feedItemsFor([taken], state, map, "P2")).toEqual([]);
  });

  it("uses the singular for one card or one sick Banner, and the ruleset's receive amount for trades", () => {
    const swap: GameEvent = { type: "hands_swapped", playerId: "P2", opponentId: "P1", handSize: 3, opponentHandSize: 1 };
    expect(feedItemsFor([swap], state, map, "P1")).toMatchObject([{ text: "Bertram swapped hands with you: you now hold a card" }]);

    const banner = (id: string, ownerId: string) => ({ id, ownerId, holdingId: "h", regionId: r1.id, settled: true });
    const sickened: GameState = { ...state, banners: { b1: banner("b1", "P3") } };
    const plague: GameEvent = { type: "effect_started", effect: "plague", siteId: site.id, bannerIds: ["b1"], playerId: "P2" };
    expect(feedItemsFor([plague], sickened, map, "P1")).toMatchObject([{ text: `Bertram spread the Plague around ${place}: a Banner fell sick` }]);

    const trade: GameEvent = { type: "market_traded", playerId: "P2", give: "timber", giveAmount: 3, receive: "iron", tradePostSiteId: null };
    expect(feedItemsFor([trade], state, map, "P1").map((i) => i.text)).toEqual(["Bertram traded 3 Timber for 1 Iron"]);
    const rich: GameState = { ...state, ruleset: { ...state.ruleset, market: { ...state.ruleset.market, receive: 2 } } };
    expect(feedItemsFor([trade], rich, map, "P1").map((i) => i.text)).toEqual(["Bertram traded 3 Timber for 2 Iron"]);
  });

  it("tells every player of each Favour the Crown's Voice moves, from their side", () => {
    const a = map.sites[0]!;
    const b = map.sites.find((s) => s.id !== a.id && s.adjacentRegionIds.some((r) => a.adjacentRegionIds.includes(r)))!;
    const region = map.regions.find((r) => a.adjacentRegionIds.includes(r.id) && b.adjacentRegionIds.includes(r.id))!;
    const won = (source: "rival" | "purse"): GameEvent => ({ type: "favour_won", playerId: "P2", rivalId: "P1", source, virtue: "plenty", siteId: a.id, rivalSiteId: b.id, score: 2, rivalScore: 0 });
    const told = (source: "rival" | "purse", viewer: string | null) => feedItemsFor([won(source)], state, map, viewer).map((i) => [i.text, i.againstViewer]);

    expect(told("rival", "P1")).toEqual([[`Bertram took 1 Favour from you (Plenty, ${region.name})`, true]]);
    expect(told("rival", "P2")).toEqual([[`You took 1 Favour from Alice (Plenty, ${region.name})`, false]]);
    expect(told("rival", "P3")).toEqual([[`Bertram took 1 Favour from Alice (Plenty, ${region.name})`, false]]);
    expect(told("purse", "P1")).toEqual([[`Bertram won 1 Favour from the Crown (Plenty, ${region.name})`, false]]);
    expect(told("purse", "P2")).toEqual([[`You won 1 Favour from the Crown (Plenty, ${region.name})`, false]]);
    expect(feedItemsFor([won("purse")], state, map, null)[0]?.at).not.toBeNull();
  });

  it("tells every viewer that the game ends with the round if the board stays full", () => {
    for (const viewer of ["P1", "P2", null]) {
      expect(feedItemsFor([{ type: "board_full" }], state, map, viewer)).toEqual([
        { actorId: null, text: "The board is full: the game ends with this round if it stays full", at: null, gains: null, againstViewer: false, self: false, omen: true },
      ]);
    }
  });

  it("tells every viewer as the last two rounds begin", () => {
    const omen = (text: string) => ({ actorId: null, text, at: null, gains: null, againstViewer: false, self: false, omen: true });
    for (const viewer of ["P1", "P2", null]) {
      expect(feedItemsFor([{ type: "reign_ending", round: 29, lastRound: 30 }], state, map, viewer)).toEqual([omen("The reign ends after round 30: the next round is the last")]);
      expect(feedItemsFor([{ type: "reign_ending", round: 30, lastRound: 30 }], state, map, viewer)).toEqual([omen("Round 30 is the last: when it ends, the most Renown wins")]);
    }
  });

  // Only the first proclamation is an omen: later ones come every round.
  it("proclaims the Crown's Levy to every viewer and tells others who answered it (§27.3)", () => {
    for (const viewer of ["P1", "P2", null]) {
      expect(feedItemsFor([{ type: "levy_proclaimed", resource: "essence", round: 16, current: null }], state, map, viewer)).toEqual([
        { actorId: null, text: "The King's Marshal proclaims the Crown's Levy: Essence for the court wizards' wards, from next round", at: null, gains: null, againstViewer: false, self: false, omen: true },
      ]);
      expect(feedItemsFor([{ type: "levy_proclaimed", resource: "grain", round: 17, current: "essence" }], state, map, viewer)).toEqual([
        { actorId: null, text: "The Crown levies Essence this round, and Grain next round", at: null, gains: null, againstViewer: false, self: false },
      ]);
    }
    const answered: GameEvent = { type: "levy_answered", playerId: "P2", resource: "essence", amount: 5, renown: 2 };
    expect(feedItemsFor([answered], state, map, "P1").map((i) => [i.actorId, i.text])).toEqual([["P2", "Bertram answered the Crown's Levy: +2 Renown"]]);
    expect(feedItemsFor([answered], state, map, "P2")).toEqual([]);
  });

  it("marks the omen for every viewer", () => {
    const omen: GameEvent = { type: "card_foretold", cardId: "ragnarok#1" };

    for (const viewer of ["P1", "P2", null]) {
      expect(feedItemsFor([omen], state, map, viewer)).toEqual([
        {
          actorId: null,
          text: "Ragnarök has been foretold! It now lies somewhere in the deck",
          at: null,
          gains: null,
          againstViewer: false,
          self: false,
          omen: true,
        },
      ]);
    }
  });
});

describe("feedItemsFor: third-wave cards", () => {
  const place = siteName(map, site.id);
  const at = { x: site.x, y: site.y };
  const hit = { byPlayerId: "P2", ownerId: "P1", holdingId: "h1", siteId: site.id } as const;

  it("tells a raid to the Manor's owner as aimed at them, and leaves it out for its caster", () => {
    const raid: GameEvent = { type: "holding_destroyed", ...hit, bannerIds: ["b1"], cause: "raiders" };

    expect(feedItemsFor([raid], state, map, "P1")).toEqual([
      {
        actorId: "P2",
        text: `Bertram's raiders burned down your Manor at ${place} with its Banner. Only you may rebuild there until your next turn ends`,
        at,
        gains: null,
        againstViewer: true,
        self: false,
      },
    ]);
    expect(feedItemsFor([raid], state, map, "P3")).toMatchObject([{ text: `Bertram's raiders burned down Alice's Manor at ${place} with its Banner`, againstViewer: false }]);
    expect(feedItemsFor([raid], state, map, "P2")).toEqual([]);
  });

  it("says a Siege Fireball's ruin is for good, and that a besieged Stronghold may rise again", () => {
    const events: GameEvent[] = [
      { type: "holding_destroyed", ...hit, bannerIds: ["b1"], cause: "siege_fireball" },
      { type: "site_ruined", byPlayerId: "P2", siteId: site.id },
      { type: "holding_reduced", ...hit, bannerId: "b1", cause: "siege_engines" },
    ];

    expect(feedItemsFor(events, state, map, "P1").map((i) => [i.text, i.at, i.againstViewer])).toEqual([
      [`Bertram's Siege Fireball left your Manor at ${place} in ruins, and your Banner burned with it. Nobody may build there again`, at, true],
      [`Bertram's siege engines knocked your Stronghold at ${place} back to a Manor and removed one of your Banners. You may raise it again`, at, true],
    ]);
    expect(feedItemsFor(events, state, map, "P3").map((i) => i.text)).toEqual([
      `Bertram's Siege Fireball left Alice's Manor at ${place} in ruins, and its Banner burned with it`,
      `Bertram's siege engines knocked Alice's Stronghold at ${place} back to a Manor and removed one of its Banners`,
    ]);
  });

  it("tells Renown and Grain taken to the player who lost them", () => {
    const events: GameEvent[] = [
      { type: "renown_lost", byPlayerId: "P2", playerId: "P1", amount: 1, cause: "disgrace" },
      { type: "renown_stolen", byPlayerId: "P3", fromPlayerId: "P1", amount: 1 },
      { type: "resources_lost", byPlayerId: "P2", playerId: "P1", resource: "grain", amount: 2, cause: "sabotage" },
    ];

    expect(feedItemsFor(events, state, map, "P1")).toMatchObject([
      { actorId: "P2", text: "Bertram disgraced you: you lose 1 Renown for the rest of the game", againstViewer: true },
      { actorId: "P3", text: "Cordelia stole 1 Renown from you, for the rest of the game", againstViewer: true },
      { actorId: "P2", text: "Bertram burned down your grain silo: you lose 2 Grain", againstViewer: true },
    ]);
    // Cordelia's own steal is left out of her feed.
    expect(feedItemsFor(events, state, map, "P3").map((i) => [i.text, i.againstViewer])).toEqual([
      ["Bertram disgraced Alice: 1 Renown lost for good", false],
      ["Bertram burned down Alice's grain silo: 2 Grain lost", false],
    ]);
  });
});

describe("listText", () => {
  it("joins with commas and a final 'and'", () => {
    expect(listText(["A"])).toBe("A");
    expect(listText(["A", "B", "C"])).toBe("A, B and C");
  });
});

describe("awayDigest", () => {
  const batch = (seq: number, playerId: string, seenBy: string[]): FeedBatch => ({ seq, events: [manor(playerId)], state, seenBy: new Set(seenBy) });

  it("stays quiet after a few actions the viewer watched", () => {
    const batches = Array.from({ length: DIGEST_MIN_ITEMS - 1 }, (_, i) => batch(i + 1, "P2", ["P1"]));

    expect(awayDigest(batches, map, "P1", 0)).toBeNull();
  });

  it("lists many actions even if the viewer watched them", () => {
    const batches = Array.from({ length: DIGEST_MIN_ITEMS }, (_, i) => batch(i + 1, "P2", ["P1"]));

    // They watched them all: the recap of a busy round, not a catch-up.
    const recap = awayDigest(batches, map, "P1", 0);
    expect(recap?.missed).toBe(false);
    expect(recap?.items).toHaveLength(DIGEST_MIN_ITEMS);
  });

  it("lists anything the viewer missed behind the curtain, but not their own actions", () => {
    const batches = [batch(1, "P1", ["P1"]), batch(2, "P2", [])];

    const digest = awayDigest(batches, map, "P1", 0);
    expect(digest?.missed).toBe(true);
    expect(digest?.items.map((i) => i.actorId)).toEqual(["P2"]);
  });

  it("starts after what the viewer has already caught up on", () => {
    const batches = [batch(1, "P2", []), batch(2, "P3", ["P1"])];

    expect(awayDigest(batches, map, "P1", 1)).toBeNull();
  });
});

describe("keepAimedAtViewer", () => {
  const swap = feedItemsFor([{ type: "hands_swapped", playerId: "P2", opponentId: "P1", handSize: 2, opponentHandSize: 2 }], state, map, "P1")[0]!;
  const builds = Array.from({ length: 10 }, (_, i) => ({ ...feedItemsFor([manor("P3")], state, map, "P1")[0]!, text: `build ${i}` }));

  it("keeps what was done to the viewer when only the last few lines fit", () => {
    expect(swap.againstViewer).toBe(true);
    for (const max of [2, 5, 8]) {
      const kept = keepAimedAtViewer([swap, ...builds], max);

      expect(kept, `max ${max}`).toEqual([swap, ...builds.slice(-(max - 1))]);
    }
  });

  it("keeps nothing when there is no room", () => {
    expect(keepAimedAtViewer([swap, ...builds], 0)).toEqual([]);
  });

  it("keeps the newest lines when nothing was aimed at the viewer", () => {
    expect(keepAimedAtViewer(builds, 3)).toEqual(builds.slice(-3));
  });

  it("keeps everything that fits, in order", () => {
    const items = [builds[0]!, swap, builds[1]!];

    expect(keepAimedAtViewer(items, 5)).toEqual(items);
  });

  it("keeps the newest of the lines aimed at the viewer when even those do not fit", () => {
    const swaps = [1, 2, 3].map((n) => ({ ...swap, text: `swap ${n}` }));

    expect(keepAimedAtViewer([swaps[0]!, builds[0]!, swaps[1]!, swaps[2]!], 2)).toEqual([swaps[1], swaps[2]]);
  });
});
