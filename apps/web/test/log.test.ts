import { describe, expect, it } from "vitest";
import { clone, mvpRuleset, standardRuleset, type GameEvent } from "@manors-menaces/rules";
import { mapFor } from "../src/lib/game/engine.js";
import { crownsVoiceText, endCauseOf, formatEvents, rebuildLog, routeName, siteName } from "../src/lib/game/log.js";
import { engine, playGame } from "./helpers.js";

// Regression: after Continue or Load the Chronicle was empty, although the
// save holds the full command history.
describe("rebuildLog", () => {
  const map = mapFor("greenvale");
  const game = playGame(mvpRuleset(), "chronicle", 2, 120);

  it("rebuilds the Chronicle of a saved game from its history", () => {
    const r = rebuildLog(engine, map, game.initial, game.commands, game.final);

    expect(r.complete).toBe(true);
    expect(r.entries.some((e) => e.kind === "turn")).toBe(true);
    expect(r.entries.some((e) => /harvested/.test(e.text))).toBe(true);
    expect(r.entries.every((e) => !e.provisional)).toBe(true);
  });

  it("keeps what it could replay and says the rest is unavailable when the history diverges", () => {
    // Dropping a command (as unrecorded debug commands do) breaks the replay.
    const broken = [...game.commands.slice(0, 40), ...game.commands.slice(41)];
    const r = rebuildLog(engine, map, game.initial, broken, game.final);

    expect(r.complete).toBe(false);
    expect(r.entries.length).toBeGreaterThan(1);
    expect(r.entries.at(-1)?.text).toMatch(/could not be restored/);
  });

  // Regression (review): loading replays the history, so a save whose initial
  // state the engine cannot apply commands to (damaged, or from an older
  // version) threw out of GameSession.fromSave and could not be loaded.
  it("does not throw when the engine cannot apply a damaged history", () => {
    const damaged = clone(game.initial);
    for (const p of Object.values(damaged.players)) delete (p as Partial<typeof p>).stats;
    const r = rebuildLog(engine, map, damaged, game.commands, game.final);

    expect(r.complete).toBe(false);
    expect(r.entries.at(-1)?.text).toMatch(/could not be restored/);
  });

  it("detects a saved state the history does not reach", () => {
    const r = rebuildLog(engine, map, game.initial, game.commands.slice(0, 60), game.final);
    expect(r.complete).toBe(false);
  });
});

describe("formatEvents: second-wave cards", () => {
  const map = mapFor("greenvale");
  const state = playGame(mvpRuleset(), "second-wave", 2, 0).initial;
  const site = map.sites.find((s) => !s.landmarkId)!;
  const place = siteName(map, site.id);
  const lines = (events: GameEvent[]) => formatEvents(events, state, map).map((e) => [e.kind, e.text, e.playerId]);

  it("tells where Dragon's Landing came down and what it did, as nobody's own action", () => {
    // Formatted against the state after the batch, where the Stronghold is already a Manor.
    const reduced: GameEvent[] = [
      { type: "dragon_landed", byPlayerId: "P1", ownerId: "P2", holdingId: "h9", siteId: site.id },
      { type: "holding_reduced", byPlayerId: "P1", ownerId: "P2", holdingId: "h9", siteId: site.id, bannerId: "b9", cause: "dragons_landing" },
    ];
    expect(lines(reduced)).toEqual([
      ["important", `A dragon landed on Player 2's Stronghold at ${place}!`, null],
      ["important", `Player 2's Stronghold at ${place} was knocked back to a Manor and lost a Banner.`, null],
    ]);
    const razed: GameEvent = { type: "holding_destroyed", byPlayerId: "P1", ownerId: "P2", holdingId: "h9", siteId: site.id, bannerIds: ["b9"], cause: "dragons_landing" };
    expect(lines([razed])).toEqual([["important", `Player 2's Manor at ${place} burned to the ground with its Banner.`, null]]);
  });

  it("names the burned Route by its kind and place, and says when anyone may rebuild it", () => {
    const route = map.routes.find((r) => r.kind === "bridge")!;
    const burned: GameEvent = { type: "route_burned", byPlayerId: "P1", ownerId: "P2", routeId: route.id };
    const cooled: GameEvent = { type: "effect_expired", effect: "smouldering", playerId: "P2" };

    expect(lines([burned, cooled])).toEqual([
      ["important", `Player 1 burned down Player 2's bridge by ${routeName(map, route.id)}.`, "P1"],
      ["info", "The embers have cooled on Player 2's burned Route(s): anyone may build there again.", "P2"],
    ]);
  });

  it("tells the Plague, its cure, a policy paying out, the Bard and a hand swap", () => {
    const events: GameEvent[] = [
      { type: "effect_started", effect: "plague", siteId: site.id, bannerIds: ["b1", "b2"], playerId: "P1" },
      { type: "insurance_claimed", playerId: "P2", cardId: "royal_insurance_policy#1", against: "the_plague" },
      { type: "effect_expired", effect: "plague", playerId: "P2" },
      { type: "renown_gained", playerId: "P2", amount: 1, cause: "unreliable_bard" },
      { type: "hands_swapped", playerId: "P2", opponentId: "P1", handSize: 3, opponentHandSize: 1 },
    ];
    expect(lines(events).map(([, text]) => text)).toEqual([
      `Player 1 brought the Plague to ${place}: 2 Banners fell sick.`,
      "Player 2's Royal Insurance Policy paid out against The Plague.",
      "Player 2's sick Banners sit out this Harvest, then recover from the Plague.",
      "The Unreliable Bard sang of Player 2's deeds: +1 Renown.",
      "Player 2 swapped hands with Player 1.",
    ]);
  });

  it("says one sick Banner in the singular, and the trade's receive amount from the ruleset", () => {
    expect(lines([{ type: "effect_started", effect: "plague", siteId: site.id, bannerIds: ["b1"], playerId: "P1" }]).map(([, text]) => text)).toEqual([
      `Player 1 brought the Plague to ${place}: a Banner fell sick.`,
    ]);

    const trade: GameEvent = { type: "market_traded", playerId: "P1", give: "timber", giveAmount: 3, receive: "iron", tradePostSiteId: null };
    expect(lines([trade]).map(([, text]) => text)).toEqual(["Player 1 traded 3 Timber for 1 Iron."]);
    const rich = clone(state);
    rich.ruleset.market.receive = 2;
    expect(formatEvents([trade], rich, map).map((e) => e.text)).toEqual(["Player 1 traded 3 Timber for 2 Iron."]);
  });

  it("says a card took what a Writ's bribe pays", () => {
    const moved = (reason: "card_effect" | "royal_writ"): GameEvent => ({
      type: "resource_transferred",
      fromPlayerId: "P2",
      toPlayerId: "P1",
      resource: "iron",
      amount: 1,
      reason,
    });
    expect(lines([moved("card_effect"), moved("royal_writ")])).toEqual([
      ["info", "Player 1 took 1 Iron from Player 2.", "P1"],
      ["info", "Player 2 paid Player 1 1 Iron.", "P2"],
    ]);
  });

  it("marks the omen and a Ragnarök ending as omens, and reads the ending back", () => {
    const entries = formatEvents(
      [
        { type: "card_foretold", cardId: "ragnarok#1" },
        { type: "game_won", playerId: "P2", renown: 9, cause: "ragnarok" },
      ],
      state,
      map,
    );
    expect(entries.map((e) => [e.kind, e.text])).toEqual([
      ["omen", "An omen! Ragnarök has been foretold and now lies somewhere in the deck."],
      ["omen", "Ragnarök! The world ends, and Player 2 is crowned with 9 Renown."],
    ]);
    expect(endCauseOf(entries)).toBe("ragnarok");
    expect(endCauseOf(formatEvents([{ type: "game_won", playerId: "P2", renown: 12 }], state, map))).toBeNull();
    expect(endCauseOf([])).toBeNull();
  });

  it("tells each Favour the Crown's Voice moves, and the Voice turning", () => {
    const a = map.sites[0]!;
    const b = map.sites.find((s) => s.id !== a.id && s.adjacentRegionIds.some((r) => a.adjacentRegionIds.includes(r)))!;
    const region = map.regions.find((r) => a.adjacentRegionIds.includes(r.id) && b.adjacentRegionIds.includes(r.id))!;
    const won = (source: "rival" | "purse"): GameEvent => ({ type: "favour_won", playerId: "P1", rivalId: "P2", source, virtue: "might", siteId: a.id, rivalSiteId: b.id, score: 2, rivalScore: 1 });
    const entries = formatEvents([won("rival"), won("purse"), { type: "crowns_voice_turned", virtue: "roads", next: "plenty" }], state, map);
    expect(entries.map((e) => [e.kind, e.text, e.playerId])).toEqual([
      ["important", `The Crown favours Might: Player 1 beat Player 2 across ${region.name}, 2 to 1, and took 1 Favour from Player 2.`, "P1"],
      ["important", `The Crown favours Might: Player 1 beat Player 2 across ${region.name}, 2 to 1, and won 1 Favour from the Crown's purse.`, "P1"],
      ["info", "The Crown now favours Roads, and Plenty after that.", null],
    ]);
  });

  it("says what the Crown's Voice favours and when it speaks", () => {
    const voice = { current: "might", next: "roads", deck: { might: 7, roads: 7, plenty: 8 }, purse: 15, harvested: [], speaking: false } as const;
    const withVoice = (speaking: boolean, questDeck: string[]) => ({ ...clone(state), questDeck, crownsVoice: { ...voice, harvested: [], speaking } });
    expect(crownsVoiceText(withVoice(true, []))).toBe("The Crown favours Might (next: Roads)");
    // The Quest deck ran out this round: the Voice speaks from the next.
    expect(crownsVoiceText(withVoice(false, []))).toBe("From next round, the Crown favours Might (next: Roads)");
    expect(crownsVoiceText(withVoice(false, ["q"]))).toBe("Once the Quest deck is empty, the Crown favours Might (next: Roads)");
    expect(crownsVoiceText(state)).toBe("");
  });

  it("says when the board is full and who it crowns, and reads the ending back", () => {
    const entries = formatEvents(
      [
        { type: "board_full" },
        { type: "game_won", playerId: "P2", renown: 17, cause: "full_board" },
      ],
      state,
      map,
    );
    expect(entries.map((e) => [e.kind, e.text])).toEqual([
      ["omen", "The board is full: no Site is left to build on and every Holding is a Stronghold. If it is still full when this round ends, the game ends."],
      ["important", "The board is full. Player 2 wins with the most Renown: 17."],
    ]);
    expect(endCauseOf(entries)).toBe("full_board");
  });

  it("warns as the last two rounds begin, says the reign ended, and reads the ending back", () => {
    const entries = formatEvents(
      [
        { type: "reign_ending", round: 29, lastRound: 30 },
        { type: "reign_ending", round: 30, lastRound: 30 },
        { type: "game_won", playerId: "P2", renown: 14, cause: "last_round" },
      ],
      state,
      map,
    );
    expect(entries.map((e) => [e.kind, e.text])).toEqual([
      ["omen", "The reign ends after round 30. The next round is the last."],
      ["omen", "Round 30 is the last. When it ends, the most Renown wins."],
      ["important", "The reign has ended. Player 2 wins with the most Renown: 14."],
    ]);
    expect(endCauseOf(entries)).toBe("last_round");
  });

  it("proclaims the Crown's Levy, the first as an omen, and tells who answered it (§27.3)", () => {
    const entries = formatEvents(
      [
        { type: "levy_proclaimed", resource: "timber", round: 16, current: null },
        { type: "levy_proclaimed", resource: "stone", round: 17, current: "timber" },
        { type: "levy_answered", playerId: "P2", resource: "timber", amount: 5, renown: 1 },
      ],
      state,
      map,
    );
    expect(entries.map((e) => [e.kind, e.text, e.playerId])).toEqual([
      ["omen", "The King's Marshal rides in: the Crown's Levy begins next round, with Timber for the King's new fleet.", null],
      ["important", "The Crown's Levy this round: Timber. Next round the Marshal calls for Stone to mend the Royal Castle's walls.", null],
      ["important", "Player 2 answered the Crown's Levy with 5 Timber: +1 Renown.", "P2"],
    ]);
  });
});

describe("formatEvents: third-wave cards", () => {
  const map = mapFor("greenvale");
  const state = playGame(mvpRuleset(), "third-wave", 2, 0).initial;
  const site = map.sites.find((s) => !s.landmarkId)!;
  const place = siteName(map, site.id);
  const lines = (events: GameEvent[]) => formatEvents(events, state, map).map((e) => [e.kind, e.text, e.playerId]);
  const hit = { byPlayerId: "P1", ownerId: "P2", holdingId: "h9", siteId: site.id } as const;

  it("tells each attack on a Holding as its caster's action, and names the ruined Site", () => {
    expect(
      lines([
        { type: "holding_destroyed", ...hit, bannerIds: ["b9"], cause: "raiders" },
        { type: "holding_reduced", ...hit, bannerId: "b9", cause: "siege_engines" },
        { type: "holding_destroyed", ...hit, bannerIds: ["b9"], cause: "siege_fireball" },
        { type: "site_ruined", byPlayerId: "P1", siteId: site.id },
        { type: "effect_expired", effect: "razed", playerId: "P2" },
      ]),
    ).toEqual([
      ["important", `Player 1's raiders burned down Player 2's Manor at ${place} with its Banner.`, "P1"],
      ["important", `Player 1's siege engines knocked Player 2's Stronghold at ${place} back to a Manor and removed one of its Banners.`, "P1"],
      ["important", `Player 1's Siege Fireball burned down Player 2's Manor at ${place} with its Banner.`, "P1"],
      ["important", `The Site at ${place} lies in ruins: nobody may build there again.`, "P1"],
      ["info", "The ashes have cooled on Player 2's razed Site(s): anyone may build there again.", "P2"],
    ]);
  });

  it("tells Renown lost for good or stolen, and Grain burned", () => {
    expect(
      lines([
        { type: "renown_lost", byPlayerId: "P1", playerId: "P2", amount: 1, cause: "disgrace" },
        { type: "renown_stolen", byPlayerId: "P2", fromPlayerId: "P1", amount: 1 },
        { type: "resources_lost", byPlayerId: "P1", playerId: "P2", resource: "grain", amount: 2, cause: "sabotage" },
      ]),
    ).toEqual([
      ["important", "Player 1 disgraced Player 2, who loses 1 Renown for the rest of the game.", "P1"],
      ["important", "Player 2 stole 1 Renown from Player 1 for the rest of the game.", "P2"],
      ["important", "Player 1 burned down Player 2's grain silo: 2 Grain lost.", "P1"],
    ]);
  });
});

describe("formatEvents: places and Banner assignments", () => {
  const map = mapFor("greenvale");
  const state = playGame(standardRuleset(2), "places", 2, 0).initial;
  const lines = (events: GameEvent[], s = state) => formatEvents(events, s, map).map((e) => [e.kind, e.text, e.playerId]);

  it("names where a Menace moved by place, never by raw id", () => {
    const route = map.routes.find((r) => r.kind === "bridge")!;
    const region = map.regions[0]!;
    const [line] = lines([
      {
        type: "menace_moved",
        byPlayerId: "P1",
        menaceId: "menace_highwayman",
        from: { kind: "route", routeId: route.id },
        to: { kind: "route", routeId: route.id },
      },
    ]);
    // The Chronicle used to say "The Highwaywoman moved to bridge #17".
    expect(line?.[1]).toBe(`The Highwaywoman moved to the Route by ${routeName(map, route.id)}.`);
    expect(line?.[1]).not.toMatch(/#\d+/);

    const [regionLine] = lines([
      {
        type: "menace_moved",
        byPlayerId: null,
        menaceId: "menace_toll_troll",
        from: { kind: "region", regionId: region.id },
        to: { kind: "region", regionId: region.id },
      },
    ]);
    expect(regionLine?.[1]).toBe(`The Toll Troll moved to ${region.name}.`);
  });

  it("names a Site a Menace moved to by its landmark or Region, never by raw id", () => {
    // A plain Site (no landmark): the Chronicle used to say "site #5".
    const site = map.sites.find((s) => !s.landmarkId)!;
    const s = clone(state);
    s.menaces["menace_goblin_tinkers"] = {
      id: "menace_goblin_tinkers",
      type: "goblin_tinkers",
      location: { kind: "site", siteId: site.id },
      state: {},
    };
    const [line] = lines(
      [
        {
          type: "menace_moved",
          byPlayerId: "P1",
          menaceId: "menace_goblin_tinkers",
          from: { kind: "site", siteId: site.id },
          to: { kind: "site", siteId: site.id },
        },
      ],
      s,
    );
    expect(line?.[1]).toBe(`The Goblin Tinkers moved to ${siteName(map, site.id)}.`);
    expect(line?.[1]).not.toMatch(/#\d+/);
  });

  it("groups Banner assignments by player and names the Regions", () => {
    const r1 = map.regions[0]!;
    const r2 = map.regions[1]!;
    expect(
      lines([
        { type: "banner_assigned", playerId: "P1", bannerId: "b1", fromRegionId: null, toRegionId: r1.id },
        { type: "banner_assigned", playerId: "P1", bannerId: "b2", fromRegionId: null, toRegionId: r2.id },
      ]),
    ).toEqual([["info", `Player 1 planted Banners in ${r1.name} and ${r2.name}.`, "P1"]]);

    expect(
      lines([
        { type: "banner_assigned", playerId: "P1", bannerId: "b1", fromRegionId: null, toRegionId: r1.id },
        { type: "banner_assigned", playerId: "P1", bannerId: "b2", fromRegionId: r2.id, toRegionId: null },
      ]),
    ).toEqual([
      ["info", `Player 1 planted a Banner in ${r1.name}.`, "P1"],
      ["info", "Player 1 brought a Banner home.", "P1"],
    ]);

    expect(
      lines([
        { type: "banner_assigned", playerId: "P1", bannerId: "b1", fromRegionId: r1.id, toRegionId: null },
        { type: "banner_assigned", playerId: "P1", bannerId: "b2", fromRegionId: r2.id, toRegionId: null },
      ]),
    ).toEqual([["info", "Player 1 brought 2 Banners home.", "P1"]]);
  });
});
