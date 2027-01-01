import { expect } from "vitest";
import { rulesContentFor } from "@manors-menaces/content";
import {
  createRulesEngine,
  getRenown,
  getRenownSources,
  redactEvent,
  type DebugCommand,
  type GameCommand,
  type GameEvent,
  type GameState,
  type RulesContext,
  type RulesEngine,
} from "@manors-menaces/rules";

export const engine = createRulesEngine(rulesContentFor());
export const ctx = engine.ctx;

/** Every card of a match, wherever it is: the piles, hands, Charters and a Spell awaiting reactions. */
export function cardCount(s: GameState): number {
  const held = Object.values(s.players).reduce((n, p) => n + p.hand.length + (p.charters ?? []).length, 0);
  return s.cardDeck.length + s.discardPile.length + (s.setAsideCardIds ?? []).length + held + (s.pending?.kind === "reaction" ? 1 : 0);
}

/** Invariants from spec §66.4, plus the paired records the second-wave cards remove from. */
export function checkInvariants(s: GameState, cards: number, context: RulesContext = ctx): void {
  for (const p of Object.values(s.players)) for (const v of Object.values(p.resources)) expect(v).toBeGreaterThanOrEqual(0);
  const perRegion = new Map<string, number>();
  const perHolding = new Map<string, Set<string>>();
  for (const b of Object.values(s.banners)) {
    const h = s.holdings[b.holdingId];
    expect(h, "banner has a holding").toBeTruthy();
    if (!b.regionId || !h) continue;
    perRegion.set(b.regionId, (perRegion.get(b.regionId) ?? 0) + 1);
    expect(context.board.site(h.siteId).adjacentRegionIds).toContain(b.regionId);
    const set = perHolding.get(h.id) ?? new Set();
    expect(set.has(b.regionId), "stronghold banners share a region").toBe(false);
    set.add(b.regionId);
    perHolding.set(h.id, set);
  }
  for (const [r, n] of perRegion) expect(n).toBeLessThanOrEqual(context.board.region(r).capacity);
  const sites = Object.values(s.holdings).map((h) => h.siteId);
  expect(new Set(sites).size).toBe(sites.length);
  for (const h of Object.values(s.holdings)) {
    const expected = h.type === "manor" ? 1 : 2;
    expect(Object.values(s.banners).filter((b) => b.holdingId === h.id)).toHaveLength(expected);
  }
  if (s.status !== "finished") expect(s.turnOrder).toContain(s.activePlayerId);
  // Ownership is recorded twice; Fire Bolt and Dragon's Landing must clear both.
  for (const [routeId, owner] of Object.entries(s.routeOwners)) expect(s.players[owner]?.routeIds, routeId).toContain(routeId);
  for (const p of Object.values(s.players)) {
    for (const r of p.routeIds) expect(s.routeOwners[r], r).toBe(p.id);
    for (const h of p.holdingIds) expect(s.holdings[h]?.ownerId, h).toBe(p.id);
  }
  for (const h of Object.values(s.holdings)) expect(s.players[h.ownerId]?.holdingIds, h.id).toContain(h.id);
  for (const e of s.activeEffects) {
    if ("bannerId" in e) expect(s.banners[e.bannerId], `${e.kind} on a missing Banner`).toBeDefined();
    // Rebuilding puts the embers out, so a smouldering Route is unowned and a razed Site empty.
    if (e.kind === "smouldering") expect(s.routeOwners[e.routeId], `smouldering ${e.routeId}`).toBeUndefined();
    if (e.kind === "razed") expect(sites, `razed ${e.siteId}`).not.toContain(e.siteId);
  }
  // Nobody ever builds on a ruin, and no card takes Renown below 0.
  for (const ruin of s.ruinedSiteIds ?? []) expect(sites, `ruined ${ruin}`).not.toContain(ruin);
  // Spacing (§10.3): Holdings side by side belong to one player, and one of
  // them is The Dowager's Manor (§19.28).
  for (const h of Object.values(s.holdings)) {
    for (const n of context.board.neighbours(h.siteId)) {
      const next = Object.values(s.holdings).find((x) => x.siteId === n);
      if (!next) continue;
      expect(next.ownerId, `${h.siteId} beside ${n}`).toBe(h.ownerId);
      expect(!!(h.dowerHouse || next.dowerHouse), `${h.siteId} beside ${n}`).toBe(true);
    }
  }
  for (const p of Object.values(s.players)) {
    expect(getRenown(context, s, p.id), `${p.id}'s Renown`).toBeGreaterThanOrEqual(0);
    // The Renown dialog and the results show the sources; they add up to the Renown that wins.
    const src = getRenownSources(context, s, p.id);
    const quests = src.quests.reduce((n, q) => n + q.renown, 0);
    const charges = src.charges.reduce((n, c) => n + c.renown, 0);
    expect(src.manors.renown + src.strongholds.renown + quests + src.levy + charges + src.favour + src.bonus - src.lost, `${p.id}'s Renown sources`).toBe(
      getRenown(context, s, p.id),
    );
    expect(p.lostRenown ?? 0).toBeGreaterThanOrEqual(0);
    expect(p.favour ?? 0).toBeGreaterThanOrEqual(0);
  }
  // The Crown's Voice only moves Favour: what players hold and the purse add up to the purse it began with (§129.10).
  const voice = s.ruleset.crownsVoice;
  if (voice) {
    const held = Object.values(s.players).reduce((n, p) => n + (p.favour ?? 0), 0);
    expect(held + (s.crownsVoice?.purse ?? 0)).toBe(voice.purse);
    expect(s.crownsVoice?.purse).toBeGreaterThanOrEqual(0);
  }
  // Changeling, Charters and Ragnarök move cards around; none may appear or vanish.
  expect(cardCount(s)).toBe(cards);
  // The Crown's Levy (§27.3): each player answers once a round, and the Crown
  // calls each resource once a cycle, the next Levy last.
  const levy = s.crownLevy;
  if (levy) {
    expect(new Set(levy.answeredBy).size).toBe(levy.answeredBy.length);
    for (const id of levy.answeredBy) expect(s.turnOrder).toContain(id);
    expect(new Set(levy.called).size).toBe(levy.called.length);
    expect(levy.called.at(-1)).toBe(levy.next);
  }
  const perAnswer = s.ruleset.crownLevy?.renown ?? 1;
  for (const p of Object.values(s.players)) expect((p.levyRenown ?? 0) % perAnswer, `${p.id}'s Levy Renown`).toBe(0);
  // A Sealed Charge (§27A) is in one place at most: the deck, a draw being
  // chosen from, or one player's sealed or revealed Charges.
  const charges = [...(s.chargeDeck ?? []), ...(s.pending?.kind === "charge" ? s.pending.chargeIds : [])];
  for (const p of Object.values(s.players)) charges.push(...(p.sealedCharge ? [p.sealedCharge.id] : []), ...(p.revealedChargeIds ?? []));
  expect(new Set(charges).size, "a Charge in two places").toBe(charges.length);
}

const sorted = (cards: readonly string[]): string[] => [...cards].sort();

/**
 * Every player's hand changed only in ways that player was told about: their
 * own plays, discards and purchases, cards dealt to them, or a Changeling
 * naming them (whose event carries the new hand's size). A player once found
 * two different cards in hand; this keeps any silent change from hiding.
 */
export function checkHandsExplained(before: GameState, after: GameState, events: readonly GameEvent[]): void {
  for (const id of after.turnOrder) {
    let expected = [...(before.players[id]?.hand ?? [])];
    const hand = after.players[id]?.hand ?? [];
    for (const raw of events) {
      const e = redactEvent(raw, id);
      if (e.type === "cards_dealt" && e.playerId === id) expected.push(...(e.cardIds ?? []));
      if (e.type === "card_bought" && e.playerId === id && e.cardId) expected.push(e.cardId);
      if ((e.type === "card_played" || e.type === "card_discarded") && e.playerId === id) {
        const at = expected.indexOf(e.cardId);
        expect(at, `${id}'s ${e.type} of ${e.cardId} from their hand`).toBeGreaterThanOrEqual(0);
        expected.splice(at, 1);
      }
      if (e.type === "hands_swapped" && (e.playerId === id || e.opponentId === id)) {
        expect(hand, `${id}'s swapped hand`).toHaveLength(e.playerId === id ? e.handSize : e.opponentHandSize);
        expected = [...hand];
      }
    }
    expect(sorted(hand), `${id}'s hand after ${events.map((e) => e.type).join(", ")}`).toEqual(sorted(expected));
  }
}

/**
 * A free card for the player whose Main phase begins: the top of the draw
 * pile. The AI rarely buys cards, so this is how a playout gets to play them.
 */
export function dealTopCard(s: GameState): DebugCommand | null {
  const top = s.cardDeck[0];
  if (!top || s.status !== "playing" || s.phase !== "main" || s.pending) return null;
  const p = s.activePlayerId;
  return { type: "debug_draw_card", commandId: `deal-${s.turnNumber}`, matchId: s.matchId, playerId: p, targetPlayerId: p, cardDefId: top.split("#")[0] as string };
}

export type Step = { command: GameCommand } | { deal: DebugCommand };

/** An event's type, with the card that caused it for the Holdings several cards burn or reduce. */
export type EventKind = GameEvent["type"] | `${"holding_destroyed" | "holding_reduced"}:${string}`;
export const kindOf = (e: GameEvent): EventKind => (e.type === "holding_destroyed" || e.type === "holding_reduced" ? `${e.type}:${e.cause}` : e.type);

/** Replays the steps, returning the final state and the kind of every event on the way. */
export function replaySteps(initial: GameState, steps: Step[], rulesEngine: RulesEngine = engine): { state: GameState; eventTypes: Set<EventKind> } {
  let s = initial;
  const eventTypes = new Set<EventKind>();
  for (const step of steps) {
    const r = "deal" in step ? rulesEngine.applyDebugCommand(s, step.deal) : rulesEngine.applyCommand(s, step.command);
    if (!r.newState) throw new Error(`replay failed: ${r.error?.code}`);
    for (const e of r.events) eventTypes.add(kindOf(e));
    s = r.newState;
  }
  return { state: s, eventTypes };
}
