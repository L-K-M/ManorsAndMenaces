// Heuristic AI players (spec §57). No machine learning: candidate generation,
// one- or two-step lookahead with the evaluator, and a constrained search for
// Banner assignments. The AI returns one command intent at a time so the UI
// can animate each action.

import {
  BALANCE,
  computeBannerHarvest,
  dragonsLandingTargets,
  getLegalActions,
  getLegalBannerRegions,
  getPlayerBanners,
  getLegalInitialManorSites,
  getLegalInitialRoutes,
  holdingAt,
  insurancePolicyOf,
  meetsChargeWith,
  passesSpacing,
  plagueBanners,
  rankPlayers,
  redactState,
  seedRng,
  type Banner,
  type BannerId,
  type CardEffectId,
  type CardTarget,
  type CommandIntent,
  type GameRng,
  type GameState,
  type PlayerId,
  type RegionId,
  type RulesEngine,
  type RulesContext,
  type SiteId,
  type GameCommand,
  type GameEvent,
} from "@manors-menaces/rules";
import { mainPhaseCandidates } from "./candidates.js";
import { chargeBannerBonus, pickCharge, wantsRecommission } from "./charges.js";
import { CARD_GOAL_HAND, cardWorth, evaluate, foresightWorth, resourceNeeds, WEIGHTS, type AiWeights } from "./evaluate.js";
import { counterChance, counteredOutcome } from "./hidden.js";
import { regionOccupancy, siteValue } from "./expansion.js";
import { personalityWeights } from "./personalities.js";

export { evaluate, resourceNeeds, WEIGHTS, type AiWeights } from "./evaluate.js";
export { planExpansion, type ExpansionPlan } from "./expansion.js";
export { mainPhaseCandidates, spareResource } from "./candidates.js";
export { personalityWeights, RIVAL_PLAYSTYLES, type WeightOverrides } from "./personalities.js";

export type AiLevel = "easy" | "normal" | "hard";

export interface AiOptions {
  level: AiLevel;
  rng: GameRng;
  /** Safety cap on main-phase actions per turn. */
  maxActionsPerTurn?: number;
  /**
   * Named rival (content `RIVALS` id) whose play style overrides some
   * evaluator weights, so rivals at the same level do not all play alike.
   * Unknown or absent ids mean the default weights.
   */
  rivalId?: string | undefined;
  /** Optional sink for work counters, so tests and benchmarks can count decisions' work instead of wall-clock time. */
  stats?: AiWorkStats | undefined;
}

/** Work counters for one decision: how much of the search actually ran. */
export interface AiWorkStats {
  /** Main-phase candidates that would get the one-step deepening without a beam. */
  deepenable: number;
  /** Candidates actually deepened (at most `HARD_DEEPEN_BEAM` at Hard). */
  deepened: number;
}

/** The evaluator weights for these options: the defaults plus the rival's overrides. */
function resolveWeights(opts: AiOptions): AiWeights {
  const overrides = personalityWeights(opts.rivalId);
  return overrides ? { ...WEIGHTS, ...overrides } : WEIGHTS;
}

let seq = 0;
function asCommand(state: GameState, playerId: PlayerId, intent: CommandIntent): GameCommand {
  return { ...intent, commandId: `ai-${++seq}`, matchId: state.matchId, playerId } as GameCommand;
}

/** Choose the next action for `playerId`, or null if they have nothing to do. */
export function chooseAction(engine: RulesEngine, state: GameState, playerId: PlayerId, opts: AiOptions): CommandIntent | null {
  const ctx = engine.ctx;
  const legal = getLegalActions(ctx, state, playerId);
  switch (legal.mode) {
    case "none":
    case "finished":
      return null;
    case "setup_manor":
      return { type: "place_initial_manor", siteId: pickInitialSite(ctx, state, playerId, legal.initialManorSites, opts) };
    case "setup_route":
      return { type: "place_initial_route", routeId: pickInitialRoute(ctx, state, playerId, legal.initialRoutes, opts) };
    case "setup_banners":
      return { type: "assign_initial_banners", assignments: optimizeBanners(ctx, state, playerId, opts) };
    case "banner_assignment":
      return { type: "assign_banners", assignments: optimizeBanners(ctx, state, playerId, opts) };
    case "end": {
      const p = state.players[playerId];
      if (legal.mustDiscard > 0 && p) {
        // Keep the cards worth most; the order of equals stays as held.
        const byWorth = [...p.hand].sort((a, b) => cardWorth(ctx, state, a) - cardWorth(ctx, state, b));
        return { type: "discard_cards", cardIds: byWorth.slice(0, legal.mustDiscard) };
      }
      return { type: "end_turn" };
    }
    case "reaction":
      return chooseReaction(ctx, state, playerId, legal.reactionCards, opts);
    case "prophecy": {
      const pending = state.pending;
      if (pending?.kind !== "prophecy") return { type: "resolve_prophecy", order: [] };
      // The best card on top if this player means to buy next, the worst if a rival will draw first.
      const buyingNext = (state.players[playerId]?.hand.length ?? 0) < CARD_GOAL_HAND;
      const order = [...pending.cardIds].sort((a, b) => (buyingNext ? -1 : 1) * (cardWorth(ctx, state, a) - cardWorth(ctx, state, b)));
      return { type: "resolve_prophecy", order };
    }
    case "charge": {
      // Only what this player may know: their own draw, and rivals' Charges hidden (§105).
      const view = redactState(state, playerId);
      const drawn = view.pending?.kind === "charge" ? view.pending.chargeIds : [];
      const chargeId = opts.level === "easy" ? drawn[opts.rng.nextInt(Math.max(1, drawn.length))] : pickCharge(ctx, view, playerId, drawn);
      return chargeId ? { type: "choose_charge", chargeId } : null;
    }
    case "main":
      return chooseMainAction(engine, state, playerId, opts, resolveWeights(opts));
  }
}

// ------------------------------------------------------------------ main phase

function chooseMainAction(engine: RulesEngine, fullState: GameState, playerId: PlayerId, opts: AiOptions, weights: AiWeights): CommandIntent {
  const ctx = engine.ctx;
  // Plan only on what this player may know (§105): rivals' hands, the draw
  // pile and the RNG state are hidden, so no choice can depend on them.
  const state = redactState(fullState, playerId);
  const endMain: CommandIntent = { type: "end_main_phase" };
  const p = state.players[playerId];
  const actionsSoFar = (p?.marketTradesThisTurn ?? 0) + (p?.writsIssuedThisTurn ?? 0) + (p?.wardensHiredThisTurn ?? 0);
  if (actionsSoFar > (opts.maxActionsPerTurn ?? 12)) return endMain;
  // A Sealed Charge that can no longer be met is traded in first (§27A).
  // Whether the deck still has a Charge to draw is read from the full state:
  // a player learns as much by trying, and a refused try would cost the AI
  // its turn (it falls back to ending the phase).
  if (opts.level !== "easy" && wantsRecommission(ctx, fullState, playerId)) return { type: "recommission_charge" };

  const baseline = evaluate(ctx, state, playerId, weights);
  const candidates = mainPhaseCandidates(ctx, state, playerId, { menaces: opts.level !== "easy" || opts.rng.nextInt(3) === 0, cards: true });
  const plainJudge = (result: GameState): number => evaluate(ctx, result, playerId, weights);
  const deepJudge = (result: GameState): number => Math.max(plainJudge(result), bestFollowUp(engine, result, playerId, weights));
  /** Score one candidate's outcomes under `judge`, blending in the countered outcome of a Spell. */
  const scoreOf = (intent: CommandIntent, results: GameState[], judge: (result: GameState) => number): number => {
    // Every outcome is equally likely (see `outcomes`).
    let score = results.reduce((sum, result) => sum + judge(result), 0) / results.length;
    // The order of the draw pile is hidden from the evaluator, so what the
    // prophecy reveals is added here.
    if (intent.type === "play_card" && intent.target.effect === "very_minor_prophecy") score += foresightWorth(ctx, state);
    // A Spell may be countered. Rivals' hands are hidden, so weigh that by
    // the chance one of them holds a Counterspell, from public cards only.
    const counterProb = intent.type === "play_card" ? counterChance(ctx, state, playerId, intent.cardId) : 0;
    const countered = counterProb > 0 && intent.type === "play_card" ? counteredOutcome(engine, state, playerId, intent) : null;
    if (countered) score = (1 - counterProb) * score + counterProb * judge(countered);
    return score;
  };
  const scored: { intent: CommandIntent; score: number }[] = [];
  const deferred: { intent: CommandIntent; results: GameState[]; plain: number }[] = [];
  for (const intent of candidates) {
    const results = outcomes(engine, state, playerId, intent);
    if (results.length === 0) continue;
    const plain = scoreOf(intent, results, plainJudge);
    // Trades (and cards that act like one) and card purchases rarely pay off
    // alone; look one step further.
    const tradeLike = intent.type === "trade" || (intent.type === "play_card" && TRADING_EFFECTS.has(intent.target.effect));
    const lookAhead = opts.level !== "easy" && (tradeLike || (opts.level === "hard" && intent.type !== "claim_quest"));
    if (!lookAhead) scored.push({ intent, score: plain });
    else if (opts.level === "hard") deferred.push({ intent, results, plain });
    else scored.push({ intent, score: scoreOf(intent, results, deepJudge) });
  }
  // Hard deepens only the most promising few (a beam by one-ply score), not
  // every candidate: deepening all of them was where its 100-800ms decisions went.
  deferred.sort((a, b) => b.plain - a.plain);
  deferred.forEach((d, i) => {
    const deepen = i < HARD_DEEPEN_BEAM;
    if (deepen && opts.stats) opts.stats.deepened++;
    scored.push({ intent: d.intent, score: deepen ? scoreOf(d.intent, d.results, deepJudge) : d.plain });
  });
  if (opts.stats) opts.stats.deepenable += deferred.length;
  scored.sort((a, b) => b.score - a.score);
  const threshold = baseline + (opts.level === "easy" ? 0.5 : 0.05);
  const viable = scored.filter((s) => s.score > threshold);
  if (viable.length === 0) return endMain;
  if (opts.level === "easy") {
    const top = viable.slice(0, 3);
    return (top[opts.rng.nextInt(top.length)] as (typeof top)[number]).intent;
  }
  return (viable[0] as (typeof viable)[number]).intent;
}

/** Cards that bring in resources, like a trade: judged by what they let the player build next. */
const TRADING_EFFECTS: ReadonlySet<CardEffectId> = new Set(["transmutation_magic", "robin_of_the_glade", "treasure_hunter"]);

/**
 * How many of Hard's candidates get the extra one-step deepening, ranked by
 * their one-ply score. Deepening all candidates cost up to hundreds of
 * milliseconds; a beam of 20 keeps the decisions well under that at the
 * same strength (measured with `pnpm simulate --seats hard,normal --rotate`:
 * 2p max 858ms -> 128ms, win rates within noise).
 */
export const HARD_DEEPEN_BEAM = 20;

/** Most substitute draws per Holding when replaying Dragon's Landing (see `outcomes`). */
const LANDING_TRIES_PER_TARGET = 8;

/**
 * The states `intent` can lead to, all equally likely; empty if the engine
 * rejects it. Most commands have one outcome. Dragon's Landing picks its
 * Holding with the match RNG at resolution, and simulating it on the real
 * state would read that pick off `rngState` in advance. Instead it is
 * replayed under substitute RNG states, seeded from the match and revision
 * and never from `rngState`, until each Holding in the pool has been struck
 * once: the uniform pick makes those outcomes equally likely, so their
 * average is the card's expected worth. The seeds are fixed, so the AI stays
 * deterministic.
 */
function outcomes(engine: RulesEngine, state: GameState, playerId: PlayerId, intent: CommandIntent): GameState[] {
  if (intent.type !== "play_card" || intent.target.effect !== "dragons_landing") {
    const r = engine.applyCommand(state, asCommand(state, playerId, intent));
    return r.accepted && r.newState ? [r.newState] : [];
  }
  const pool = dragonsLandingTargets(state).length;
  const struck = new Map<string, GameState>();
  for (let i = 0; i < pool * LANDING_TRIES_PER_TARGET && struck.size < pool; i++) {
    const trial: GameState = { ...state, rngState: seedRng(`dragons_landing:${state.matchId}:${state.revision}:${i}`) };
    const r = engine.applyCommand(trial, asCommand(trial, playerId, intent));
    if (!r.accepted || !r.newState) return [];
    const landed = r.events.find((e) => e.type === "dragon_landed");
    const holdingId = landed?.type === "dragon_landed" ? landed.holdingId : "";
    if (!struck.has(holdingId)) struck.set(holdingId, r.newState);
  }
  return [...struck.values()];
}

function bestFollowUp(engine: RulesEngine, state: GameState, playerId: PlayerId, weights: AiWeights): number {
  let best = -Infinity;
  // Follow-ups never play cards, and finding the playable ones is the costliest
  // part of getLegalActions (Transmutation Magic alone has 110 targets to
  // check), so the builds are listed from a view with the hand set aside.
  const p = state.players[playerId];
  const handless: GameState = p ? { ...state, players: { ...state.players, [playerId]: { ...p, hand: [] } } } : state;
  const candidates = mainPhaseCandidates(engine.ctx, handless, playerId, { menaces: false, cards: false }).filter(
    (c) => c.type === "build_manor" || c.type === "upgrade_holding" || c.type === "build_route" || c.type === "claim_quest" || c.type === "answer_levy",
  );
  for (const intent of candidates) {
    const r = engine.applyCommand(state, asCommand(state, playerId, intent));
    if (r.accepted && r.newState) best = Math.max(best, evaluate(engine.ctx, r.newState, playerId, weights));
  }
  return best;
}

// ------------------------------------------------------------------ reactions

function chooseReaction(ctx: RulesContext, state: GameState, playerId: PlayerId, reactionCards: string[], opts: AiOptions): CommandIntent {
  const pending = state.pending;
  const counter = reactionCards[0];
  if (!counter || pending?.kind !== "reaction") return { type: "pass_reaction" };
  const hurtsMe = spellHurts(ctx, state, playerId, pending.sourcePlayerId, pending.target);
  if (opts.level === "easy") return opts.rng.nextInt(2) === 0 && hurtsMe ? { type: "react", cardId: counter } : { type: "pass_reaction" };
  return hurtsMe ? { type: "react", cardId: counter } : { type: "pass_reaction" };
}

/** Whether `casterId`'s pending Spell is worth a Counterspell to `playerId`. */
function spellHurts(ctx: RulesContext, state: GameState, playerId: PlayerId, casterId: PlayerId, t: CardTarget): boolean {
  // A Royal Insurance Policy already stops the next of these (§19.19).
  const insured = (id: PlayerId): boolean => insurancePolicyOf(ctx, state, id) !== undefined;
  switch (t.effect) {
    case "wizard_interference":
      return state.banners[t.bannerId]?.ownerId === playerId;
    case "fog_of_confusion":
      return state.routeOwners[t.routeId] === playerId;
    case "fire_bolt":
      return state.routeOwners[t.routeId] === playerId && !insured(playerId);
    case "changeling": {
      if (t.opponentId !== playerId || insured(playerId)) return false;
      // Hands are hidden, so judge them by size, as `evaluate` does. Countering
      // costs the Counterspell; letting the swap through trades my whole hand,
      // Counterspell included, for theirs. Let it through only for at least
      // as many cards as I hold now.
      const mine = state.players[playerId]?.hand.length ?? 0;
      const theirs = state.players[casterId]?.hand.length ?? 0;
      return theirs < mine;
    }
    case "the_plague": {
      // Banners of `id` that would have produced something; a policy spares them all.
      const sickened = (id: PlayerId): number =>
        insured(id) ? 0 : plagueBanners(ctx, state, t.siteId).filter((b) => b.ownerId === id && producing(ctx, state, b)).length;
      const mine = sickened(playerId);
      return mine > 0 && mine > sickened(casterId);
    }
    case "ragnarok":
      // The game ends at once: stop it unless it ends in my favour.
      return rankPlayers(ctx, state, state.turnOrder)[0] !== playerId;
    case "disgrace":
    case "stolen_glory":
      return t.opponentId === playerId && !insured(playerId);
    case "siege_engines":
    case "raiders":
    case "siege_fireball":
      return holdingAt(state, t.siteId)?.ownerId === playerId && !insured(playerId);
    case "sabotage":
      // A Counterspell is worth about two resources: spend it on the full loss only.
      return t.opponentId === playerId && (state.players[playerId]?.resources.grain ?? 0) >= BALANCE.sabotage.grain;
    default:
      return false;
  }
}

/** Whether the Banner would produce anything where it stands. */
function producing(ctx: RulesContext, state: GameState, banner: Banner): boolean {
  return banner.regionId !== null && computeBannerHarvest(ctx, state, banner, banner.regionId).amount > 0;
}

// ------------------------------------------------------------------ setup

function pickInitialSite(ctx: RulesContext, state: GameState, playerId: PlayerId, sites: SiteId[], opts: AiOptions): SiteId {
  const need = resourceNeeds(ctx, state, playerId);
  const occupied = regionOccupancy(state);
  const siteWorth = (siteId: SiteId): number => siteValue(ctx, state, siteId, need, occupied);
  const scored = sites.map((s) => {
    // Look ahead: good expansion sites two routes away.
    let expansion = 0;
    for (const n of ctx.board.neighbours(s))
      for (const m of ctx.board.neighbours(n)) if (m !== s && passesSpacing(ctx, state, m)) expansion = Math.max(expansion, siteWorth(m));
    return { s, v: siteWorth(s) + 0.3 * expansion };
  });
  scored.sort((a, b) => b.v - a.v);
  const pool = opts.level === "easy" ? scored.slice(0, 5) : opts.level === "normal" ? scored.slice(0, 2) : scored.slice(0, 1);
  return (pool[opts.rng.nextInt(pool.length)] as (typeof pool)[number]).s;
}

function pickInitialRoute(ctx: RulesContext, state: GameState, playerId: PlayerId, routes: string[], opts: AiOptions): string {
  const from = state.setup?.lastPlacedSiteId;
  const need = resourceNeeds(ctx, state, playerId);
  const occupied = regionOccupancy(state);
  const scored = routes.map((routeId) => {
    const r = ctx.board.route(routeId);
    const end = from ? ctx.board.otherEnd(r, from) : r.siteB;
    let v = 0;
    for (const n of ctx.board.neighbours(end)) if (n !== from && !holdingAt(state, n) && passesSpacing(ctx, state, n)) v = Math.max(v, siteValue(ctx, state, n, need, occupied));
    return { routeId, v };
  });
  scored.sort((a, b) => b.v - a.v);
  const pool = opts.level === "easy" ? scored : scored.slice(0, 1);
  return (pool[opts.rng.nextInt(pool.length)] as (typeof pool)[number]).routeId;
}

// ------------------------------------------------------------------ banners (§57.3)

/**
 * Best assignment for all of the player's Banners: exhaustive search with
 * pruning when small, greedy improvement otherwise. When the assignment can
 * meet the player's Sealed Charge (§27A), it does, since the Charge's
 * Renown outweighs a Harvest.
 */
export function optimizeBanners(ctx: RulesContext, state: GameState, playerId: PlayerId, opts: AiOptions): Record<BannerId, RegionId | null> {
  const banners = getPlayerBanners(state, playerId);
  const bonus = chargeBannerBonus(ctx, state, playerId);
  let assign = bestAssignment(ctx, state, playerId, opts, null);
  if (bonus) {
    const sealed = bestAssignment(ctx, state, playerId, opts, bonus);
    if (meetsChargeWith(ctx, state, playerId, sealed)) assign = sealed;
  }
  // Only send changes.
  const out: Record<BannerId, RegionId | null> = {};
  for (const b of banners) if ((assign[b.id] ?? null) !== b.regionId) out[b.id] = assign[b.id] ?? null;
  return out;
}

/** The search behind `optimizeBanners`; `extra` adds a Region's worth toward the Charge. */
function bestAssignment(
  ctx: RulesContext,
  state: GameState,
  playerId: PlayerId,
  opts: AiOptions,
  extra: ((regionId: RegionId) => number) | null,
): Record<BannerId, RegionId | null> {
  const need = resourceNeeds(ctx, state, playerId);
  const banners = getPlayerBanners(state, playerId);
  // Harvest and Charge scores are fixed for this search. Occupancy still
  // depends on the draft and is checked by the rules at each node.
  const order = banners.map((b) => {
    const holding = state.holdings[b.holdingId];
    const scores = new Map<RegionId, number>();
    for (const r of holding ? ctx.board.site(holding.siteId).adjacentRegionIds : []) {
      const h = computeBannerHarvest(ctx, state, b, r);
      let value = h.produced && h.amount > 0 ? need[h.produced] * h.amount : 0;
      if (b.regionId === r) value += 0.15; // prefer staying settled
      if (extra) value += extra(r);
      scores.set(r, value);
    }
    return { id: b.id, scores };
  });
  order.sort((a, b) => a.scores.size - b.scores.size);

  // Easy draws fresh noise at every visit, including during pruning.
  // Caching that noise would shift the next decision in a saved match.
  const scoreVisit = (value: number) => opts.level === "easy" ? value + opts.rng.nextFloat() * 0.6 : value;

  // Start from the current positions, then release everyone and rebuild.
  const draft: Record<BannerId, RegionId | null> = {};
  for (const b of banners) draft[b.id] = null;
  let best: { score: number; assign: Record<BannerId, RegionId | null> } = { score: -1, assign: { ...draft } };
  let budget = opts.level === "hard" ? 60000 : 12000;

  const bounds: number[] = [];
  const upperBound = (i: number): number => {
    const cached = bounds[i];
    if (cached !== undefined) return cached;
    // Add left to right. Reversing the sum can round a tie differently.
    let bound = 0;
    for (let j = i; j < order.length; j++) {
      let max = 0;
      for (const value of order[j]!.scores.values()) max = Math.max(max, scoreVisit(value));
      bound += max;
    }
    if (opts.level !== "easy") bounds[i] = bound;
    return bound;
  };
  const dfs = (i: number, score: number): void => {
    if (--budget < 0) return;
    if (i === order.length) {
      if (score > best.score) best = { score, assign: { ...draft } };
      return;
    }
    if (score + upperBound(i) <= best.score) return;
    const b = order[i] as (typeof order)[number];
    const options = getLegalBannerRegions(ctx, state, b.id, draft)
      .map((r) => {
        // The selector filters the same adjacent Regions used above.
        const value = b.scores.get(r);
        if (value === undefined) throw new Error(`Missing score for Banner ${b.id} in Region ${r}`);
        return { r, v: scoreVisit(value) };
      })
      .sort((x, y) => y.v - x.v);
    for (const { r, v } of options) {
      draft[b.id] = r;
      dfs(i + 1, score + v);
    }
    draft[b.id] = null;
    dfs(i + 1, score);
  };
  dfs(0, 0);
  return best.assign;
}

/**
 * Progression moves to try, in order, when an AI choice fails or is
 * rejected, so a seat never stalls the game. Together they cover every
 * decision an actor can owe: a setup placement, a pending reaction,
 * prophecy or Charge to keep, the main phase, the Banner assignment, a discard down to the
 * hand limit and the end of the turn. The server and the web client share
 * this list.
 */
export function fallbackIntents(ctx: RulesContext, state: GameState, playerId: PlayerId): CommandIntent[] {
  const hand = state.players[playerId]?.hand ?? [];
  const excess = hand.length - state.ruleset.handLimit;
  const pending = state.pending;
  const setup: CommandIntent[] = [];
  if (state.status === "setup") {
    const legal = getLegalActions(ctx, state, playerId);
    const site = legal.initialManorSites[0];
    const route = legal.initialRoutes[0];
    if (legal.mode === "setup_manor" && site) setup.push({ type: "place_initial_manor", siteId: site });
    if (legal.mode === "setup_route" && route) setup.push({ type: "place_initial_route", routeId: route });
    if (legal.mode === "setup_banners") setup.push({ type: "assign_initial_banners", assignments: {} });
  }
  return [
    ...setup,
    { type: "pass_reaction" },
    ...(pending?.kind === "prophecy" ? [{ type: "resolve_prophecy" as const, order: [...pending.cardIds] }] : []),
    ...(pending?.kind === "charge" ? pending.chargeIds.slice(0, 1).map((chargeId) => ({ type: "choose_charge" as const, chargeId })) : []),
    { type: "end_main_phase" },
    { type: "assign_banners", assignments: {} },
    ...(excess > 0 ? [{ type: "discard_cards" as const, cardIds: hand.slice(0, excess) }] : []),
    { type: "end_turn" },
  ];
}

/**
 * Plays AI turns until it is a human's turn or the game ends (for tests/simulation).
 * `clock` (passed in from the app, spec §30) times each decision; without it
 * `decisionMs` stays empty. `events` holds each applied command's events, so a
 * caller never needs to apply a command twice.
 */
export function runAiUntilHuman(
  engine: RulesEngine,
  state: GameState,
  isAi: (id: PlayerId) => boolean,
  optsFor: (id: PlayerId) => AiOptions,
  maxSteps = 5000,
  clock?: () => number,
): { state: GameState; commands: GameCommand[]; events: GameEvent[][]; decisionMs: number[] } {
  let s = state;
  const commands: GameCommand[] = [];
  const events: GameEvent[][] = [];
  const decisionMs: number[] = [];
  for (let i = 0; i < maxSteps; i++) {
    const actor = s.pending?.kind === "reaction" ? s.pending.eligiblePlayerIds[0] : s.pending ? s.pending.playerId : s.activePlayerId;
    if (!actor || s.status === "finished" || !isAi(actor)) break;
    const started = clock?.();
    const intent = chooseAction(engine, s, actor, optsFor(actor));
    if (!intent) break;
    if (started !== undefined) decisionMs.push((clock?.() ?? started) - started);
    const command = asCommand(s, actor, intent);
    const r = engine.applyCommand(s, command);
    if (!r.accepted || !r.newState) {
      // Fall back to progressing rather than looping on an illegal choice.
      let fallback: { command: GameCommand; state: GameState; events: GameEvent[] } | null = null;
      for (const f of fallbackIntents(engine.ctx, s, actor)) {
        const fc = asCommand(s, actor, f);
        const fr = engine.applyCommand(s, fc);
        if (!fr.accepted || !fr.newState) continue;
        fallback = { command: fc, state: fr.newState, events: fr.events };
        break;
      }
      if (!fallback) throw new Error(`AI stuck: ${intent.type} → ${r.error?.code}; no fallback accepted`);
      s = fallback.state;
      commands.push(fallback.command);
      events.push(fallback.events);
      continue;
    }
    s = r.newState;
    commands.push(command);
    events.push(r.events);
  }
  return { state: s, commands, events, decisionMs };
}

export { getLegalInitialManorSites, getLegalInitialRoutes };
