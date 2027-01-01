// Drives a read-only replay of a saved match (spec §62): a GameSession in
// readonlyMode shown step by step. The session never acts — perform() refuses,
// no autosave is written, no AI is scheduled, no statistics are recorded —
// this controller only replaces the states and Chronicle the board renders.

import type { SaveFile } from "@manors-menaces/protocol";
import { playForEvents } from "../audio/sfx.js";
import { engineFor, mapFor } from "./engine.js";
import { openingLog } from "./log.js";
import { ReplayPlayer } from "./replayPlayer.js";
import { GameSession } from "./session.svelte.js";

/** Milliseconds per step at 1×; the speeds divide it. */
const STEP_MS = 420;
export const REPLAY_SPEEDS = [1, 2, 4] as const;

export class ReplayController {
  readonly session: GameSession;
  readonly player: ReplayPlayer;
  /** The shown step: -1 is the initial state, steps.length - 1 the end. */
  index = $state(-1);
  playing = $state(false);
  speed = $state(1);

  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(save: SaveFile) {
    this.player = new ReplayPlayer(engineFor(save.mapId), mapFor(save.mapId), save.initialState, save.commandHistory, save.state);
    this.session = new GameSession({
      mapId: save.mapId,
      seats: save.seats,
      initialState: save.initialState,
      state: save.initialState,
      log: openingLog(save.initialState, mapFor(save.mapId)),
      // Never used (readonlyMode refuses perform), but never a real one either.
      transport: { kind: "local", submit: async () => ({ ok: false as const, code: "READ_ONLY" }) },
      readonlyMode: true,
    });
    this.apply(-1, false);
  }

  get lastIndex(): number {
    return this.player.steps.length - 1;
  }

  /** The round shown now. */
  get round(): number {
    return this.player.roundOf(this.index);
  }

  get complete(): boolean {
    return this.player.complete;
  }

  /** Jump to step `i` (clamped) without effects — a scrub. */
  seek(i: number): void {
    this.pause();
    this.apply(i, false);
  }

  /** One command back or forward, with the board's pulse and cue. */
  step(delta: number): void {
    this.pause();
    this.apply(this.index + delta, true);
  }

  /** Jump to the start of `round` (clamped to the rounds the history has). */
  seekRound(round: number): void {
    this.pause();
    const r = Math.max(this.player.firstRound, Math.min(this.player.lastRound, round));
    this.apply(this.player.roundStartIndex(r), false);
  }

  roundBy(delta: number): void {
    this.seekRound(this.round + delta);
  }

  play(): void {
    if (this.playing || this.destroyed || this.index >= this.lastIndex) return;
    this.playing = true;
    this.schedule();
  }

  pause(): void {
    this.playing = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  private schedule(): void {
    if (!this.playing || this.destroyed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.index >= this.lastIndex) {
        this.pause();
        return;
      }
      this.apply(this.index + 1, true);
      this.schedule();
    }, STEP_MS / this.speed);
  }

  /** Show step `i`; with `withFx`, publish the step's events to the board's layers. */
  private apply(i: number, withFx: boolean): void {
    const clamped = Math.max(-1, Math.min(this.lastIndex, i));
    const changed = clamped !== this.index;
    this.index = clamped;
    const state = this.player.stateAt(clamped);
    this.session.authoritative = state;
    this.session.draft = state;
    this.session.log = [...this.player.logAt(clamped)].slice(-300);
    if (withFx && changed && clamped >= 0) {
      const step = this.player.steps[clamped]!;
      this.session.events.emit({ events: step.events, state, provisional: false, own: false });
      playForEvents(step.events, this.session.seats.map((s) => s.playerId));
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.pause();
    this.session.destroy();
  }
}
