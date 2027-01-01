// Client-side game session (spec §45). Holds the authoritative state, a draft
// of undoable actions (§32.1), UI-facing log/feedback, AI scheduling and the
// hot-seat privacy curtain. Rules decisions are delegated to the engine.

import { SAVE_SCHEMA_VERSION, type SaveFile, type SeatConfig } from "@manors-menaces/protocol";
import {
  RULESET_VERSION,
  UNDO_SAFE_COMMANDS,
  type CommandIntent,
  type GameCommand,
  type GameEvent,
  type GameState,
  type PlayerId,
  type RngState,
  type RulesEngine,
  type RulesetConfig,
} from "@manors-menaces/rules";
import { playForEvents, play } from "../audio/sfx.js";
import { hasKey, t } from "../i18n.js";
import { platform } from "../platform/adapter.js";
import { animationScale, settings } from "../stores/settings.svelte.js";
import { AiClient } from "./aiClient.js";
import { currentActor } from "./actor.js";
import { aiPaceDelayMs, aiStepPace, endsFastForward, resolveAiStep, type AiStep } from "./aiStep.js";
import { mapIdForNewGame } from "@manors-menaces/content";
import { engineFor, mapFor } from "./engine.js";
import { EventBus } from "./eventBus.js";
import { formatEvents, infoEntry, noticeEntry, openingLog, rebuildLog, type LogEntry } from "./log.js";
import type { PlayNotice } from "./plays.js";
import { initialView, nextView, privacyMode, revealView, type PrivacyMode, type PrivacyView } from "./privacy.js";
import { autosavesToPrune, describeSave, exportFileName, manualSaveId, newAutosaveId, replayPending, resumeAiRng, saveLabel } from "./saves.js";
import { recordGame } from "./telemetry.js";
import { devlog } from "../devlog.js";

/** One batch of engine events, published once on `GameSession.events`. */
export interface SessionEvents {
  events: GameEvent[];
  state: GameState;
  /** A buffered local action, shown before it is submitted (it may be undone). */
  provisional: boolean;
  /**
   * The batch was sent by this client for one of its human seats. Only its
   * buffered commands were published before, provisionally; the locking
   * command that ended it was not, so subscribers must still show it.
   */
  own: boolean;
}

/** Transport for submitting command batches (local engine or online server). */
export interface Transport {
  readonly kind: "local" | "online";
  submit(
    commands: GameCommand[],
    expectedRevision: number,
  ): Promise<{ ok: true; state: GameState; events: GameEvent[] } | { ok: false; code: string; state?: GameState }>;
  close?(): void;
}

/** Which board a new game is played on. */
export type BoardChoice =
  /** A layout drawn from the game's seed, on this island or, without one, a random island (New Game). */
  | { kind: "drawn"; islandId?: string }
  /** Exactly this map (the tutorial, tests). */
  | { kind: "fixed"; mapId: string };

export interface NewGameOptions {
  seats: SeatConfig[];
  ruleset: RulesetConfig;
  seed?: string;
  /** The Greenvale as published when absent. */
  board?: BoardChoice;
  matchId?: string;
  /** Keep an autosave of this match (default true; the tutorial opts out). */
  autosave?: boolean;
}

/** The map a new game is played on; a drawn board comes from the seed, so the seed reproduces it. */
function boardMapId(board: BoardChoice | undefined, seed: string): string {
  if (!board) return mapFor().id;
  return board.kind === "fixed" ? board.mapId : mapIdForNewGame(seed, board.islandId);
}

/** Coalesces bursts of changes (an AI turn, several builds) into one write. */
const AUTOSAVE_DELAY_MS = 250;
let commandSeq = 0;

/** How long a stuck AI seat waits before trying again (as on the server). */
const AI_STUCK_RETRY_MS = 5000;
/** How long an AI fallback notice stays up at least, so players can read it. */
const AI_NOTICE_MIN_MS = 4000;

// Components import currentActor from here; it lives in pure actor.js.
export { currentActor } from "./actor.js";

export class GameSession {
  readonly engine: RulesEngine;
  readonly mapId: string;
  /** How New Game chose this board, for "Play again"; not saved, so absent after a reload. */
  readonly board: BoardChoice | undefined;
  /** Online, updated when the server reports changed seats (a takeover). */
  seats: SeatConfig[];
  readonly initialState: GameState;
  readonly transport: Transport;

  // Game state is immutable plain data (§106): the engine returns a new
  // object for every change and nothing here mutates one in place. `$state.raw`
  // tracks reassignment only, so selectors and the AI read plain objects
  // instead of deep proxies (15 to 130 times faster) and the state can be
  // posted to the AI worker as is. Always replace these, never mutate them.
  authoritative: GameState = $state.raw() as GameState;
  draft: GameState = $state.raw() as GameState;
  buffered: GameCommand[] = $state.raw([]);
  log: LogEntry[] = $state.raw([]);
  error: string | null = $state(null);
  busy = $state(false);
  /** This client's own batch is being submitted; shown while it is in flight. */
  sending = $state(false);
  /** Online: the match socket is down and reconnecting (a status, not an error). */
  reconnecting = $state(false);
  /** Player whose private information (hand) the UI shows; see privacy.ts. */
  viewerId: PlayerId | null = $state(null);
  /** Hot-seat: waiting for this player to take the device. */
  curtainFor: PlayerId | null = $state(null);
  /** Online: which seats currently have a live connection. */
  presence: Record<PlayerId, boolean> = $state.raw({});
  /** Online: this client's seat. */
  readonly onlinePlayerId: PlayerId | null;
  /** Online: the cards others played since this device last showed the match, to read first (PlayQueue). */
  readonly missedPlays: readonly PlayNotice[];
  /** The last autosave failed (e.g. storage blocked); the UI offers Export instead. */
  autosaveFailed = $state(false);
  /** Replay mode (spec §62): the session only ever shows states, never acts. */
  readonly readonlyMode: boolean;
  /** Fast-forward computer turns ("Skip to my turn"). Cleared when a human seat's own turn starts. */
  fastForwardAi = $state(false);

  private commandHistory: GameCommand[] = [];
  private readonly audioPlayerIds: readonly PlayerId[];
  private undoStack: { state: GameState; logIds: number[] }[] = [];
  private aiTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly ai = new AiClient();
  /** The AI RNG, carried from one decision to the next (§30). */
  private aiRngState: RngState;
  /** An AI decision is being made or paced; at most one runs at a time. */
  private aiInFlight = false;
  /** The last AI problem reported, so repeats in the same turn stay quiet. */
  private aiProblemKey = "";
  /** The AI problem shown as `error`, if any (the Chronicle keeps the record). */
  private aiNotice: { text: string; stuck: boolean; shownAt: number } | null = null;
  /** Reasons for computer players to wait before their next move (see holdAi). */
  private readonly aiHolds = new Set<() => boolean>();
  /** Wakes a computer player waiting on a hold, to check again. */
  private aiWake: (() => void) | null = null;
  /** Wakes a computer player waiting out its pacing beat (see setFastForwardAi). */
  private aiBeatWake: (() => void) | null = null;
  private destroyed = false;
  /** Every batch of events, for animation and feedback layers. */
  readonly events = new EventBus<SessionEvents>();
  private readonly autosaveEnabled: boolean;
  /** This line of play's autosave row (see saves.ts). */
  private readonly autosaveSlot: string;
  private autosaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Autosave writes run one after another, so an older snapshot never lands last. */
  private autosaveQueue: Promise<void> = Promise.resolve();
  private autosavesPruned = false;

  constructor(opts: {
    mapId: string;
    board?: BoardChoice;
    seats: SeatConfig[];
    initialState: GameState;
    state: GameState;
    history?: GameCommand[];
    aiRngState?: RngState;
    /** The Chronicle so far, e.g. rebuilt from a save's history. */
    log?: LogEntry[];
    /** Undoable actions of the turn in progress, from a save (see SaveFile). */
    pending?: GameCommand[];
    transport?: Transport;
    onlinePlayerId?: PlayerId | null;
    missedPlays?: readonly PlayNotice[];
    autosave?: boolean;
    /** Keep writing this autosave slot (resuming it); default: a new slot. */
    autosaveSlot?: string;
    /** Opened from a stored save: nothing to autosave until play changes it. */
    fromSave?: boolean;
    /** A read-only replay of a finished match: no writes, no AI, no turn flow. */
    readonlyMode?: boolean;
  }) {
    this.engine = engineFor(opts.mapId);
    this.mapId = opts.mapId;
    this.board = opts.board;
    this.seats = opts.seats;
    this.initialState = opts.initialState;
    this.commandHistory = [...(opts.history ?? [])];
    this.onlinePlayerId = opts.onlinePlayerId ?? null;
    this.missedPlays = opts.missedPlays ?? [];
    this.transport = opts.transport ?? this.localTransport();
    // A shared-device victory belongs to any human seat; online, only to this client's seat.
    const audioSeats =
      this.transport.kind === "online" ? this.seats.filter((s) => s.playerId === this.onlinePlayerId) : this.seats.filter((s) => s.kind === "human");
    this.audioPlayerIds = audioSeats.map((s) => s.playerId);
    this.readonlyMode = opts.readonlyMode ?? false;
    this.autosaveEnabled = !this.readonlyMode && this.transport.kind === "local" && opts.autosave !== false;
    this.autosaveSlot = opts.autosaveSlot ?? newAutosaveId(opts.state.matchId);
    this.authoritative = opts.state;
    this.draft = opts.state;
    this.log = (opts.log ?? []).slice(-300);
    for (const step of replayPending(this.engine, opts.state, opts.pending ?? [])) {
      this.undoStack.push({ state: step.before, logIds: this.appendLog(step.events, step.after, true) });
      // `buffered` is $state.raw: replace it, never mutate it.
      this.buffered = [...this.buffered, step.command];
      this.draft = step.after;
    }
    this.aiRngState = resumeAiRng(opts);
    this.viewerId = this.onlinePlayerId ?? initialView(this.privacyMode(), this.firstHuman()).viewerId;
    // A replay is a neutral spectator: it shows no seat's private view.
    if (this.readonlyMode) this.viewerId = null;
    this.afterStateChange([]);
    // Writing an unchanged save back would let merely opening an older
    // position replace newer progress; the first change writes it instead.
    if (opts.fromSave) this.cancelScheduledAutosave();
  }

  static create(opts: NewGameOptions): GameSession {
    const seed = opts.seed ?? `${Date.now().toString(36)}-${Math.floor(performance.now() * 1000).toString(36)}`;
    const mapId = boardMapId(opts.board, seed);
    const engine = engineFor(mapId);
    const initialState = engine.createGame({
      matchId: opts.matchId ?? `local-${seed}`,
      seed,
      rulesetVersion: RULESET_VERSION,
      ruleset: opts.ruleset,
      players: opts.seats.map((s) => ({ id: s.playerId, displayName: s.displayName })),
    });
    return new GameSession({
      mapId,
      ...(opts.board ? { board: opts.board } : {}),
      seats: opts.seats,
      initialState,
      state: initialState,
      log: openingLog(initialState, mapFor(mapId)),
      ...(opts.autosave === false ? { autosave: false } : {}),
    });
  }

  /**
   * Open a stored save. Pass `autosaveSlot` when resuming an autosave so play
   * continues in that row; otherwise the game autosaves to a new row.
   */
  static fromSave(save: SaveFile, opts: { autosave?: boolean; autosaveSlot?: string } = {}): GameSession {
    // The Chronicle is not saved; rebuild it from the history. It goes in
    // before the replayed pending actions so entry ids stay in log order.
    const { entries } = rebuildLog(engineFor(save.mapId), mapFor(save.mapId), save.initialState, save.commandHistory, save.state);
    return new GameSession({
      mapId: save.mapId,
      seats: save.seats,
      initialState: save.initialState,
      state: save.state,
      history: save.commandHistory,
      ...(save.aiRngState ? { aiRngState: save.aiRngState } : {}),
      log: entries,
      pending: save.pendingCommands ?? [],
      fromSave: true,
      ...opts,
    });
  }

  get map() {
    return mapFor(this.mapId);
  }

  get ctx() {
    return this.engine.ctx;
  }

  seat(playerId: PlayerId | null | undefined): SeatConfig | undefined {
    return this.seats.find((s) => s.playerId === playerId);
  }

  isHuman(playerId: PlayerId | null | undefined): boolean {
    return this.seat(playerId)?.kind === "human";
  }

  private firstHuman(): PlayerId | null {
    return this.seats.find((s) => s.kind === "human")?.playerId ?? null;
  }

  /**
   * Local games only: read each time, as the curtain setting can change
   * mid-game. Public for the PlayQueue, which tells hot-seat humans apart.
   */
  privacyMode(): PrivacyMode {
    return privacyMode(this.seats.filter((s) => s.kind === "human").length, settings.privacyCurtain);
  }

  private setView(view: PrivacyView): void {
    this.viewerId = view.viewerId;
    this.curtainFor = view.curtainFor;
  }

  /** The player this client may act for right now, if any. */
  get localActor(): PlayerId | null {
    const actor = currentActor(this.draft);
    if (!actor) return null;
    if (this.transport.kind === "online") return actor === this.onlinePlayerId ? actor : null;
    if (!this.isHuman(actor) || this.curtainFor) return null;
    return actor;
  }

  // ------------------------------------------------------------------ actions

  /** Perform an action for the local actor. Returns false if rejected. */
  async perform(intent: CommandIntent): Promise<boolean> {
    const actor = this.localActor;
    if (!actor || this.busy || this.readonlyMode) return false;
    const command = this.envelope(actor, intent);
    this.sending = true;
    try {
      if (this.transport.kind === "online" && !UNDO_SAFE_COMMANDS.has(command.type)) {
        // Online, the draft is a redacted view (§105): it cannot know whether a
        // hidden hand opens a reaction window, what a draw yields, or what the
        // deck holds for a Prophecy. The server is authoritative (§59), so
        // locking commands go straight to it and the draft waits for its answer.
        devlog("command", command.type, { command, deferredToServer: true });
        this.error = null;
        return await this.flush([...this.buffered, command]);
      }
      const r = this.engine.applyCommand(this.draft, command);
      devlog("command", command.type, { command, accepted: r.accepted, error: r.error });
      if (!r.accepted || !r.newState) {
        this.showError(r.error?.code ?? "INVALID_COMMAND");
        return false;
      }
      devlog("event", `${r.events.length} events`, r.events);
      this.error = null;
      const actorChanged = currentActor(r.newState) !== actor;
      if (UNDO_SAFE_COMMANDS.has(command.type) && !actorChanged) {
        // Buffered locally (§32.1): show it now, provisionally, so it can be undone.
        const logIds = this.appendLog(r.events, r.newState, true);
        playForEvents(r.events, this.audioPlayerIds);
        this.undoStack.push({ state: this.draft, logIds });
        this.buffered = [...this.buffered, command];
        this.draft = r.newState;
        this.events.emit({ events: r.events, state: r.newState, provisional: true, own: true });
        this.scheduleAutosave();
        return true;
      }
      // Locking commands are logged from the authoritative result.
      this.draft = r.newState;
      return await this.flush([...this.buffered, command]);
    } finally {
      this.sending = false;
    }
  }

  get canUndo(): boolean {
    // `buffered` is reactive and mirrors the undo stack one-to-one.
    return this.buffered.length > 0 && !this.busy;
  }

  /** Why Undo is unavailable right now, for the explanation dialog; null when it can undo. */
  get undoBlockedReason(): "busy" | "empty" | null {
    if (this.canUndo) return null;
    return this.busy ? "busy" : "empty";
  }

  undo(): void {
    // While a batch is in flight the undo stack is about to be replaced by the
    // server's answer; popping now would only be undone a moment later.
    if (this.busy) return;
    const last = this.undoStack.pop();
    if (!last) return;
    this.draft = last.state;
    this.buffered = this.buffered.slice(0, -1);
    const drop = new Set(last.logIds);
    this.log = this.log.filter((e) => !drop.has(e.id));
    this.error = null;
    this.scheduleAutosave();
  }

  private inFlight = 0;

  /** Submits the batch; resolves to whether the server accepted it. */
  private async flush(batch: GameCommand[], aiRngState?: RngState): Promise<boolean> {
    this.busy = true;
    this.inFlight = batch.length;
    const base = this.authoritative.revision;
    try {
      let res = await this.transport.submit(batch, base);
      // A network failure (or a 500 from a server that died mid-commit) may
      // hide a committed batch: retry the same command ids, which the server
      // treats idempotently (§60), before giving up. A 429 asks for a longer
      // pause. Only then is the failure shown.
      for (let attempt = 1; attempt <= 3 && !this.destroyed; attempt++) {
        if (res.ok || (res.code !== "NETWORK" && res.code !== "RATE_LIMITED")) break;
        const pause = res.code === "RATE_LIMITED" ? 3_000 * attempt : 800 * attempt;
        await new Promise((r) => setTimeout(r, pause));
        res = await this.transport.submit(batch, base);
      }
      devlog("network", `submitted ${batch.length} command(s) via ${this.transport.kind}`, res.ok ? { revision: res.state.revision } : res);
      this.log = this.log.filter((e) => !e.provisional);
      if (!res.ok) {
        this.showError(res.code);
        // Reconcile: drop the draft and return to the authoritative state (§60).
        if (res.state && res.state.revision >= this.authoritative.revision) this.authoritative = res.state;
        this.draft = this.authoritative;
        this.buffered = [];
        this.undoStack = [];
        return false;
      }
      if (this.transport.kind === "local") {
        this.commandHistory.push(...batch);
        // A save during thinking or pacing still represents the previous turn.
        if (aiRngState) this.aiRngState = aiRngState;
      }
      this.appendLog(res.events, res.state);
      playForEvents(res.events, this.audioPlayerIds);
      // A WebSocket push may already have delivered a newer state (e.g. an AI
      // seat acted right after our batch); never go backwards.
      if (res.state.revision >= this.authoritative.revision) this.authoritative = res.state;
      this.draft = this.authoritative;
      this.buffered = [];
      this.undoStack = [];
      const own = this.transport.kind === "online" || this.isHuman(batch[0]?.playerId);
      this.events.emit({ events: res.events, state: res.state, provisional: false, own });
      this.afterStateChange(res.events);
      return true;
    } finally {
      this.busy = false;
      this.inFlight = 0;
    }
  }

  /**
   * Online: the match socket's status. A lost connection is a status, not a
   * verdict — once the socket is back, its "check your connection" message
   * comes down; a real refusal stays.
   */
  onSocketStatus(connected: boolean): void {
    this.reconnecting = !connected;
    if (connected && this.error === t("error.NETWORK")) this.error = null;
  }

  /**
   * Online: the match's seats changed (a player left and the computer took
   * the seat over). Says so once in the Chronicle when a human seat becomes
   * a computer player.
   */
  receiveSeats(seats: SeatConfig[]): void {
    for (const s of seats) {
      const before = this.seats.find((x) => x.playerId === s.playerId);
      if (before && before.kind === "human" && s.kind === "ai") {
        this.log = [...this.log, infoEntry(t("log.seat_ai_takeover", { name: s.displayName }), s.playerId)].slice(-300);
      }
    }
    this.seats = seats;
  }

  /** Online: a server push with new state from another player's action. */
  receiveRemote(state: GameState, events: GameEvent[]): void {
    if (state.revision <= this.authoritative.revision) return;
    // The echo of our own in-flight batch: its events are logged when the
    // HTTP response arrives, so only adopt the state here.
    const ownEcho = this.inFlight > 0 && state.revision === this.authoritative.revision + this.inFlight;
    this.authoritative = state;
    if (!this.busy) {
      this.draft = state;
      this.buffered = [];
      this.undoStack = [];
      this.log = this.log.filter((e) => !e.provisional);
    }
    if (!ownEcho) {
      this.appendLog(events, state);
      playForEvents(events, this.audioPlayerIds);
      this.events.emit({ events, state, provisional: false, own: false });
    }
    this.afterStateChange(events);
  }

  private envelope(playerId: PlayerId, intent: CommandIntent): GameCommand {
    return { ...intent, commandId: `${playerId}-${Date.now().toString(36)}-${++commandSeq}`, matchId: this.draft.matchId, playerId } as GameCommand;
  }

  private showError(code: string): void {
    // Codes from the server (HTTP_<status> and friends) have no catalog entry
    // of their own; they fall back to a generic rejection that names the code.
    const key = `error.${code}`;
    this.error = t(hasKey(key) ? key : "error.SERVER_REJECTED", { limit: this.draft.ruleset.handLimit, code });
    play("error");
  }

  /** Append formatted events; returns the ids of the new entries. */
  private appendLog(events: GameEvent[], state: GameState, provisional = false): number[] {
    const entries = formatEvents(events, state, this.map).map((e) => (provisional ? { ...e, provisional } : e));
    if (entries.length) this.log = [...this.log, ...entries].slice(-300);
    return entries.map((e) => e.id);
  }

  // ------------------------------------------------------------------ turn flow

  private afterStateChange(events: GameEvent[]): void {
    if (this.destroyed || this.readonlyMode) return;
    const state = this.authoritative;
    const actor = currentActor(state);
    if (this.transport.kind === "local") {
      // A game that ends here has nothing to continue: drop its autosave so
      // Continue never reopens a Victory screen. A finished save opened from
      // the Load list is left alone, so its results can be viewed again.
      if (events.some((e) => e.type === "game_won")) this.discardAutosave();
      else if (state.status !== "finished") this.scheduleAutosave();
      if (events.some((e) => e.type === "game_won")) {
        recordGame(this.ctx, state, Object.fromEntries(this.seats.map((s) => [s.playerId, s.kind])));
      }
      // Hot-seat privacy curtain between different humans (§56.1).
      const view = { viewerId: this.viewerId, curtainFor: this.curtainFor };
      this.setView(nextView(this.privacyMode(), view, actor, this.isHuman(actor), state.activePlayerId));
      // Fast-forward lasts until a human seat's own turn starts. A reaction
      // or another decision in the middle of a rival's turn emits no
      // turn_started, so it does not end the skipping early.
      if (endsFastForward(events, (id) => this.isHuman(id))) this.fastForwardAi = false;
      if (actor && !this.isHuman(actor)) this.scheduleAi();
      else if (actor) this.expireAiNotice();
    } else if (events.some((e) => e.type === "turn_started" && e.playerId === this.onlinePlayerId)) {
      void platform.notify(t("app.title"), t("log.turn", { name: state.players[this.onlinePlayerId ?? ""]?.displayName ?? "" }));
    }
  }

  revealForCurtain(): void {
    this.setView(revealView({ viewerId: this.viewerId, curtainFor: this.curtainFor }));
  }

  /**
   * Fast-forward computer turns on or off. Enabling wakes a step that is
   * waiting out its pacing beat; the hold for a played card waiting on the
   * viewer's OK (aiWake) is deliberately left alone, so the card is still
   * seen before play continues.
   */
  setFastForwardAi(on: boolean): void {
    this.fastForwardAi = on;
    if (on && this.aiBeatWake) {
      const wake = this.aiBeatWake;
      this.aiBeatWake = null;
      wake();
    }
  }

  private scheduleAi(delayMs = 0): void {
    if (this.aiTimer || this.aiInFlight) return;
    // Deferred so the batch that led here has fully settled (busy is clear).
    this.aiTimer = setTimeout(() => {
      this.aiTimer = null;
      void this.runAiStep();
    }, delayMs);
  }

  private async runAiStep(): Promise<void> {
    if (this.destroyed || this.busy || this.aiInFlight) return;
    const state = this.authoritative;
    const actor = currentActor(state);
    if (!actor || this.isHuman(actor)) return;
    this.aiInFlight = true;
    let step: (AiStep & { rngState: RngState }) | null;
    try {
      step = await this.prepareAiStep(state, actor);
    } finally {
      this.aiInFlight = false;
    }
    if (this.destroyed) return;
    // The game moved on while the AI was thinking (e.g. a debug command).
    if (this.authoritative !== state || this.busy) return this.scheduleAi();
    if (!step) return this.scheduleAi(AI_STUCK_RETRY_MS);
    if (!step.fellBack || this.aiNotice?.stuck) this.expireAiNotice();
    this.draft = step.newState;
    await this.flush([step.command], step.rngState);
  }

  /**
   * Decide off the UI thread, then hold the move for the beat it deserves:
   * steps that change nothing visible go straight through, visible ones wait
   * (counting the time spent thinking) so players can follow them. Null if
   * the seat is stuck or the game moved on meanwhile.
   */
  private async prepareAiStep(state: GameState, actor: PlayerId): Promise<(AiStep & { rngState: RngState }) | null> {
    let rngState = this.aiRngState;
    const seat = this.seat(actor);
    const level = seat?.aiLevel ?? "normal";
    const started = performance.now();
    let intent: CommandIntent | null = null;
    let failure: unknown = null;
    try {
      const decision = await this.ai.choose({ mapId: this.mapId, state, playerId: actor, level, rivalId: seat?.rivalId, rngState });
      rngState = decision.rngState;
      intent = decision.intent;
    } catch (err) {
      failure = err;
    }
    if (this.destroyed || this.authoritative !== state) return null;

    // Never let a failed or bad AI choice stall the game: fall back to the
    // same progression moves as the server, and say so.
    const step = resolveAiStep(this.engine, state, actor, intent, (i) => this.envelope(actor, i));
    if (!step || step.fellBack) this.reportAiProblem(state, actor, step, failure ?? intent);
    if (!step) return null;
    devlog("ai", `${seat?.displayName ?? actor} (${level}) chose ${step.command.type}`, step.command);

    // The beat is interruptible: setFastForwardAi(true) wakes it early. The
    // hold below is not: a played card must still be seen.
    const wait = this.fastForwardAi ? 0 : aiPaceDelayMs(aiStepPace(step), animationScale()) - (performance.now() - started);
    if (wait > 0) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          this.aiBeatWake = null;
          resolve();
        }, wait);
        this.aiBeatWake = () => {
          clearTimeout(timer);
          this.aiBeatWake = null;
          resolve();
        };
      });
    }
    // Checked last, right before the move is shown: a card played a moment
    // ago may still be waiting for the viewer's OK.
    while (this.aiHeld() && !this.destroyed) await new Promise<void>((wake) => (this.aiWake = wake));
    return { ...step, rngState };
  }

  /**
   * Local computer players wait before each move while `held()` is true,
   * such as while a card another player played waits on screen for the
   * viewer's OK. Call resumeAi() when it may have become false. Returns the
   * function that removes the hold. Online, the server paces its computers.
   */
  holdAi(held: () => boolean): () => void {
    this.aiHolds.add(held);
    return () => {
      this.aiHolds.delete(held);
      this.resumeAi();
    };
  }

  /** A hold may have ended: a waiting computer player checks again. */
  resumeAi(): void {
    const wake = this.aiWake;
    this.aiWake = null;
    wake?.();
  }

  private aiHeld(): boolean {
    return [...this.aiHolds].some((held) => held());
  }

  /** Show an AI failure as an error and in the Chronicle, once per seat and turn. */
  private reportAiProblem(state: GameState, actor: PlayerId, step: AiStep | null, cause: unknown): void {
    console.error(`AI seat ${actor} ${step ? `fell back to ${step.command.type}` : "has no legal move"} at revision ${state.revision}`, cause);
    const key = `${state.turnNumber}:${actor}:${step ? "fallback" : "stuck"}`;
    if (this.aiProblemKey === key) return;
    this.aiProblemKey = key;
    const name = state.players[actor]?.displayName ?? actor;
    const text = t(step ? "error.AI_FALLBACK" : "error.AI_STUCK", { name });
    this.aiNotice = { text, stuck: !step, shownAt: performance.now() };
    this.error = text;
    this.log = [...this.log, noticeEntry(text, actor)].slice(-300);
  }

  /**
   * Take down the AI notice once play has moved on: a stuck notice as soon as
   * the seat moves, a fallback notice once it has been up long enough to read.
   * Otherwise the human's next action clears it, like any error.
   */
  private expireAiNotice(): void {
    const notice = this.aiNotice;
    if (!notice) return;
    if (!notice.stuck && performance.now() - notice.shownAt < AI_NOTICE_MIN_MS) return;
    this.aiNotice = null;
    if (this.error === notice.text) this.error = null;
  }

  // ------------------------------------------------------------------ persistence

  /**
   * A snapshot of exactly what is on screen: the committed state plus this
   * turn's undoable actions, which loading re-applies (still undoable).
   */
  toSaveFile(): SaveFile {
    return {
      schemaVersion: SAVE_SCHEMA_VERSION,
      rulesetVersion: this.authoritative.rulesetVersion,
      savedAt: new Date().toISOString(),
      mapId: this.mapId,
      seats: this.seats,
      initialState: this.initialState,
      state: this.authoritative,
      // Copied: the live history grows in place as batches commit.
      commandHistory: [...this.commandHistory],
      aiRngState: [...this.aiRngState],
      ...(this.buffered.length ? { pendingCommands: [...this.buffered] } : {}),
    };
  }

  get history(): readonly GameCommand[] {
    return this.commandHistory;
  }

  /** Store a manual save. Rejects if it could not be stored. */
  async save(): Promise<void> {
    const data = this.toSaveFile();
    await platform.save(manualSaveId(data), saveLabel(describeSave(data)), data);
    // Continue should resume at least as far as the newest manual save.
    await this.flushAutosave();
  }

  /** Export the save as a file. Resolves false if the player cancelled. */
  exportSave(): Promise<boolean> {
    const data = this.toSaveFile();
    return platform.exportFile(exportFileName(data), JSON.stringify(data, null, 2));
  }

  private scheduleAutosave(): void {
    if (!this.autosaveEnabled || this.destroyed || this.readonlyMode) return;
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = setTimeout(() => void this.flushAutosave(), AUTOSAVE_DELAY_MS);
  }

  /**
   * Write a scheduled autosave now (leaving the game, page hidden), or retry
   * one that failed. Resolves when every queued autosave write has settled;
   * `autosaveFailed` then tells whether the game is stored.
   */
  flushAutosave(): Promise<void> {
    const retry = this.autosaveFailed && this.authoritative.status !== "finished";
    if (this.autosaveTimer || retry) {
      this.cancelScheduledAutosave();
      const data = this.toSaveFile();
      this.enqueueAutosave(async () => {
        await platform.save(this.autosaveSlot, saveLabel(describeSave(data)), data);
        // Pruning is housekeeping: the game itself is stored at this point.
        if (!this.autosavesPruned) await this.pruneAutosaves().catch((e: unknown) => console.warn("Pruning autosaves failed", e));
      });
    }
    return this.autosaveQueue;
  }

  private cancelScheduledAutosave(): void {
    if (this.autosaveTimer) clearTimeout(this.autosaveTimer);
    this.autosaveTimer = null;
  }

  private discardAutosave(): void {
    if (!this.autosaveEnabled) return;
    this.cancelScheduledAutosave();
    const id = this.autosaveSlot;
    this.enqueueAutosave(() => platform.remove(id));
  }

  /** Autosaves are bounded: once per session, delete all but the newest (and this game's). */
  private async pruneAutosaves(): Promise<void> {
    this.autosavesPruned = true;
    for (const id of autosavesToPrune(await platform.listSaves(), this.autosaveSlot)) await platform.remove(id);
  }

  private enqueueAutosave(write: () => Promise<void>): void {
    this.autosaveQueue = this.autosaveQueue.then(write).then(
      () => {
        this.autosaveFailed = false;
      },
      (e: unknown) => {
        // Not fatal to play (private browsing may block IndexedDB), but never
        // silent: the game menu warns and offers Export instead.
        this.autosaveFailed = true;
        console.warn("Autosave failed", e);
      },
    );
  }

  destroy(): void {
    void this.flushAutosave();
    this.destroyed = true;
    if (this.aiTimer) clearTimeout(this.aiTimer);
    this.resumeAi();
    // Release a step waiting out its pacing beat so destroy never hangs it.
    const beatWake = this.aiBeatWake;
    this.aiBeatWake = null;
    beatWake?.();
    this.ai.dispose();
    this.transport.close?.();
  }

  private localTransport(): Transport {
    return {
      kind: "local",
      submit: async (commands) => {
        const r = this.engine.applyBatch(this.authoritative, commands);
        if (!r.accepted || !r.newState) return { ok: false, code: r.error?.code ?? "INVALID_COMMAND" };
        return { ok: true, state: r.newState, events: r.events };
      },
    };
  }

  /** Development-only debug commands (§100). */
  debug(command: Parameters<RulesEngine["applyDebugCommand"]>[1]): void {
    if (this.transport.kind !== "local" || this.readonlyMode) return;
    const r = this.engine.applyDebugCommand(this.authoritative, command);
    if (!r.newState) return;
    this.authoritative = r.newState;
    this.draft = r.newState;
    this.buffered = [];
    this.undoStack = [];
    // A debug command is still a state change: its events belong in the
    // Chronicle, and the turn flow must run afterwards (AI scheduling, hot-seat
    // view, autosave) as for any committed batch. It is not recorded in the
    // history, so a saved game replays up to it and says so.
    this.appendLog(r.events, r.newState);
    playForEvents(r.events, this.audioPlayerIds);
    this.afterStateChange(r.events);
  }
}

export { RULESET_VERSION };
