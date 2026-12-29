// Non-gameplay UI state (spec §45.3). Never serialized with the game.

import type { BannerId, CardId, CardTarget, MenaceId, MenaceLocation, PlayerAction, PlayerId, RegionId } from "@manors-menaces/rules";

export type Tool = "none" | "route" | "manor" | "upgrade" | "writ" | "warden" | "card";

export type Pick =
  | { kind: "banner"; id: BannerId }
  | { kind: "region"; id: RegionId }
  | { kind: "menace"; id: MenaceId }
  | { kind: "route"; id: string }
  | { kind: "site"; id: string }
  | { kind: "location"; location: MenaceLocation };

/**
 * Card choices made in a dialog rather than on the board. Each is also the
 * name of the dialog that makes it (Dialogs.svelte).
 */
export const CARD_DIALOGS = ["arcane", "resource", "hoard", "player", "transmutation"] as const;
export type CardDialog = (typeof CARD_DIALOGS)[number];

export function isCardDialog(pick: string | null): pick is CardDialog {
  return (CARD_DIALOGS as readonly (string | null)[]).includes(pick);
}

/**
 * `card_confirm` spells out a card's effect before it is played (see
 * CONFIRMED_CARDS); `banner_warning` stops a turn from ending while the
 * Banners could harvest more (BannerWarningDialog); `round_endings`, opened
 * from the round chip, tells how the game ends; `crowns_voice`, opened from
 * the Crown's Voice chip, tells how the Voice scores; `blocked` explains why a
 * tap was refused (`UiState.blocked`).
 */
export type Dialog = null | "market" | "settings" | "writ" | CardDialog | "card_confirm" | "rules" | "save" | "menu" | "banner_warning" | "round_endings" | "crowns_voice" | "blocked";

/** A tap the rules refuse: what the player tried, and why it can't be done. */
export interface BlockedNotice {
  title: string;
  text: string;
  /** Offer the way there: open the Market preselected to afford this action. */
  fix?: PlayerAction;
}

export interface UiState {
  tool: Tool;
  /** Banner selected for (re)assignment. */
  selectedBannerId: BannerId | null;
  /** Menace selected for a Warden move. */
  selectedMenaceId: MenaceId | null;
  /** Banner targeted by a Royal Writ (awaiting bribe choice). */
  writTargetId: BannerId | null;
  /** Card being played and the choices picked so far. */
  cardId: CardId | null;
  cardPicks: Partial<Record<string, unknown>>;
  /** Draft Banner assignment during the Banner Assignment phase. */
  bannerDraft: Record<BannerId, RegionId | null>;
  hoverRegionId: RegionId | null;
  inspect: Pick | null;
  dialog: Dialog;
  /** The action a "Trade to afford" opened the Market for, if any. */
  marketGoal: PlayerAction | null;
  /** What the `blocked` dialog explains. */
  blocked: BlockedNotice | null;
  panel: "players" | "quests" | "log";
  /** Player whose Renown sources are shown. */
  renownOf: PlayerId | null;
  showDebug: boolean;
}

export const ui: UiState = $state({
  tool: "none",
  selectedBannerId: null,
  selectedMenaceId: null,
  writTargetId: null,
  cardId: null,
  cardPicks: {},
  bannerDraft: {},
  hoverRegionId: null,
  inspect: null,
  dialog: null,
  marketGoal: null,
  blocked: null,
  panel: "players",
  renownOf: null,
  showDebug: false,
});

export function resetTool(): void {
  ui.tool = "none";
  ui.selectedBannerId = null;
  ui.selectedMenaceId = null;
  ui.writTargetId = null;
  ui.cardId = null;
  ui.cardPicks = {};
  // A card's dialogs belong to the card being played.
  if (isCardDialog(ui.dialog) || ui.dialog === "card_confirm") ui.dialog = null;
}

export function locationKey(loc: MenaceLocation): string {
  return loc.kind === "region" ? `region:${loc.regionId}` : loc.kind === "route" ? `route:${loc.routeId}` : `site:${loc.siteId}`;
}

// ------------------------------------------------------------------ card target steps

export type TargetField = { field: string; pick: Pick["kind"] | CardDialog };

/**
 * Which picks each card needs, in order: a board piece to click or tap (spec
 * §47.2: not drag) or a dialog. Options always come from enumerateCardTargets.
 */
export const CARD_STEPS: Record<CardTarget["effect"], TargetField[]> = {
  wizard_interference: [
    { field: "bannerId", pick: "banner" },
    { field: "regionId", pick: "region" },
  ],
  knight_errant: [
    { field: "menaceId", pick: "menace" },
    { field: "destination", pick: "location" },
  ],
  druids_blessing: [{ field: "bannerId", pick: "banner" }],
  teleportation_mishap: [
    { field: "menaceIdA", pick: "menace" },
    { field: "menaceIdB", pick: "menace" },
  ],
  bribe_the_troll: [{ field: "destination", pick: "location" }],
  // The dialog picks `receive` too.
  arcane_exchange: [{ field: "give", pick: "arcane" }],
  festival_at_the_inn: [{ field: "choice", pick: "resource" }],
  very_minor_prophecy: [],
  fog_of_confusion: [{ field: "routeId", pick: "route" }],
  dragon_whisperer: [
    { field: "destination", pick: "location" },
    { field: "take", pick: "hoard" },
  ],
  changeling: [{ field: "opponentId", pick: "player" }],
  ragnarok: [],
  fire_bolt: [{ field: "routeId", pick: "route" }],
  dragons_landing: [],
  // The dialog picks `receive` too.
  transmutation_magic: [{ field: "give", pick: "transmutation" }],
  the_plague: [{ field: "siteId", pick: "site" }],
  royal_insurance_policy: [],
  robin_of_the_glade: [{ field: "resource", pick: "resource" }],
  unreliable_bard: [],
  // The card reads "take, then move": the Hoard first, then the Dragon.
  treasure_hunter: [
    { field: "take", pick: "hoard" },
    { field: "destination", pick: "location" },
  ],
  disgrace: [{ field: "opponentId", pick: "player" }],
  siege_engines: [{ field: "siteId", pick: "site" }],
  raiders: [{ field: "siteId", pick: "site" }],
  stolen_glory: [{ field: "opponentId", pick: "player" }],
  siege_fireball: [{ field: "siteId", pick: "site" }],
  sabotage: [{ field: "opponentId", pick: "player" }],
  // The Site, then what pays a toll or surcharge, each asked only when one is due.
  the_dowager: [
    { field: "siteId", pick: "site" },
    { field: "tollPayment", pick: "resource" },
    { field: "extraPayment", pick: "resource" },
  ],
};

/**
 * Cards whose outcome is drastic or easy to misjudge: once every target is
 * picked, a dialog spells out what will happen before the card is played.
 * Siege Fireball's ruin lasts the whole game.
 */
export const CONFIRMED_CARDS: ReadonlySet<CardTarget["effect"]> = new Set(["ragnarok", "dragons_landing", "the_plague", "siege_fireball"]);

export function valueKey(v: unknown): string {
  if (v && typeof v === "object" && "kind" in (v as object)) return locationKey(v as MenaceLocation);
  return String(v);
}

/** Candidates consistent with the picks so far. */
export function remainingTargets(candidates: CardTarget[], picks: Partial<Record<string, unknown>>): CardTarget[] {
  return candidates.filter((c) =>
    Object.entries(picks).every(([field, value]) => valueKey((c as unknown as Record<string, unknown>)[field]) === valueKey(value)),
  );
}
