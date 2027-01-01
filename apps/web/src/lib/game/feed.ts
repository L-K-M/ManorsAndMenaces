// The action feed (spec §50, §84): what other players just did, told from the
// viewer's side ("Cordelia sent your Banner home"), with the board point it
// touched so the view can pulse it. Pure; the Chronicle keeps the full log.

import type { MapDefinition } from "@manors-menaces/content";
import { RESOURCE_TYPES, type GameEvent, type GameState, type MenaceLocation, type PlayerId, type ResourceType } from "@manors-menaces/rules";
import { t } from "../i18n.js";
import { regionPoint, type Point } from "./harvestFlights.js";
import { cardName, listText, nameOf, regionName, routeEnds, routeName, sharedRegionId, siteName, virtueName } from "./log.js";

// Place names and list wording live with the Chronicle's; kept importable from here.
export { routeName, siteName, listText };

export interface FeedItem {
  /**
   * The player who acted (for a policy paying out, its holder); null for
   * things nobody did (a Menace on its own, the dragon of Dragon's Landing).
   */
  actorId: PlayerId | null;
  text: string;
  /** The board piece this touched, in board coordinates, if any. */
  at: Point | null;
  /**
   * A harvest, drawn as `lead` followed by resource icons (`text` still
   * says it in words, for screen readers).
   */
  gains: { lead: string; resources: Partial<Record<ResourceType, number>> } | null;
  /** Aimed at the viewer (a Writ, a counter, a Menace moved onto them). */
  againstViewer: boolean;
  /** The viewer's own harvest: shown as it lands, never in a digest. */
  self: boolean;
  /** The endgame foretold (Ragnarök, a full board, the last rounds) or the Crown's Levy: drawn to stand out from ordinary moves. */
  omen?: true;
}

/**
 * Feed lines for the Holdings the third wave's cards burn or reduce
 * (§19.23–19.26); a `_you` variant speaks to the owner.
 */
const ATTACK_FEED = {
  raiders: "feed.raided",
  siege_fireball: "feed.fireballed",
  siege_engines: "feed.besieged",
} as const;

/** Events deliberately omitted from the action feed, with the reason for each omission. */
export const SILENT_FEED_EVENT_REASONS = {
  banner_created: "Holding and Banner assignment lines already describe the new Banner.",
  banner_harvested: "Per-Banner yields are summarized by harvest_completed.",
  card_discarded: "The face-up discard pile and hand UI already show discards; no toast is needed.",
  card_resolved: "The preceding card_played line already names the card and its action.",
  charge_kept: "The kept Charge and its goal are private to its holder.",
  charges_drawn: "Drawn Charge identities are private; the holder's choice UI shows them.",
  crowns_voice_turned: "The persistent Crown chip and Favour lines show the new virtue; no toast is needed.",
  deck_reshuffled: "Deck contents and order are hidden; reshuffling is internal deck maintenance.",
  effect_expired: "Effect endings are visible in harvests and board state; the Chronicle keeps the detailed line.",
  game_started: "The opening screen and first turn status already mark the start.",
  game_won: "The victory screen is the end-of-game announcement.",
  harvest_skipped: "The harvest curtain and status line already explain a skipped harvest.",
  hoard_changed: "The Dragon hoard is visible on its card and board token.",
  phase_changed: "The action status already communicates the phase change.",
  prophecy_resolved: "The chosen deck order remains private; no feed line is needed.",
  prophecy_revealed: "Revealed card identities are private to the player studying the Prophecy.",
  quest_expired: "The Quest panel already shows expiry and returns the Quest to the deck.",
  quest_revealed: "The Quest panel already shows newly revealed Quests.",
  reaction_passed: "Reaction choices are private; public play and cancellation lines carry the action.",
  reaction_requested: "The requested Counterspell identity is private to its holder.",
  resource_gained: "Harvest and action summaries plus the visible purses already report the gain.",
  resource_spent: "The action line and visible purses already report the payment.",
  royal_writ_issued: "The resulting banner_displaced line names the issuer, owner and Region.",
  setup_step: "Setup drafting is shown by the setup interface, not the action feed.",
  site_ruined: "The ruined Site remains visible on the board; the attack line describes the action.",
  turn_ended: "The next turn status already marks the handoff.",
  turn_started: "The turn status and screen-reader announcer already mark the new turn.",
  warden_hired: "The Menace movement line and board token show the Warden's effect.",
} as const satisfies Partial<Record<GameEvent["type"], string>>;

type SilentFeedEvent = Extract<GameEvent, { type: keyof typeof SILENT_FEED_EVENT_REASONS }>;

function isSilentFeedEvent(event: GameEvent): event is SilentFeedEvent {
  return Object.hasOwn(SILENT_FEED_EVENT_REASONS, event.type);
}

/** The feed line for a Favour the Crown's Voice moved, told from the viewer's side (§129.10). */
function favourFeedKey(e: Extract<GameEvent, { type: "favour_won" }>, viewerId: PlayerId | null): string {
  const purse = e.source === "purse";
  if (e.playerId === viewerId) return purse ? "feed.favour_you_won_purse" : "feed.favour_you_won";
  if (e.rivalId === viewerId && !purse) return "feed.favour_you_lost";
  return purse ? "feed.favour_won_purse" : "feed.favour_won";
}

/** Fewer than this many unseen actions are left to the live toasts alone. */
export const DIGEST_MIN_ITEMS = 4;

function sitePoint(map: MapDefinition, siteId: string): Point | null {
  const s = map.sites.find((x) => x.id === siteId);
  return s ? { x: s.x, y: s.y } : null;
}

function routePoint(map: MapDefinition, routeId: string): Point | null {
  const ends = routeEnds(map, routeId);
  return ends ? { x: (ends.a.x + ends.b.x) / 2, y: (ends.a.y + ends.b.y) / 2 } : null;
}

function locationPoint(map: MapDefinition, loc: MenaceLocation): Point | null {
  if (loc.kind === "region") return regionPoint(map, loc.regionId);
  if (loc.kind === "site") return sitePoint(map, loc.siteId);
  return routePoint(map, loc.routeId);
}

function locationName(map: MapDefinition, loc: MenaceLocation): string {
  if (loc.kind === "region") return regionName(map, loc.regionId);
  if (loc.kind === "site") return siteName(map, loc.siteId);
  return t("place.route_by", { place: routeName(map, loc.routeId) });
}

/** Whether a Menace arriving here lands on the viewer's Banners or Holdings. */
function touchesViewer(state: GameState, loc: MenaceLocation, viewerId: PlayerId | null): boolean {
  if (!viewerId) return false;
  if (loc.kind === "region") return Object.values(state.banners).some((b) => b.ownerId === viewerId && b.regionId === loc.regionId);
  if (loc.kind === "site") return Object.values(state.holdings).some((h) => h.ownerId === viewerId && h.siteId === loc.siteId);
  return state.routeOwners[loc.routeId] === viewerId;
}

export function gainsText(gains: Partial<Record<ResourceType, number>>): string {
  return RESOURCE_TYPES.filter((r) => (gains[r] ?? 0) > 0)
    .map((r) => `${gains[r]} ${t(`resource.${r}`)}`)
    .join(", ");
}

/**
 * Feed items for one batch of events as `viewerId` should read them. The
 * viewer's own actions are left out (they just did them), except their
 * harvest, which happens to them at the start of their turn.
 */
export function feedItemsFor(events: readonly GameEvent[], state: GameState, map: MapDefinition, viewerId: PlayerId | null): FeedItem[] {
  const out: FeedItem[] = [];
  const name = (id: PlayerId | null | undefined) => nameOf(state, id);
  const add = (actorId: PlayerId | null, text: string, at: Point | null = null, againstViewer = false) => {
    if (actorId !== null && actorId === viewerId) return;
    out.push({ actorId, text, at, gains: null, againstViewer, self: false });
  };
  // News for every viewer, the one it concerns included: where a random
  // dragon came down, a policy paying out, an omen.
  const tell = (actorId: PlayerId | null, text: string, at: Point | null, againstViewer: boolean) =>
    out.push({ actorId, text, at, gains: null, againstViewer, self: false });
  // Where this batch's dragon came down, for a policy that turned it away.
  let landing: Point | null = null;
  // Banner moves arrive one event per Banner; tell them as one line each.
  const planted = new Map<PlayerId, { regions: string[]; home: number; at: Point | null }>();
  const flushBanners = () => {
    for (const [pid, b] of planted) {
      if (b.regions.length) {
        const key = b.regions.length === 1 ? "feed.banner_planted" : "feed.banners_planted";
        add(pid, t(key, { name: name(pid), regions: listText(b.regions) }), b.at);
      }
      if (b.home) {
        add(pid, t(b.home === 1 ? "feed.banner_home" : "feed.banners_home", { name: name(pid), count: b.home }));
      }
    }
    planted.clear();
  };

  for (const e of events) {
    if (e.type !== "banner_assigned") flushBanners();
    switch (e.type) {
      case "holding_built":
        add(
          e.playerId,
          t(e.free ? "feed.manor_placed" : "feed.manor_built", { name: name(e.playerId), place: siteName(map, e.siteId) }),
          sitePoint(map, e.siteId),
        );
        break;
      case "holding_upgraded":
        add(e.playerId, t("feed.stronghold", { name: name(e.playerId), place: siteName(map, e.siteId) }), sitePoint(map, e.siteId));
        break;
      case "route_built":
        add(e.playerId, t("feed.route_built", { name: name(e.playerId), place: routeName(map, e.routeId) }), routePoint(map, e.routeId));
        break;
      case "banner_assigned": {
        const b = planted.get(e.playerId) ?? { regions: [], home: 0, at: null };
        if (e.toRegionId) {
          b.regions.push(regionName(map, e.toRegionId));
          b.at ??= regionPoint(map, e.toRegionId);
        } else b.home += 1;
        planted.set(e.playerId, b);
        break;
      }
      case "banner_displaced": {
        const mine = e.ownerId === viewerId;
        const writ = e.cause === "royal_writ";
        const regionId = writ ? e.fromRegionId : (e.toRegionId ?? e.fromRegionId);
        const key = `feed.${writ ? "writ" : "wizard"}${mine ? "_you" : ""}`;
        add(e.byPlayerId, t(key, { name: name(e.byPlayerId), owner: name(e.ownerId), region: regionName(map, regionId) }), regionPoint(map, regionId), mine);
        break;
      }
      case "menace_moved": {
        const menace = state.menaces[e.menaceId];
        const params = { name: name(e.byPlayerId), menace: menace ? t(`menace.${menace.type}.name`) : "?", place: locationName(map, e.to) };
        add(
          e.byPlayerId,
          t(e.byPlayerId ? "feed.menace_moved_by" : "feed.menace_moved", params),
          locationPoint(map, e.to),
          touchesViewer(state, e.to, viewerId),
        );
        break;
      }
      case "cards_dealt":
        out.push({ actorId: e.playerId, text: t(`log.cards_dealt_${e.reason}`, { name: name(e.playerId), count: e.count }), at: null, gains: null, againstViewer: false, self: e.playerId === viewerId });
        break;
      case "card_bought":
        add(e.playerId, t("feed.card_bought", { name: name(e.playerId) }));
        break;
      case "card_played":
        add(e.playerId, t("feed.card_played", { name: name(e.playerId), card: cardName(e.cardId) }));
        break;
      case "card_cancelled": {
        const mine = e.playerId === viewerId;
        add(
          e.byPlayerId,
          t(mine ? "feed.card_cancelled_you" : "feed.card_cancelled", { by: name(e.byPlayerId), name: name(e.playerId), card: cardName(e.cardId) }),
          null,
          mine,
        );
        break;
      }
      case "market_traded":
        add(
          e.playerId,
          t("feed.market", {
            name: name(e.playerId),
            amount: e.giveAmount,
            give: t(`resource.${e.give}`),
            receiveAmount: state.ruleset.market.receive,
            receive: t(`resource.${e.receive}`),
          }),
          e.tradePostSiteId ? sitePoint(map, e.tradePostSiteId) : null,
        );
        break;
      case "quest_claimed":
        add(e.playerId, t("feed.quest", { name: name(e.playerId), quest: t(`quest.${e.questId}.name`), renown: e.renown }));
        break;
      // Sealed Charges (§27A): a reveal and a Recommission are public; draws are not told.
      case "charge_revealed":
        add(e.playerId, t("feed.charge_revealed", { name: name(e.playerId), charge: t(`charge.${e.chargeId}.name`), renown: e.renown }));
        break;
      case "charge_recommissioned":
        add(e.playerId, t("feed.charge_recommissioned", { name: name(e.playerId) }));
        break;
      case "resource_transferred": {
        const resource = t(`resource.${e.resource}`);
        // A card (Robin of the Glade) takes from the payer: news to them.
        // The caster took it themselves, so they get no item.
        if (e.reason === "card_effect") {
          if (e.fromPlayerId === viewerId) add(e.toPlayerId, t("feed.took_from_you", { amount: e.amount, resource, name: name(e.toPlayerId) }), null, true);
          break;
        }
        // Otherwise the payer is the one acting (a Writ's bribe is paid by
        // its issuer), so a payment is news only to the player it was paid to.
        if (e.toPlayerId !== viewerId) break;
        add(e.fromPlayerId, t("feed.paid_you", { amount: e.amount, resource, name: name(e.fromPlayerId) }));
        break;
      }
      case "hands_swapped": {
        const mine = e.opponentId === viewerId;
        const text = mine
          ? t(e.opponentHandSize === 1 ? "feed.hands_swapped_you.one" : "feed.hands_swapped_you", { name: name(e.playerId), count: e.opponentHandSize })
          : t("feed.hands_swapped", { name: name(e.playerId), opponent: name(e.opponentId) });
        add(e.playerId, text, null, mine);
        break;
      }
      case "route_burned": {
        const mine = e.ownerId === viewerId;
        const params = { name: name(e.byPlayerId), owner: name(e.ownerId), place: routeName(map, e.routeId) };
        add(e.byPlayerId, t(mine ? "feed.route_burned_you" : "feed.route_burned", params), routePoint(map, e.routeId), mine);
        break;
      }
      case "dragon_landed":
        landing = sitePoint(map, e.siteId);
        break;
      case "holding_destroyed":
      case "holding_reduced": {
        const mine = e.ownerId === viewerId;
        const params = { name: name(e.byPlayerId), owner: name(e.ownerId), place: siteName(map, e.siteId) };
        // The third wave's attacks are told like any other move: not to their caster.
        if (e.cause !== "dragons_landing") {
          add(e.byPlayerId, t(`${ATTACK_FEED[e.cause]}${mine ? "_you" : ""}`, params), sitePoint(map, e.siteId), mine);
          break;
        }
        const burned = e.type === "holding_destroyed";
        const key = burned ? (mine ? "feed.dragon_burned_you" : "feed.dragon_burned") : mine ? "feed.dragon_reduced_you" : "feed.dragon_reduced";
        tell(null, t(key, params), sitePoint(map, e.siteId), mine);
        break;
      }
      case "renown_lost": {
        const mine = e.playerId === viewerId;
        const params = { name: name(e.byPlayerId), owner: name(e.playerId), amount: e.amount };
        add(e.byPlayerId, t(mine ? "feed.disgraced_you" : "feed.disgraced", params), null, mine);
        break;
      }
      case "renown_stolen": {
        const mine = e.fromPlayerId === viewerId;
        const params = { name: name(e.byPlayerId), owner: name(e.fromPlayerId), amount: e.amount };
        add(e.byPlayerId, t(mine ? "feed.glory_stolen_you" : "feed.glory_stolen", params), null, mine);
        break;
      }
      case "resources_lost": {
        const mine = e.playerId === viewerId;
        const params = { name: name(e.byPlayerId), owner: name(e.playerId), amount: e.amount, resource: t(`resource.${e.resource}`) };
        add(e.byPlayerId, t(mine ? "feed.sabotaged_you" : "feed.sabotaged", params), null, mine);
        break;
      }
      case "insurance_claimed": {
        const card = t(`card.${e.against}.name`);
        const text = e.playerId === viewerId ? t("feed.insured_you", { card }) : t("feed.insured", { name: name(e.playerId), card });
        tell(e.playerId, text, e.against === "dragons_landing" ? landing : null, false);
        break;
      }
      case "effect_started": {
        if (e.effect !== "plague") break;
        const yours = e.bannerIds.filter((id) => state.banners[id]?.ownerId === viewerId).length;
        const params = { name: name(e.playerId), place: siteName(map, e.siteId) };
        const text =
          yours > 0
            ? t("feed.plague_you", { ...params, count: yours })
            : t(e.bannerIds.length === 1 ? "feed.plague.one" : "feed.plague", { ...params, count: e.bannerIds.length });
        add(e.playerId, text, sitePoint(map, e.siteId), yours > 0);
        break;
      }
      case "renown_gained":
        add(e.playerId, t("feed.bard", { name: name(e.playerId), amount: e.amount }));
        break;
      case "card_foretold": {
        const text = t("feed.foretold", { card: cardName(e.cardId) });
        out.push({ actorId: null, text, at: null, gains: null, againstViewer: false, self: false, omen: true });
        break;
      }
      case "board_full":
        out.push({ actorId: null, text: t("feed.board_full"), at: null, gains: null, againstViewer: false, self: false, omen: true });
        break;
      case "reign_ending": {
        const text = t(e.round < e.lastRound ? "feed.reign_ending_next" : "feed.reign_ending_last", { last: e.lastRound });
        out.push({ actorId: null, text, at: null, gains: null, againstViewer: false, self: false, omen: true });
        break;
      }
      // The King's Marshal proclaims each round's Levy to everyone (§27.3).
      // The first stands out like an omen, as the Chronicle's does; the
      // later ones come every round, as ordinary news.
      case "levy_proclaimed": {
        const params = { resource: t(`resource.${e.resource}`), reason: t(`levy.reason.${e.resource}`) };
        if (e.current) tell(null, t("feed.levy_proclaimed", { ...params, current: t(`resource.${e.current}`) }), null, false);
        else out.push({ actorId: null, text: t("feed.levy_first", params), at: null, gains: null, againstViewer: false, self: false, omen: true });
        break;
      }
      case "levy_answered":
        add(e.playerId, t("feed.levy_answered", { name: name(e.playerId), renown: e.renown }));
        break;
      case "favour_won": {
        // The Crown's Voice moves Favour as the round ends (§129.10): news for every player.
        const regionId = sharedRegionId(map, e.siteId, e.rivalSiteId);
        const params = { name: name(e.playerId), rival: name(e.rivalId), virtue: virtueName(e.virtue), region: regionName(map, regionId) };
        const lost = e.rivalId === viewerId && e.source === "rival";
        tell(e.playerId, t(favourFeedKey(e, viewerId), params), regionId ? regionPoint(map, regionId) : null, lost);
        break;
      }
      case "harvest_completed": {
        if (e.playerId === viewerId) {
          const harvested = events.some((x) => x.type === "banner_harvested" && x.playerId === e.playerId);
          if (!harvested) break;
          const text = e.total > 0 ? t("feed.your_harvest", { items: gainsText(e.byType) }) : t("feed.your_harvest_none");
          const gains = e.total > 0 ? { lead: t("feed.your_harvest_lead"), resources: { ...e.byType } } : null;
          out.push({ actorId: e.playerId, text, at: null, gains, againstViewer: false, self: true });
        } else if (e.total > 0) {
          const text = t("feed.harvest", { name: name(e.playerId), items: gainsText(e.byType) });
          const gains = { lead: t("feed.harvest_lead", { name: name(e.playerId) }), resources: { ...e.byType } };
          out.push({ actorId: e.playerId, text, at: null, gains, againstViewer: false, self: false });
        }
        break;
      }
      default: {
        if (!isSilentFeedEvent(e)) {
          const exhaustive: never = e;
          void exhaustive;
        }
        break;
      }
    }
  }
  flushBanners();
  return out;
}

/**
 * The `max` items to show when not all fit: whatever was done to the viewer
 * first (a stolen resource, a swapped hand), then the newest of the rest, in
 * their original order. Otherwise a string of later, harmless actions pushes
 * the one line the viewer most needs out of the toasts or the digest.
 */
export function keepAimedAtViewer<T extends { againstViewer: boolean }>(items: readonly T[], max: number): T[] {
  if (max <= 0) return [];
  if (items.length <= max) return [...items];
  const aimed = items.filter((i) => i.againstViewer).slice(-max);
  const room = max - aimed.length;
  const rest = room > 0 ? items.filter((i) => !i.againstViewer).slice(-room) : [];
  const kept = new Set<T>([...aimed, ...rest]);
  return items.filter((i) => kept.has(i));
}

/** One published batch, remembered so a returning player can catch up. */
export interface FeedBatch {
  seq: number;
  events: readonly GameEvent[];
  state: GameState;
  /** Players who were watching when it happened (and saw its toasts). */
  seenBy: ReadonlySet<PlayerId>;
}

export interface AwayDigest {
  items: FeedItem[];
  /**
   * Whether anything listed happened out of the viewer's sight (behind the
   * hot-seat curtain, while this device showed another match). False when
   * they watched it all and the digest only sums up a busy round.
   */
  missed: boolean;
}

/**
 * The other players' actions since `sinceSeq`, as `viewerId` should read
 * them: a catch-up after an absence, or the recap of a turn with many moves.
 * Null when the live toasts already told the viewer enough: fewer than
 * DIGEST_MIN_ITEMS actions, all of which they watched happen.
 */
export function awayDigest(batches: readonly FeedBatch[], map: MapDefinition, viewerId: PlayerId, sinceSeq: number): AwayDigest | null {
  let missed = false;
  const items: FeedItem[] = [];
  for (const b of batches) {
    if (b.seq <= sinceSeq) continue;
    const told = feedItemsFor(b.events, b.state, map, viewerId).filter((i) => !i.self);
    if (told.length && !b.seenBy.has(viewerId)) missed = true;
    items.push(...told);
  }
  if (!items.length) return null;
  return missed || items.length >= DIGEST_MIN_ITEMS ? { items, missed } : null;
}
