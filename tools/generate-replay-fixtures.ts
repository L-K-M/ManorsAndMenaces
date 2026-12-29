// Committed replay fixtures for tests/integration/replay-fixtures.test.ts.
//
// Renewal: after an intentional rules change, run
//   pnpm exec tsx tools/generate-replay-fixtures.ts
// from the repository root, review the fixture diff, and commit the named
// files. That one command accepts the new course of every seeded game. Use
// --check to regenerate in memory and fail if a committed fixture is stale.
// Do not renew fixtures to hide an unintended rules change; reduce that change
// to a test first. The AI is only used to choose commands, never at replay.
// Six AI matches cover the player/rule/island matrix; one synthetic match
// supplements the cards that the bounded AI seeds do not reach.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { runAiUntilHuman } from "@manors-menaces/ai";
import { CARDS, rulesContentFor } from "@manors-menaces/content";
import {
  ALL_MENACES,
  cardDefIdOf,
  createRng,
  createRulesEngine,
  enumerateCardTargets,
  getLegalActions,
  getRenown,
  checkBuildManor,
  checkBuildRoute,
  checkUpgrade,
  hashState,
  mvpRuleset,
  seedRng,
  standardRuleset,
  RULESET_VERSION,
  type CommandIntent,
  type DebugCommand,
  type GameCommand,
  type GameEvent,
  type GameState,
  type RulesetConfig,
} from "@manors-menaces/rules";
import { changedFieldRoots, type ReplayFixture, type ReplayStep } from "../tests/integration/replayFixtureUtils.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const outputDir = join(root, "tests/fixtures/replays");
const coverageFile = join(root, "tests/fixtures/replay-coverage.json");
const check = process.argv.includes("--check");

const configs = [
  { name: "standard-2p-greenvale", players: 2, rules: "standard", mapId: "greenvale-coastal-v2", seed: "fixture-2a" },
  { name: "standard-3p-ashmere", players: 3, rules: "standard", mapId: "ashmere", seed: "fixture-3a" },
  { name: "standard-4p-brightwater", players: 4, rules: "standard", mapId: "brightwater", seed: "fixture-4a", allMenaces: true },
  { name: "standard-4p-card-coverage", players: 4, rules: "standard", mapId: "greenvale-coastal-v2", seed: "fixture-coverage", coverage: true },
  { name: "mvp-2p-greenvale", players: 2, rules: "mvp", mapId: "greenvale-coastal-v2", seed: "fixture-mvp-2" },
  { name: "mvp-3p-ashmere", players: 3, rules: "mvp", mapId: "ashmere", seed: "fixture-mvp-3" },
  { name: "mvp-4p-brightwater", players: 4, rules: "mvp", mapId: "brightwater", seed: "fixture-mvp-4" },
] as const;

type Config = (typeof configs)[number];

function rulesetFor(config: Config): RulesetConfig {
  if ("coverage" in config && config.coverage) {
    return {
      ...standardRuleset(4, { targetRenown: 30 }),
      activeMenaces: [...ALL_MENACES],
      lastRound: 3,
      endOnFullBoard: false,
      initialCards: 0,
      cardDrawEveryRounds: 0,
      maxNonReactionCardsPerTurn: 99,
      handLimit: 99,
      enableReactionCards: false,
    };
  }
  if (config.rules === "mvp") return { ...mvpRuleset(config.players), lastRound: 3 };
  return {
    ...standardRuleset(config.players, { targetRenown: config.players >= 4 ? 13 : 15 }),
    lastRound: 8,
    ...("allMenaces" in config && config.allMenaces ? { activeMenaces: [...ALL_MENACES] } : {}),
  };
}

function topCardDeal(state: GameState): DebugCommand | null {
  const top = state.cardDeck[0];
  if (!top || state.status !== "playing" || state.phase !== "main" || state.pending) return null;
  const playerId = state.activePlayerId;
  return {
    type: "debug_draw_card",
    commandId: `deal-${state.turnNumber}`,
    matchId: state.matchId,
    playerId,
    targetPlayerId: playerId,
    cardDefId: top.split("#")[0] as string,
  };
}

function play(config: Config): { fixture: ReplayFixture; bytes: number } {
  console.log(`Starting ${config.name}`);
  const engine = createRulesEngine(rulesContentFor(config.mapId));
  const ruleset = rulesetFor(config);
  let state = engine.createGame({
    matchId: `fixture-${config.name}`,
    seed: config.seed,
    rulesetVersion: RULESET_VERSION,
    ruleset,
    players: Array.from({ length: config.players }, (_, i) => ({ id: `P${i + 1}`, displayName: `Player ${i + 1}` })),
  });
  const initialHash = hashState(state);
  const rng = createRng(seedRng(`ai-${config.seed}`));
  const steps: ReplayStep[] = [];
  const roundHashes: ReplayFixture["roundHashes"] = [{ round: state.round, step: 0, hash: initialHash }];
  const cards = new Set<string>();
  const menaces = new Set<string>(Object.values(state.menaces).map((m) => m.type));
  let dealtTurn = -1;
  let previousRound = state.round;
  let endCause: string | undefined;
  const record = (kind: "command" | "debug", command: GameCommand | DebugCommand, before: GameState, next: GameState, events: GameEvent[]): void => {
    const step: ReplayStep = kind === "command"
      ? { kind, command: command as GameCommand, hash: hashState(next), round: next.round, changed: changedFieldRoots(before, next) }
      : { kind, command: command as DebugCommand, hash: hashState(next), round: next.round, changed: changedFieldRoots(before, next) };
    steps.push(step);
    for (const event of events) {
      if (event.type === "card_played") cards.add(cardDefIdOf(event.cardId));
      if (event.type === "menace_moved") menaces.add(event.menaceId.replace(/^menace_/, ""));
      if (event.type === "game_won" && event.cause) endCause = event.cause;
    }
    if (next.round !== previousRound) {
      roundHashes.push({ round: next.round, step: steps.length, hash: step.hash });
      previousRound = next.round;
    }
    state = next;
  };

  // The extra coverage match is synthetic: debug commands provide resources,
  // Renown and cards. Its board changes and card plays are ordinary commands.
  const coverageMode = "coverage" in config && config.coverage === true;
  let sequence = 0;
  const applyRecorded = (command: GameCommand | DebugCommand): void => {
    const before = state;
    const debug = command.type.startsWith("debug_");
    const result = debug ? engine.applyDebugCommand(before, command as DebugCommand) : engine.applyCommand(before, command as GameCommand);
    if (!result.newState) throw new Error(`${config.name}: ${command.type} rejected: ${result.error?.code} ${result.error?.detail ?? ""}`);
    record(debug ? "debug" : "command", command, before, result.newState, result.events);
  };
  const normal = (intent: CommandIntent, playerId = state.activePlayerId): void => {
    const command = { ...intent, commandId: `coverage-${++sequence}`, matchId: state.matchId, playerId } as GameCommand;
    applyRecorded(command);
  };
  const debugCommand = (command: DebugCommand): void => applyRecorded(command);
  const grant = (playerId: string): void => {
    debugCommand({
      type: "debug_grant",
      commandId: `coverage-${++sequence}`,
      matchId: state.matchId,
      playerId: state.activePlayerId,
      targetPlayerId: playerId,
      resources: { grain: 100, timber: 100, stone: 100, iron: 100, essence: 100 },
    });
  };
  const setBonus = (playerId: string, value: number): void => {
    debugCommand({ type: "debug_set_bonus_renown", commandId: `coverage-${++sequence}`, matchId: state.matchId, playerId: state.activePlayerId, targetPlayerId: playerId, value });
  };
  const draw = (cardDefId: string, targetPlayerId: string): void => {
    debugCommand({ type: "debug_draw_card", commandId: `coverage-${++sequence}`, matchId: state.matchId, playerId: state.activePlayerId, targetPlayerId, cardDefId });
  };
  const play = (cardDefId: string, preferredSite?: string): void => {
    const playerId = state.activePlayerId;
    const cardId = state.players[playerId]?.hand.find((id) => id.startsWith(`${cardDefId}#`));
    if (!cardId) throw new Error(`${config.name}: ${cardDefId} is not in ${playerId}'s hand`);
    const targets = enumerateCardTargets(engine.ctx, state, playerId, cardId);
    const target = preferredSite
      ? targets.find((candidate) => candidate.effect === cardDefId && "siteId" in candidate && candidate.siteId === preferredSite)
      : targets[0];
    if (!target) throw new Error(`${config.name}: no legal target for ${cardDefId}${preferredSite ? ` at ${preferredSite}` : ""}; have ${JSON.stringify(targets)}`);
    normal({ type: "play_card", cardId, target }, playerId);
  };
  const drawAndPlay = (cardDefId: string, preferredSite?: string): void => {
    draw(cardDefId, state.activePlayerId);
    play(cardDefId, preferredSite);
  };
  const expandRoutes = (playerId: string, excludedSites: readonly string[] = []): void => {
    for (let guard = 0; guard < 200; guard++) {
      if (state.status !== "playing" || state.phase !== "main" || state.activePlayerId !== playerId) return;
      const routeId = getLegalActions(engine.ctx, state, playerId).routes.find((id) => {
        const route = engine.ctx.board.route(id);
        return !excludedSites.includes(route.siteA) && !excludedSites.includes(route.siteB);
      });
      if (!routeId) return;
      const check = checkBuildRoute(engine.ctx, state, playerId, routeId);
      if (!check.legal) throw new Error(`${config.name}: legal Route became illegal: ${routeId}`);
      normal({ type: "build_route", routeId, ...(check.needsToll ? { tollPayment: "grain" as const } : {}) }, playerId);
    }
    throw new Error(`${config.name}: Route expansion did not converge`);
  };
  const setupOwner = (owner: string): string[] => {
    const upgradeSites = getLegalActions(engine.ctx, state, owner).upgradeSites;
    if (upgradeSites.length === 0) throw new Error(`${config.name}: owner has no Manor to upgrade`);
    for (const siteId of upgradeSites) {
      const upgrade = checkUpgrade(state, owner, siteId);
      if (!upgrade.legal) throw new Error(`${config.name}: owner upgrade is illegal`);
      normal({ type: "upgrade_holding", siteId, ...(upgrade.needsSurcharge ? { extraPayment: "grain" as const } : {}) }, owner);
    }
    let manorSite = getLegalActions(engine.ctx, state, owner).manorSites[0];
    if (!manorSite) {
      const occupiedSites = Object.values(state.holdings).map((holding) => holding.siteId);
      expandRoutes(owner, occupiedSites);
      manorSite = getLegalActions(engine.ctx, state, owner).manorSites[0];
    }
    if (!manorSite) throw new Error(`${config.name}: owner cannot build a third Manor`);
    const manor = checkBuildManor(engine.ctx, state, owner, manorSite);
    if (!manor.legal) throw new Error(`${config.name}: owner Manor is illegal`);
    normal({
      type: "build_manor",
      siteId: manorSite,
      ...(manor.needsToll ? { tollPayment: "grain" as const } : {}),
      ...(manor.needsSurcharge ? { extraPayment: "grain" as const } : {}),
    }, owner);
    return upgradeSites;
  };
  const finishTurn = (): void => {
    const actor = state.activePlayerId;
    for (let guard = 0; guard < 8 && state.status === "playing" && state.activePlayerId === actor; guard++) {
      if (state.pending) throw new Error(`${config.name}: unexpected pending decision ${state.pending.kind}`);
      if (state.phase === "main") normal({ type: "end_main_phase" }, actor);
      else if (state.phase === "banner_assignment") normal({ type: "assign_banners", assignments: {} }, actor);
      else if (state.phase === "end") {
        const hand = state.players[actor]?.hand ?? [];
        const excess = hand.length - state.ruleset.handLimit;
        if (excess > 0) normal({ type: "discard_cards", cardIds: hand.slice(0, excess) }, actor);
        normal({ type: "end_turn" }, actor);
      } else return;
    }
  };
  const aiStep = (): void => {
    const ai = runAiUntilHuman(engine, state, () => true, () => ({ level: "normal", rng }), 1);
    const command = ai.commands[0];
    if (!command) throw new Error(`${config.name}: AI could not advance`);
    const before = state;
    const result = engine.applyCommand(before, command);
    if (!result.newState) throw new Error(`${config.name}: AI command rejected: ${result.error?.code}`);
    if (hashState(result.newState) !== hashState(ai.state)) throw new Error(`${config.name}: AI driver and replay disagree`);
    record("command", command, before, result.newState, result.events);
  };

  if (!coverageMode) {
    for (let step = 0; step < 5000 && state.status !== "finished" && state.round <= 8; step++) {
      if (config.rules === "standard" && state.turnNumber !== dealtTurn) {
        const deal = topCardDeal(state);
        if (deal) {
          const before = state;
          const result = engine.applyDebugCommand(before, deal);
          if (!result.newState) throw new Error(`${config.name}: debug deal rejected: ${result.error?.code}`);
          record("debug", deal, before, result.newState, result.events);
          dealtTurn = state.turnNumber;
        }
      }
      aiStep();
    }
  } else {
    while (!(state.status === "playing" && state.phase === "main" && !state.pending)) {
      if (state.status === "finished") throw new Error(`${config.name}: ended during setup`);
      aiStep();
    }
    const caster = state.activePlayerId;
    const casterIndex = state.turnOrder.indexOf(caster);
    const owner = state.turnOrder[(casterIndex + 1) % state.turnOrder.length] as string;
    for (const playerId of state.turnOrder) grant(playerId);
    let upgradeSites: string[] = [];
    let ownerDone = false;
    for (let turn = 0; turn < 12 && state.status === "playing" && state.round <= 2; turn++) {
      if (state.phase !== "main" || state.pending) throw new Error(`${config.name}: coverage expected a Main phase`);
      if (state.activePlayerId === owner && !ownerDone) {
        upgradeSites = setupOwner(owner);
        ownerDone = true;
      }
      finishTurn();
      if (state.round === 2 && state.activePlayerId === caster && state.phase === "main") break;
    }
    if (upgradeSites.length === 0 || !ownerDone || state.round !== 2 || state.activePlayerId !== caster) throw new Error(`${config.name}: could not reach the coverage turn`);
    expandRoutes(caster);
    const siegeTarget = enumerateCardTargets(engine.ctx, state, caster, "siege_engines#1")[0];
    const siegeSite = siegeTarget && "siteId" in siegeTarget ? siegeTarget.siteId : undefined;
    if (!siegeSite || !upgradeSites.includes(siegeSite)) throw new Error(`${config.name}: no upgraded rival Holding is touched by the caster's Routes`);
    draw("knight_errant", owner);
    drawAndPlay("changeling");
    drawAndPlay("teleportation_mishap");
    setBonus(owner, 20);
    setBonus(caster, 0);
    drawAndPlay("disgrace");
    drawAndPlay("stolen_glory");
    drawAndPlay("siege_engines", siegeSite);
    drawAndPlay("raiders", siegeSite);
    setBonus(caster, 100);
    drawAndPlay("ragnarok");
  }
  if (state.status !== "finished") throw new Error(`${config.name}: did not finish (round ${state.round}, status ${state.status})`);
  const renown = Object.fromEntries(state.turnOrder.map((id) => [id, getRenown(engine.ctx, state, id)]));
  const winnerId = state.winnerId ?? null;
  if (previousRound !== state.round || roundHashes.at(-1)?.step !== steps.length) roundHashes.push({ round: state.round, step: steps.length, hash: hashState(state) });
  const fixture: ReplayFixture = {
    version: 1,
    name: config.name,
    mapId: config.mapId,
    config: {
      matchId: state.matchId,
      seed: config.seed,
      rulesetVersion: RULESET_VERSION,
      ruleset,
      players: Array.from({ length: config.players }, (_, i) => ({ id: `P${i + 1}`, displayName: `Player ${i + 1}` })),
    },
    initialHash,
    steps,
    roundHashes,
    final: {
      hash: hashState(state),
      status: state.status,
      winnerId,
      winnerRenown: winnerId ? (renown[winnerId] ?? 0) : 0,
      round: state.round,
      renown,
      ...(endCause ? { endCause } : {}),
    },
    coverage: { cards: [...cards].sort(), menaces: [...menaces].sort() },
  };
  return { fixture, bytes: JSON.stringify(fixture).length + 1 };
}

const generated = configs.map(play);
let totalBytes = 0;
for (const { fixture, bytes } of generated) {
  totalBytes += bytes;
  const path = join(outputDir, `${fixture.name}.json`);
  const text = `${JSON.stringify(fixture)}\n`;
  if (check) {
    let current = "";
    try { current = readFileSync(path, "utf8"); } catch { /* reported below */ }
    if (current !== text) throw new Error(`Stale fixture ${fixture.name}; run the generator without --check`);
  } else {
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(path, text);
  }
  console.log(`${fixture.name}: ${fixture.steps.length} steps, ${fixture.final.round} rounds, ${bytes} bytes, cards ${fixture.coverage.cards.length}`);
}

const allCards = CARDS.map((card) => card.id).sort();
const coveredCards = new Set(generated.flatMap(({ fixture }) => fixture.coverage.cards));
const allMenaces = [...ALL_MENACES].sort();
const coveredMenaces = new Set(generated.flatMap(({ fixture }) => fixture.coverage.menaces));
const coverage = {
  fixtures: generated.map(({ fixture, bytes }) => ({ name: fixture.name, bytes, steps: fixture.steps.length, rounds: fixture.final.round })),
  totalBytes,
  cards: allCards,
  coveredCards: allCards.filter((id) => coveredCards.has(id)),
  uncoveredCards: allCards.filter((id) => !coveredCards.has(id)),
  menaces: allMenaces,
  coveredMenaces: allMenaces.filter((id) => coveredMenaces.has(id)),
  uncoveredMenaces: allMenaces.filter((id) => !coveredMenaces.has(id)),
};
if (!check) {
  mkdirSync(join(root, "tests/fixtures"), { recursive: true });
  writeFileSync(coverageFile, `${JSON.stringify(coverage, null, 2)}\n`);
}
console.log(`Total ${totalBytes} bytes; uncovered cards: ${coverage.uncoveredCards.join(", ") || "none"}; uncovered Menaces: ${coverage.uncoveredMenaces.join(", ") || "none"}`);
