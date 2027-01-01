// Balance simulator (spec §67–68): plays AI-vs-AI games and reports the
// telemetry the spec asks for, checked against the §68 targets.
//
// Usage: pnpm simulate [--games N] [--players 2|3|4] [--rules mvp|standard] [--level easy|normal|hard] [--max-rounds N] [--equal-turns]
//                       [--seats easy,normal,...] [--rotate] [--exclude-cards a,b] [--override JSON] [--map ID|drawn|drawn:ISLAND] [--target N]
//
// --seats gives each seat its own AI level (one value applies to all, like
// --level); --rotate rotates the seat levels each game, so seat order cannot
// decide a level comparison. The report adds per-level decision latency
// (chooseAction p50/p95/max) and a Wilson 95% interval on the seat win rates.
//
// --target sets the Renown needed to win, one of the goals a new game offers
// for these rules and players (default: the rules' default). --override can
// set any other value for experiments.
//
// --map picks the board: a map id plays every game on that map (default: The
// Greenvale as published); "drawn" draws an island and a layout for each game
// as new games do; "drawn:ISLAND" draws a layout of that island for each game.

import { runAiUntilHuman, type AiLevel } from "@manors-menaces/ai";
import { GREENVALE_MAP, mapIdForNewGame, rulesContentFor } from "@manors-menaces/content";
import {
  BALANCE,
  RESOURCE_TYPES,
  RULESET_VERSION,
  cardDefIdOf,
  createRng,
  createRulesEngine,
  crownsVoiceRules,
  getPlayerHoldings,
  getRenown,
  getRivalNeighbours,
  isCardUsableInRuleset,
  mvpRuleset,
  rankPlayers,
  seedRng,
  standardRuleset,
  type GameEvent,
  type GameState,
  type RulesEngine,
} from "@manors-menaces/rules";

const args = process.argv.slice(2);
const arg = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? fallback) : fallback;
};
const GAMES = Number(arg("games", "40"));
const PLAYERS = Number(arg("players", "3"));
const RULES = arg("rules", "standard");
const LEVEL = arg("level", "normal") as AiLevel;
// Per-seat levels: --seats easy,normal,... (a single value covers every seat,
// same as --level). --rotate shifts the assignment each game so seat order
// cannot decide a level comparison.
const SEATS = arg("seats", LEVEL).split(",").map((s) => s.trim()) as AiLevel[];
const ROTATE = args.includes("--rotate");
for (const s of SEATS) if (!["easy", "normal", "hard"].includes(s)) throw new Error(`unknown AI level in --seats: ${s}`);
const MAX_ROUNDS = Number(arg("max-rounds", "60"));
const EQUAL_TURNS = args.includes("--equal-turns");
// Extra ruleset overrides as JSON, e.g. --override '{"enableQuests":false}'.
// '{"crownsVoice":true}' turns on the Crown's Voice with the settings a new
// game gets (§129.10); '{"crownsVoice":{"purse":10,"from":"first_round"}}'
// tries others.
const OVERRIDE = JSON.parse(arg("override", "{}")) as Record<string, unknown>;
if (OVERRIDE.crownsVoice === true) OVERRIDE.crownsVoice = crownsVoiceRules();

// --exclude-cards a,b removes card definitions from the deck (balance experiments).
const EXCLUDE = new Set(arg("exclude-cards", "").split(",").filter(Boolean));
const MAP = arg("map", GREENVALE_MAP.id);
const engines = new Map<string, RulesEngine>();
function engineFor(mapId: string): RulesEngine {
  const known = engines.get(mapId);
  if (known) return known;
  const content = rulesContentFor(mapId);
  const engine = createRulesEngine({ ...content, cards: content.cards.filter((c) => !EXCLUDE.has(c.id)) });
  engines.set(mapId, engine);
  return engine;
}
function mapIdFor(seed: string): string {
  if (MAP === "drawn") return mapIdForNewGame(seed);
  if (MAP.startsWith("drawn:")) return mapIdForNewGame(seed, MAP.slice("drawn:".length));
  return MAP;
}
// Every map deals the same cards.
const ctx = engineFor(GREENVALE_MAP.id).ctx;
const TARGET_OPTIONS = args.includes("--target") ? { targetRenown: Number(arg("target", "")) } : {};
const RULESET = {
  ...(RULES === "mvp" ? mvpRuleset(PLAYERS, TARGET_OPTIONS) : standardRuleset(PLAYERS, TARGET_OPTIONS)),
  ...(EQUAL_TURNS ? { equalTurns: true } : {}),
  ...OVERRIDE,
};
// The card definitions this ruleset deals (Treasure Hunter and others need their Menace).
const DECK = RULESET.enableCards ? ctx.content.cards.filter((c) => isCardUsableInRuleset(c, RULESET)) : [];

interface GameStats {
  finished: boolean;
  /** Seed and map, to replay a game that stalled. */
  seed: string;
  mapId: string;
  rounds: number;
  winnerSeat: number | null;
  winnerRenown: number;
  renownSources: { holdings: number; quests: number; levy: number; bonus: number; charges: number };
  /** Sealed Charges (§27A) kept and revealed, by kind of goal, and Recommissions. */
  chargesKept: Record<string, number>;
  chargesRevealed: Record<string, number>;
  recommissions: number;
  writs: number;
  wardens: number;
  trades: number;
  cards: number;
  bought: number;
  dealt: number;
  firstCardRound: number | null;
  earlyCards: number;
  quests: number;
  produced: Record<string, number>;
  /** Cards played (countered ones included) and cards countered, by card definition id. */
  plays: Record<string, number>;
  countered: Record<string, number>;
  /** Round Ragnarök was foretold (shuffled into the draw pile), if it was (§19.13). */
  omenRound: number | null;
  /** Round the game ended by Ragnarök, if it did. */
  ragnarokRound: number | null;
  /** Round the game ended on a full board, if it did (§7). */
  fullBoardRound: number | null;
  /** Whether the game ended with its last round (§7). */
  lastRoundEnd: boolean;
  /** The Crown's Levy (§27.3): the round the first Levy was proclaimed for, if one was. */
  firstLevyRound: number | null;
  /** Levy Renown gained, over all players. */
  levyRenown: number;
  /** Answers, and player turns that began with a Levy in force (each a chance to answer). */
  levyAnswers: number;
  levyChances: number;
  targetRenown: number;
  /** Winner's Renown less the best other player's. */
  margin: number;
  /** Times the lead passed to another player (one with strictly more Renown) in the last 5 rounds. */
  leadChangesLast5: number;
  /** Rival neighbour pairs when the game ended (§129.10). */
  rivalPairs: number;
  // The Crown's Voice (§129.10).
  /** Favour each seat held at the end, in turn order. */
  favour: number[];
  favourFromRivals: number;
  favourFromPurse: number;
  // Second-wave card outcomes (§19.12–19.21).
  holdingsDestroyed: number;
  holdingsReduced: number;
  routesBurned: number;
  handSwaps: number;
  insuranceClaims: number;
  bannersSickened: number;
  sickHarvests: number;
  // Third-wave card outcomes (§19.22–19.27).
  renownLost: number;
  renownStolen: number;
  besieged: number;
  raided: number;
  ruined: number;
  grainBurned: number;
  /** The Dowager (§19.28): her Manors standing when the game ended. */
  dowerHouses: number;
  /** Longest run of consecutive rounds a Region was held by the same player, as a share of the game. */
  maxHoldShare: number;
  harvestMid: number[];
  harvestLate: number[];
}

/** Per-level decision latency (chooseAction ms), collected across all games. */
const latencies: Record<string, number[]> = {};

function playOne(i: number): GameStats {
  const seed = `sim-${RULES}-${PLAYERS}-${i}`;
  const seatLevels = Array.from({ length: PLAYERS }, (_, k) => SEATS[(k + (ROTATE ? i : 0)) % SEATS.length] as AiLevel);
  const mapId = mapIdFor(seed);
  const engine = engineFor(mapId);
  const ctx = engine.ctx;
  let s: GameState = engine.createGame({
    matchId: `sim-${i}`,
    seed,
    rulesetVersion: RULESET_VERSION,
    ruleset: RULESET,
    players: Array.from({ length: PLAYERS }, (_, k) => ({ id: `P${k + 1}`, displayName: `P${k + 1}` })),
  });
  const rng = createRng(seedRng(`sim-ai-${i}`));
  const stats: GameStats = {
    finished: false,
    seed,
    mapId,
    rounds: 0,
    winnerSeat: null,
    winnerRenown: 0,
    renownSources: { holdings: 0, quests: 0, levy: 0, bonus: 0, charges: 0 },
    chargesKept: {},
    chargesRevealed: {},
    recommissions: 0,
    writs: 0,
    wardens: 0,
    trades: 0,
    cards: 0,
    bought: 0,
    dealt: 0,
    firstCardRound: null,
    earlyCards: 0,
    quests: 0,
    produced: Object.fromEntries(RESOURCE_TYPES.map((r) => [r, 0])),
    plays: {},
    countered: {},
    omenRound: null,
    ragnarokRound: null,
    fullBoardRound: null,
    lastRoundEnd: false,
    firstLevyRound: null,
    levyRenown: 0,
    levyAnswers: 0,
    levyChances: 0,
    targetRenown: s.ruleset.targetRenown,
    margin: 0,
    leadChangesLast5: 0,
    rivalPairs: 0,
    favour: [],
    favourFromRivals: 0,
    favourFromPurse: 0,
    holdingsDestroyed: 0,
    holdingsReduced: 0,
    routesBurned: 0,
    handSwaps: 0,
    insuranceClaims: 0,
    bannersSickened: 0,
    sickHarvests: 0,
    renownLost: 0,
    renownStolen: 0,
    besieged: 0,
    raided: 0,
    ruined: 0,
    grainBurned: 0,
    dowerHouses: 0,
    maxHoldShare: 0,
    harvestMid: [],
    harvestLate: [],
  };
  const holder = new Map<string, { owner: string; since: number }>();
  const longest = new Map<string, number>();
  let lastRound = -1;
  // The lead passes only to a player with strictly more Renown than the leader.
  let leader: string | null = null;
  /** Rounds at whose end the lead had passed. */
  const leadChanges: number[] = [];
  const followLead = (endedRound: number): void => {
    const best = rankPlayers(ctx, s, s.turnOrder)[0];
    if (!best) return;
    if (leader !== null && best !== leader && getRenown(ctx, s, best) > getRenown(ctx, s, leader)) leadChanges.push(endedRound);
    if (leader === null || getRenown(ctx, s, best) > getRenown(ctx, s, leader)) leader = best;
  };
  for (let step = 0; step < 20000 && s.status !== "finished" && s.round <= MAX_ROUNDS; step++) {
    const before = s;
    const actor = before.pending?.kind === "reaction" ? before.pending.eligiblePlayerIds[0] : before.pending ? before.pending.playerId : before.activePlayerId;
    const actorLevel = actor ? (seatLevels[before.turnOrder.indexOf(actor)] ?? LEVEL) : LEVEL;
    const r = runAiUntilHuman(engine, s, () => true, (id) => ({ level: seatLevels[before.turnOrder.indexOf(id)] ?? LEVEL, rng }), 1, () => performance.now());
    if (r.commands.length === 0) break;
    s = r.state;
    // Each command is applied once, inside runAiUntilHuman; its events come back with it.
    const events: GameEvent[] = r.events[0] ?? [];
    const ms = r.decisionMs[0];
    if (ms !== undefined) (latencies[actorLevel] ??= []).push(ms);
    for (const e of events) {
      if (e.type === "royal_writ_issued") stats.writs++;
      if (e.type === "warden_hired") stats.wardens++;
      if (e.type === "market_traded") stats.trades++;
      if (e.type === "card_played") {
        stats.cards++;
        stats.firstCardRound ??= before.round;
        if (before.round <= 3) stats.earlyCards++;
        bump(stats.plays, cardDefIdOf(e.cardId));
      }
      if (e.type === "card_cancelled") bump(stats.countered, cardDefIdOf(e.cardId));
      if (e.type === "card_bought") stats.bought++;
      if (e.type === "cards_dealt") stats.dealt += e.count;
      if (e.type === "quest_claimed") stats.quests++;
      if (e.type === "resource_gained" && e.reason === "harvest") stats.produced[e.resource] = (stats.produced[e.resource] ?? 0) + e.amount;
      if (e.type === "harvest_completed") (s.round <= 6 ? stats.harvestMid : stats.harvestLate).push(e.total);
      // `before.round`: the omen at the last seat's End Turn belongs to the round that ended.
      if (e.type === "card_foretold") stats.omenRound ??= before.round;
      if (e.type === "game_won" && e.cause === "ragnarok") stats.ragnarokRound = before.round;
      if (e.type === "game_won" && e.cause === "full_board") stats.fullBoardRound = before.round;
      if (e.type === "game_won" && e.cause === "last_round") stats.lastRoundEnd = true;
      if (e.type === "favour_won") stats[e.source === "rival" ? "favourFromRivals" : "favourFromPurse"]++;
      if (e.type === "holding_destroyed") stats.holdingsDestroyed++;
      if (e.type === "holding_reduced") stats.holdingsReduced++;
      if (e.type === "route_burned") stats.routesBurned++;
      if (e.type === "hands_swapped") stats.handSwaps++;
      if (e.type === "insurance_claimed") stats.insuranceClaims++;
      if (e.type === "effect_started" && e.effect === "plague") stats.bannersSickened += e.bannerIds.length;
      if (e.type === "banner_harvested" && e.notes.includes("sick")) stats.sickHarvests++;
      if (e.type === "renown_lost") stats.renownLost += e.amount;
      if (e.type === "renown_stolen") stats.renownStolen += e.amount;
      if (e.type === "holding_reduced" && e.cause === "siege_engines") stats.besieged++;
      if (e.type === "holding_destroyed" && e.cause === "raiders") stats.raided++;
      if (e.type === "site_ruined") stats.ruined++;
      if (e.type === "resources_lost") stats.grainBurned += e.amount;
      if (e.type === "levy_proclaimed" && e.current === null) stats.firstLevyRound = e.round;
      if (e.type === "turn_started" && s.crownLevy?.current) stats.levyChances++;
      if (e.type === "levy_answered") {
        stats.levyAnswers++;
        stats.levyRenown += e.renown;
      }
      if (e.type === "charge_kept" && e.chargeId) bump(stats.chargesKept, ctx.charge(e.chargeId).goal.kind);
      if (e.type === "charge_revealed") bump(stats.chargesRevealed, ctx.charge(e.chargeId).goal.kind);
      if (e.type === "charge_recommissioned") stats.recommissions++;
    }
    if (s.round !== lastRound && s.status === "playing") {
      lastRound = s.round;
      followLead(s.round - 1);
      for (const region of ctx.board.topology.regions) {
        const owner = Object.values(s.banners).find((b) => b.regionId === region.id)?.ownerId ?? "";
        // Only contestable Regions count: another player has a Holding next to it.
        const contestable = Object.values(s.holdings).some((h) => h.ownerId !== owner && region.adjacentSiteIds.includes(h.siteId));
        if (!contestable) {
          holder.delete(region.id);
          continue;
        }
        const cur = holder.get(region.id);
        if (!cur || cur.owner !== owner) holder.set(region.id, { owner, since: s.round });
        else if (owner) longest.set(region.id, Math.max(longest.get(region.id) ?? 0, s.round - cur.since + 1));
      }
    }
  }
  stats.rounds = s.round;
  stats.finished = s.status === "finished";
  followLead(s.round);
  stats.leadChangesLast5 = leadChanges.filter((round) => round > s.round - 5).length;
  stats.rivalPairs = getRivalNeighbours(ctx, s).length;
  stats.favour = s.turnOrder.map((id) => s.players[id]?.favour ?? 0);
  if (s.winnerId) {
    stats.winnerSeat = s.turnOrder.indexOf(s.winnerId);
    stats.winnerRenown = getRenown(ctx, s, s.winnerId);
    stats.margin = stats.winnerRenown - Math.max(...s.turnOrder.filter((id) => id !== s.winnerId).map((id) => getRenown(ctx, s, id)));
    stats.renownSources.holdings = getPlayerHoldings(s, s.winnerId).reduce((n, h) => n + (h.type === "manor" ? 1 : 2), 0);
    stats.renownSources.quests = (s.players[s.winnerId]?.claimedQuestIds ?? []).reduce((n, q) => n + ctx.quest(q).renown, 0);
    stats.renownSources.levy = s.players[s.winnerId]?.levyRenown ?? 0;
    stats.renownSources.bonus = (s.players[s.winnerId]?.bonusRenown ?? 0) - (s.players[s.winnerId]?.lostRenown ?? 0);
    stats.renownSources.charges = (s.players[s.winnerId]?.revealedChargeIds?.length ?? 0) * BALANCE.sealedCharges.renown;
  }
  stats.maxHoldShare = Math.max(0, ...[...longest.values()]) / Math.max(1, s.round);
  stats.dowerHouses = Object.values(s.holdings).filter((h) => h.dowerHouse).length;
  return stats;
}

function bump(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1;
}

const results: GameStats[] = [];
const t0 = Date.now();
for (let i = 0; i < GAMES; i++) results.push(playOne(i));
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const minOf = (xs: number[]) => (xs.length ? Math.min(...xs) : 0);
const maxOf = (xs: number[]) => (xs.length ? Math.max(...xs) : 0);
const pct = (n: number, of = results.length) => `${Math.round((100 * n) / Math.max(1, of))}%`;
/** Wilson 95% interval for `wins` of `n`, as [lo, hi] in percent (0 of 5 -> [0, 43]). */
function wilsonInterval(wins: number, n: number): [number, number] {
  if (n === 0) return [0, 0];
  const z = 1.96;
  const p = wins / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, Math.round(100 * (centre - half))), Math.min(100, Math.round(100 * (centre + half)))];
}
const finished = results.filter((r) => r.finished);
const seatWins = Array.from({ length: PLAYERS }, (_, k) => finished.filter((r) => r.winnerSeat === k).length);
const produced = Object.fromEntries(RESOURCE_TYPES.map((r) => [r, Math.round(avg(results.map((x) => x.produced[r] ?? 0)))]));

console.log(`\n${GAMES} games · ${PLAYERS} players · ${RULES} · ${RULESET.targetRenown} Renown to win · AI seats ${SEATS.join(",")}${ROTATE ? " (rotated)" : ""} · map ${MAP} · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(`finished:            ${finished.length}/${GAMES} (stalled at round ${MAX_ROUNDS}: ${GAMES - finished.length})`);
for (const r of results.filter((x) => !x.finished)) console.log(`  stalled:           seed ${r.seed} on ${r.mapId}`);
const fullBoards = results.filter((r) => r.fullBoardRound !== null);
if (fullBoards.length) {
  const short = fullBoards.filter((r) => r.winnerRenown < r.targetRenown).length;
  console.log(`full board:          ended ${fullBoards.length}/${GAMES} (avg round ${avg(fullBoards.map((r) => Number(r.fullBoardRound))).toFixed(1)}, winner below target in ${short})`);
}
const lastRounds = results.filter((r) => r.lastRoundEnd);
if (lastRounds.length) {
  const short = lastRounds.filter((r) => r.winnerRenown < r.targetRenown).length;
  console.log(`last round:          ended ${lastRounds.length}/${GAMES} (round ${RULESET.lastRound}, winner below target in ${short})`);
}
console.log(`rounds (turns/player): avg ${avg(finished.map((r) => r.rounds)).toFixed(1)}  min ${minOf(finished.map((r) => r.rounds))}  max ${maxOf(finished.map((r) => r.rounds))}   target 12–16`);
console.log(
  `winner renown:       avg ${avg(finished.map((r) => r.winnerRenown)).toFixed(1)} (holdings ${avg(finished.map((r) => r.renownSources.holdings)).toFixed(1)}, quests ${avg(finished.map((r) => r.renownSources.quests)).toFixed(1)}, levy ${avg(finished.map((r) => r.renownSources.levy)).toFixed(1)}, charges ${avg(finished.map((r) => r.renownSources.charges)).toFixed(1)}, bonus less lost ${avg(finished.map((r) => r.renownSources.bonus)).toFixed(1)}, favour ${avg(finished.map((r) => (r.winnerSeat === null ? 0 : (r.favour[r.winnerSeat] ?? 0)))).toFixed(1)})`,
);
console.log(`winner margin:       avg ${avg(finished.map((r) => r.margin)).toFixed(1)} Renown over the runner-up (by 1 or less in ${pct(finished.filter((r) => r.margin <= 1).length)} of games)`);
console.log(`lead changes:        in the last 5 rounds avg ${avg(results.map((r) => r.leadChangesLast5)).toFixed(2)} per game, in ${pct(results.filter((r) => r.leadChangesLast5 > 0).length)} of games`);
const pairs = (rs: GameStats[]) => (rs.length ? `avg ${avg(rs.map((r) => r.rivalPairs)).toFixed(1)} (${Math.min(...rs.map((r) => r.rivalPairs))}–${Math.max(...rs.map((r) => r.rivalPairs))})` : "none");
console.log(`rival pairs at end:  all games ${pairs(results)}, full-board endings ${pairs(fullBoards)}`);
if (RULESET.crownsVoice) {
  const seatFavour = Array.from({ length: PLAYERS }, (_, k) => avg(results.map((r) => r.favour[k] ?? 0)).toFixed(1));
  console.log(
    `crown's voice:       ${JSON.stringify(RULESET.crownsVoice)}  Favour at the end by seat ${seatFavour.join(" / ")}  ` +
      `moved per game: from the purse ${avg(results.map((r) => r.favourFromPurse)).toFixed(1)}, from rivals ${avg(results.map((r) => r.favourFromRivals)).toFixed(1)}`,
  );
}
if (RULESET.crownLevy) {
  const levied = results.filter((r) => r.firstLevyRound !== null);
  const answers = results.reduce((n, r) => n + r.levyAnswers, 0);
  const chances = results.reduce((n, r) => n + r.levyChances, 0);
  console.log(
    `crown's levy:        proclaimed in ${levied.length}/${GAMES} games (first Levy in round ${avg(levied.map((r) => Number(r.firstLevyRound))).toFixed(1)} on average); Levy Renown per player ${(avg(results.map((r) => r.levyRenown)) / PLAYERS).toFixed(2)}; answered ${answers} of ${chances} chances (${Math.round((100 * answers) / Math.max(1, chances))}%)`,
  );
}
if (RULESET.sealedCharges) printChargeTelemetry();

/** Sealed Charges (§27A): how many each player keeps and meets, by kind of goal. */
function printChargeTelemetry(): void {
  const sum = (pick: (r: GameStats) => Record<string, number>, kind?: string) =>
    results.reduce((n, r) => n + Object.entries(pick(r)).reduce((m, [k, v]) => m + (kind === undefined || k === kind ? v : 0), 0), 0);
  const perPlayer = (n: number) => (n / Math.max(1, results.length * PLAYERS)).toFixed(2);
  const kept = sum((r) => r.chargesKept);
  const revealed = sum((r) => r.chargesRevealed);
  const kinds = ["landmark", "banners", "deed", "menace"].map((k) => `${k} ${sum((r) => r.chargesRevealed, k)}/${sum((r) => r.chargesKept, k)}`).join("  ");
  console.log(`sealed charges:      kept ${perPlayer(kept)} per player, revealed ${perPlayer(revealed)} (${Math.round((100 * revealed) / Math.max(1, kept))}% of kept); recommissions ${avg(results.map((r) => r.recommissions)).toFixed(2)} per game`);
  console.log(`charges met / kept:  ${kinds}`);
}
console.log(`seat win rates:      ${seatWins.map((w, k) => { const [lo, hi] = wilsonInterval(w, finished.length); return `seat${k + 1} ${pct(w, finished.length)} (95% CI ${lo}–${hi}%)`; }).join("  ")}   target: none > ${PLAYERS === 4 ? "30" : "45"}%`);
// Per-level decision latency of chooseAction (ms), over every decision of every game.
for (const level of [...new Set(Object.values(latencies).length ? Object.keys(latencies) : SEATS)].sort()) {
  const xs = [...(latencies[level] ?? [])].sort((a, b) => a - b);
  if (!xs.length) continue;
  const q = (p: number) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))] as number;
  console.log(`decision latency ${level.padEnd(6)} n=${xs.length}  p50 ${q(50).toFixed(1)}ms  p95 ${q(95).toFixed(1)}ms  max ${xs[xs.length - 1]?.toFixed(1)}ms`);
}
console.log(`harvest per turn:    early ${avg(results.flatMap((r) => r.harvestMid)).toFixed(2)}  later ${avg(results.flatMap((r) => r.harvestLate)).toFixed(2)}   target mid 3–5, late 4–7`);
console.log(`per game:            writs ${avg(results.map((r) => r.writs)).toFixed(1)}  wardens ${avg(results.map((r) => r.wardens)).toFixed(1)}  trades ${avg(results.map((r) => r.trades)).toFixed(1)}  cards bought ${avg(results.map((r) => r.bought)).toFixed(1)} played ${avg(results.map((r) => r.cards)).toFixed(1)}  quests ${avg(results.map((r) => r.quests)).toFixed(1)}`);
console.log(`produced per game:   ${JSON.stringify(produced)}`);
console.log(`hereditary regions:  games where a contestable Region was held by one player > 60% of the match: ${pct(results.filter((r) => r.maxHoldShare > 0.6).length)}   target ≤ 25%`);
if (DECK.length > 0) printCardTelemetry();

const firstCards = results.flatMap((r) => r.firstCardRound === null ? [] : [r.firstCardRound]);
console.log(`card access:         first play avg round ${avg(firstCards).toFixed(1)} (${firstCards.length}/${GAMES} games); plays by round 3 ${avg(results.map((r) => r.earlyCards)).toFixed(1)}; free cards ${avg(results.map((r) => r.dealt)).toFixed(1)}`);

/** Per-card plays and the second-wave outcomes; printed only when the ruleset deals cards. */
function printCardTelemetry(): void {
  const total = (pick: (r: GameStats) => Record<string, number>, id: string) => results.reduce((n, r) => n + (pick(r)[id] ?? 0), 0);
  const entries = DECK.map((c) => {
    const countered = total((r) => r.countered, c.id);
    return `${c.id} ${total((r) => r.plays, c.id)}${countered ? ` (${countered} countered)` : ""}`;
  });
  // Wrapped to keep the table readable in a terminal.
  const lines: string[] = [];
  for (const entry of entries) {
    const last = lines.length - 1;
    if (last >= 0 && (lines[last] as string).length + entry.length < 100) lines[last] += `  ${entry}`;
    else lines.push(entry);
  }
  lines.forEach((line, k) => console.log((k === 0 ? "card plays, total:" : "").padEnd(21) + line));
  const per = (pick: (r: GameStats) => number) => avg(results.map(pick)).toFixed(2);
  console.log(
    `new cards per game:  holdings destroyed ${per((r) => r.holdingsDestroyed)} reduced ${per((r) => r.holdingsReduced)}  routes burned ${per((r) => r.routesBurned)}  hand swaps ${per((r) => r.handSwaps)}  insurance claims ${per((r) => r.insuranceClaims)}  banners sickened ${per((r) => r.bannersSickened)} (harvests lost ${per((r) => r.sickHarvests)})`,
  );
  console.log(
    `third wave per game: renown lost ${per((r) => r.renownLost)} stolen ${per((r) => r.renownStolen)}  strongholds besieged ${per((r) => r.besieged)}  manors raided ${per((r) => r.raided)}  sites ruined ${per((r) => r.ruined)}  grain burned ${per((r) => r.grainBurned)}`,
  );
  if (DECK.some((c) => c.effectId === "the_dowager")) {
    console.log(`the dowager:         played ${per((r) => r.plays.the_dowager ?? 0)} per game, Dower Houses standing at the end ${per((r) => r.dowerHouses)}`);
  }
  if (!DECK.some((c) => c.setAside)) return;
  const omens = results.filter((r) => r.omenRound !== null);
  const endings = results.filter((r) => r.ragnarokRound !== null);
  const short = endings.filter((r) => r.winnerRenown < r.targetRenown).length;
  const avgRound = (rounds: (number | null)[]) => `avg round ${avg(rounds.map(Number)).toFixed(1)}`;
  console.log(
    `ragnarok:            foretold in ${omens.length}/${GAMES} games${omens.length ? ` (${avgRound(omens.map((r) => r.omenRound))})` : ""}` +
      `  ended ${endings.length}${endings.length ? ` (${avgRound(endings.map((r) => r.ragnarokRound))}, winner below target in ${short})` : ""}`,
  );
}
