// Shared client/server protocol types (spec §104) and save-file schema (§63).

import type { GameCommand, GameCommandType, GameEvent, GameState, PlayerId, RngState, RuleError, RulesetConfig } from "@manors-menaces/rules";

// ------------------------------------------------------------------ seats

export type AiLevel = "easy" | "normal" | "hard";

export interface SeatConfig {
  playerId: PlayerId;
  displayName: string;
  kind: "human" | "ai";
  aiLevel?: AiLevel;
  /**
   * Named rival persona of an AI seat (content `RIVALS` id). Flavour only;
   * optional so older saves and online seats without it stay valid.
   */
  rivalId?: string;
  /** Heraldic colour index (0–3). */
  color: number;
}

// ------------------------------------------------------------------ saves (§63)

export const SAVE_SCHEMA_VERSION = 1;

export interface SaveFile {
  schemaVersion: number;
  rulesetVersion: string;
  savedAt: string;
  mapId: string;
  seats: SeatConfig[];
  /** State at game creation, so the command history replays (§62). */
  initialState: GameState;
  state: GameState;
  commandHistory: GameCommand[];
  /**
   * The current player's undoable actions this turn (§32.1), not yet part of
   * `state`. A save restores exactly what was on screen: loading re-applies
   * these on top of `state`, and they can still be undone. Optional, so
   * schema version 1 files without it stay valid.
   */
  pendingCommands?: GameCommand[];
  /** Local computer players' next decision, separate from the rules engine's RNG. */
  aiRngState?: RngState;
}

export function isSaveFile(x: unknown): x is SaveFile {
  const s = x as Partial<SaveFile> | null;
  return (
    !!s &&
    typeof s === "object" &&
    s.schemaVersion === SAVE_SCHEMA_VERSION &&
    typeof s.rulesetVersion === "string" &&
    typeof s.mapId === "string" &&
    Array.isArray(s.seats) &&
    !!s.state &&
    !!s.initialState &&
    Array.isArray(s.commandHistory) &&
    (s.pendingCommands === undefined || Array.isArray(s.pendingCommands)) &&
    (s.aiRngState === undefined ||
      (Array.isArray(s.aiRngState) &&
        s.aiRngState.length === 4 &&
        s.aiRngState.every((n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff) &&
        s.aiRngState.some((n) => n !== 0)))
  );
}

// ------------------------------------------------------------------ online API

/**
 * POST /api/guest { displayName, inviteCode? }. An invite-only server wants
 * an invite: the browser's (from accepting an invite link on the server's
 * own site) or, from the apps, `inviteCode`.
 */
export interface GuestSessionResponse {
  token: string;
  userId: string;
  displayName: string;
}

export interface CreateMatchRequest {
  displayName: string;
  /** Total seats including the creator (2–4). */
  seatCount: number;
  rulesetName: "mvp" | "standard" | "async";
  /**
   * Renown needed to win: one of the rules' `targetRenownChoices(rulesetName,
   * seatCount)`. Absent: the rules' default (spec §7).
   */
  targetRenown?: number;
  /** Deal Sealed Charges, hidden personal goals (spec §27A). Absent: off. */
  sealedCharges?: boolean;
  /** Seats filled by server-side AI. */
  aiSeats?: { displayName: string; level: AiLevel }[];
}

export interface CreateMatchResponse {
  matchId: string;
  inviteCode: string;
  seat: number;
}

export interface JoinMatchRequest {
  inviteCode: string;
  displayName: string;
}

export interface JoinMatchResponse {
  matchId: string;
  seat: number;
}

export interface MatchSeatInfo {
  seat: number;
  playerId: PlayerId;
  displayName: string;
  kind: "human" | "ai" | "open";
  connected: boolean;
}

export type MatchStatus = "lobby" | "playing" | "finished";

export interface MatchView {
  matchId: string;
  status: MatchStatus;
  inviteCode: string;
  mapId: string;
  ruleset: RulesetConfig;
  seats: MatchSeatInfo[];
  /** The authenticated viewer's player id, if seated. */
  youAre: PlayerId | null;
  revision: number;
  /** Redacted for the viewer (§105); null while in the lobby. */
  state: GameState | null;
}

export interface SubmitCommandsRequest {
  matchId: string;
  expectedRevision: number;
  commands: GameCommand[];
}

export interface SubmitCommandsResponse {
  accepted: boolean;
  revision: number;
  events: GameEvent[];
  state?: GameState;
  error?: RuleError;
}

/** The events one committed command produced, as a given player may see them (§105). */
export interface HistoryEntry {
  /** The match revision this command brought the match to. */
  revision: number;
  events: GameEvent[];
}

/**
 * GET /api/matches/:id/history: the match and the events of every command
 * committed so far, for rebuilding the Chronicle when a player (re)opens it.
 */
export interface MatchHistoryResponse {
  match: MatchView;
  /** One entry per committed command, oldest first, up to `match.revision`. */
  entries: HistoryEntry[];
  /** False if the server could not replay the whole history; the entries then stop early. */
  complete: boolean;
}

/**
 * Machine-readable reasons on HTTP error bodies. Older servers send only
 * `error`, so clients must also handle a missing `code`, and treat a code
 * they do not recognise (added by a newer server) as a generic error.
 * - INVALID_SESSION (401): the token is missing or unknown; start a new session.
 * - COMMAND_ID_CONFLICT (409): a command id was already used for a different command.
 * - DUPLICATE_COMMAND_ID (400): one batch repeats a command id.
 * - INVITE_REQUIRED (403): the server is invite-only and this device has not
 *   accepted an invite (or its invite was revoked); ask for an invite code.
 * - INVITE_INVALID (403): the invite code is unknown, revoked, expired or
 *   already used on as many devices as it allows.
 * - GIVEAWAY_OFF (404): the server gives no invites away (GIVEAWAY_INVITE is
 *   unset, or the server is open to everyone).
 * - GIVEAWAY_ORIGIN (403): the giveaway may only be called from its own
 *   website (the configured GIVEAWAY_ORIGIN).
 * - GIVEAWAY_EMPTY (410): the giveaway's sponsor invite is unknown, revoked
 *   or has made all the invites it may.
 * - GIVEAWAY_LIMIT (429): this address's network (an IPv6 /64) already
 *   received a giveaway invite in the last 24 hours.
 * - GIVEAWAY_KEY (403): the giveaway asks for a puzzle key (the GIVEAWAY_KEY
 *   setting) and this claim's key is missing or wrong.
 * - GIVEAWAY_TRIES (429): this address's network, or everyone together, sent
 *   too many wrong giveaway keys in the last 24 hours; try again tomorrow.
 */
export type ApiErrorCode =
  | "INVALID_SESSION"
  | "COMMAND_ID_CONFLICT"
  | "DUPLICATE_COMMAND_ID"
  | "INVITE_REQUIRED"
  | "INVITE_INVALID"
  | "GIVEAWAY_OFF"
  | "GIVEAWAY_ORIGIN"
  | "GIVEAWAY_EMPTY"
  | "GIVEAWAY_LIMIT"
  | "GIVEAWAY_KEY"
  | "GIVEAWAY_TRIES";

/**
 * Body of every non-2xx HTTP response this server sends. A proxy in front of
 * it can answer with a body of its own, so clients must not assume JSON.
 */
export interface ApiErrorBody {
  error: string;
  code?: ApiErrorCode;
}

/** Why a player hears about a match they may not have open (spec §85). */
export type NoticeKind = "your_turn" | "match_over" | "quest_claimed";

/**
 * Whether a notice may also go out by turn email. Turn emails were agreed as
 * turn emails, so Quest claims stay on the open app and Web Push (spec §85
 * lists them without naming email); widen this if the operator wants them mailed.
 */
export function emailableNotice(kind: NoticeKind): boolean {
  return kind !== "quest_claimed";
}

/**
 * A notice for one player: over their WebSocket while the app is open
 * anywhere, else as a Web Push message. Worded by the server, since the push
 * service's notification shows it as is.
 */
export interface MatchNotice {
  matchId: string;
  kind: NoticeKind;
  title: string;
  body: string;
  /** The match revision the notice is about, so a client can tell a new turn from one it already announced. */
  revision: number;
}

/**
 * How a WebSocket connection is used (`/api/ws?mode=`). The Android app keeps
 * a "background" connection while it is closed: it gets notices, but it does
 * not make its player look online and is pinged only every few minutes.
 */
export type SocketMode = "app" | "background";

/** POST /api/push/subscribe: a browser's PushSubscription, as `toJSON()` gives it. */
export interface PushSubscriptionRequest {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/**
 * GET /api/email, and the answer to POST /api/email ({ address }) and
 * POST /api/email/remove: where this guest's turn emails go. `available` is
 * false when the server has no way to send mail; `confirmed` stays false
 * until the owner opens the link the server emailed.
 */
export interface EmailSettings {
  available: boolean;
  address: string | null;
  confirmed: boolean;
}

/** An invite a player made for someone else to join an invite-only server. */
export interface FriendInvite {
  id: string;
  /** Who it is for. */
  name: string;
  /** The secret in its link, `<server>/invite/<code>`, which the apps also accept on its own. */
  code: string;
  /** Devices that have accepted it. */
  devices: number;
  /** Devices it admits in all; null for any number. */
  maxDevices: number | null;
  createdAt: string;
  /** The server's operator withdrew it: its devices no longer get in. */
  revoked: boolean;
}

/** POST /api/invites/accept: the invite admitted this guest, who now goes by its name. */
export interface InviteAcceptResponse {
  ok: true;
  displayName: string;
}

/**
 * GET /api/invites, and the answer to POST /api/invites ({ name }) and
 * POST /api/invites/withdraw ({ id }): the invites this player made. On an
 * invite-only server every invited person may make up to `quota` invites,
 * shared by all their devices; an unused one can be withdrawn to free its
 * place. `available` is false when the server is open to everyone.
 * POST /api/invites/accept ({ code }) admits this guest session (and, in a
 * browser on the server's own site, this browser) through an invite, and
 * answers with an InviteAcceptResponse.
 */
export interface InviteSettings {
  available: boolean;
  quota: number;
  /** Oldest first. */
  invites: FriendInvite[];
}

/**
 * POST /api/giveaway's body. `name` goes on the minted invite (the server
 * cleans it; nothing usable becomes "Prize winner"). `key` answers the
 * website's puzzle when the giveaway asks for one (GIVEAWAY_KEY): the site
 * computes the key of what the player did, and only the key of the right
 * answer lives on the server. A missing or wrong key fails 403 GIVEAWAY_KEY;
 * five wrong keys in 24 hours from a network (200 from everyone) fail 429
 * GIVEAWAY_TRIES.
 */
export interface GiveawayRequest {
  name?: string;
  /** 4 to 64 of letters, digits, - and _; checked only when the server sets GIVEAWAY_KEY. */
  key?: string;
}

/**
 * POST /api/giveaway (GiveawayRequest): on an invite-only server with a
 * giveaway (GIVEAWAY_INVITE), mints a personal invite for a prize winner of
 * the operator's website game. `url` is the whole invite link to hand the
 * winner, `code` its invite code, and `name` the name on the invite (the
 * caller's, cleaned, or "Prize winner" when it gave none). When the giveaway
 * is configured with a puzzle key the claim must carry it as `key`.
 */
export interface GiveawayResponse {
  url: string;
  code: string;
  name: string;
}

/** Server → client push messages over WebSocket. */
export type ServerMessage =
  | { type: "hello"; userId: string }
  | { type: "match_update"; match: MatchView; events: GameEvent[] }
  /** The match was deleted under its members (its lobby's creator left); stop showing it. */
  | { type: "match_deleted"; matchId: string }
  | { type: "notice"; notice: MatchNotice }
  /**
   * Background connections only: the turns waiting for this player, sent once
   * on connecting, and how often this connection gets a keepalive.
   */
  | { type: "pending_notices"; notices: MatchNotice[]; keepaliveMs: number }
  /** Background connections only: sent with each ping, which the Android app cannot see itself. */
  | { type: "keepalive" }
  | { type: "error"; message: string };

/**
 * Client → server WebSocket messages. A subscribe answers with one
 * match_update; with `since` (the revision the client already shows) that
 * update carries the events after it, so a reconnecting client catches up.
 */
export type ClientMessage = { type: "subscribe"; matchId: string; since?: number } | { type: "unsubscribe"; matchId: string } | { type: "ping" };

// ------------------------------------------------------------------ runtime guards

/** Every command a client may send, keyed by type so the compiler flags a command type left out. */
const COMMAND_TYPE_KEYS: Record<GameCommandType, true> = {
  place_initial_manor: true,
  place_initial_route: true,
  assign_initial_banners: true,
  build_route: true,
  build_manor: true,
  upgrade_holding: true,
  buy_card: true,
  play_card: true,
  trade: true,
  issue_royal_writ: true,
  hire_warden: true,
  claim_quest: true,
  answer_levy: true,
  recommission_charge: true,
  end_main_phase: true,
  assign_banners: true,
  discard_cards: true,
  end_turn: true,
  react: true,
  pass_reaction: true,
  resolve_prophecy: true,
  choose_charge: true,
};
const COMMAND_TYPES: ReadonlySet<string> = new Set(Object.keys(COMMAND_TYPE_KEYS));

/**
 * Structural check for commands arriving from untrusted clients (spec §72).
 * The rules engine performs full legality checks; this only guarantees the
 * envelope and rejects oversized payloads.
 */
export function isWellFormedCommand(x: unknown): x is GameCommand {
  if (!x || typeof x !== "object" || Array.isArray(x)) return false;
  const c = x as Record<string, unknown>;
  if (typeof c.type !== "string" || !COMMAND_TYPES.has(c.type)) return false;
  if (typeof c.commandId !== "string" || c.commandId.length > 100) return false;
  if (typeof c.matchId !== "string" || typeof c.playerId !== "string") return false;
  return JSON.stringify(c).length < 8_000;
}

export function isSubmitCommandsRequest(x: unknown): x is SubmitCommandsRequest {
  if (!x || typeof x !== "object") return false;
  const r = x as Record<string, unknown>;
  return (
    typeof r.matchId === "string" &&
    typeof r.expectedRevision === "number" &&
    Array.isArray(r.commands) &&
    r.commands.length > 0 &&
    r.commands.length <= 50 &&
    r.commands.every(isWellFormedCommand)
  );
}
