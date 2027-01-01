// Replaying a saved match read-only (spec §62): the rules engine replays the
// save's command history once. Only one state per round is kept; seeking to a
// step recomputes from the nearest round start, so scrubbing a long match
// stays quick. Pure: the Svelte controller (replay.svelte.ts) drives a session
// with the states this produces; nothing here writes anything.

import type { MapDefinition } from "@manors-menaces/content";
import { type GameCommand, type GameEvent, type GameState, type RulesEngine } from "@manors-menaces/rules";
import { formatEvents, openingLog, type LogEntry } from "./log.js";
import { replayHistory } from "./replay.js";

export interface ReplayStep {
  command: GameCommand;
  events: GameEvent[];
  /** The Chronicle entries this step's events add. */
  entries: LogEntry[];
  /** `state.round` after the step (never below 1). */
  round: number;
}

interface RoundStart {
  round: number;
  /** Index of the first step of this round, or -1 for the initial state. */
  index: number;
  state: GameState;
}

export class ReplayPlayer {
  readonly initial: GameState;
  readonly steps: readonly ReplayStep[];
  /**
   * False when the history stops early (debug commands, an older rules
   * version): the replay then shows what it could derive and says so.
   */
  readonly complete: boolean;
  readonly firstRound: number;
  readonly lastRound: number;

  private readonly engine: RulesEngine;
  private readonly roundStarts: readonly RoundStart[];
  private readonly openingEntries: readonly LogEntry[];
  /** Chronicle entries up to and including each round's first step. */
  private readonly logAtRoundStart: readonly (readonly LogEntry[])[];

  constructor(engine: RulesEngine, map: MapDefinition, initial: GameState, history: readonly GameCommand[], expected?: GameState) {
    this.engine = engine;
    this.initial = initial;
    this.openingEntries = openingLog(initial, map);
    const steps: ReplayStep[] = [];
    this.firstRound = Math.max(1, initial.round);
    const roundStarts: RoundStart[] = [{ round: this.firstRound, index: -1, state: initial }];
    let round = this.firstRound;
    const { complete } = replayHistory(
      engine,
      initial,
      history,
      (s) => {
        const r = Math.max(1, s.after.round);
        if (r !== round) {
          round = r;
          roundStarts.push({ round: r, index: steps.length, state: s.after });
        }
        steps.push({ command: s.command, events: s.events, entries: formatEvents(s.events, s.after, map), round: r });
      },
      expected,
    );
    this.steps = steps;
    this.roundStarts = roundStarts;
    this.complete = complete;
    this.lastRound = steps.length ? steps[steps.length - 1]!.round : this.firstRound;
    // Chronicle prefix per round start, sharing the entry objects.
    this.logAtRoundStart = roundStarts.map((rs) => [...this.openingEntries, ...steps.slice(0, rs.index + 1).flatMap((s) => s.entries)]);
  }

  /** The state after step `index`, or the initial state for -1. */
  stateAt(index: number): GameState {
    if (index < 0) return this.initial;
    const steps = this.steps;
    const i = Math.min(index, steps.length - 1);
    // The latest round start at or before i.
    let k = 0;
    while (k + 1 < this.roundStarts.length && this.roundStarts[k + 1]!.index <= i) k++;
    const start = this.roundStarts[k]!;
    let state = start.state;
    // The engine clones its input, so the kept round state is never mutated.
    for (let s = start.index + 1; s <= i; s++) {
      const r = this.engine.applyCommand(state, steps[s]!.command);
      if (!r.accepted || !r.newState) break; // cannot happen: built from an accepted replay
      state = r.newState;
    }
    return state;
  }

  /** The round shown at step `index` (-1: the initial state's round). */
  roundOf(index: number): number {
    return index < 0 ? this.firstRound : this.steps[Math.min(index, this.steps.length - 1)]!.round;
  }

  /** The step index at which `round` begins, or -1 when unknown. */
  roundStartIndex(round: number): number {
    return this.roundStarts.find((r) => r.round === round)?.index ?? -1;
  }

  /** The Chronicle entries up to and including step `index` (-1: the opening). */
  logAt(index: number): readonly LogEntry[] {
    if (index < 0) return this.openingEntries;
    const steps = this.steps;
    const i = Math.min(index, steps.length - 1);
    let k = 0;
    while (k + 1 < this.roundStarts.length && this.roundStarts[k + 1]!.index <= i) k++;
    const start = this.roundStarts[k]!;
    if (i === start.index) return this.logAtRoundStart[k]!;
    return [...this.logAtRoundStart[k]!, ...steps.slice(start.index + 1, i + 1).flatMap((s) => s.entries)];
  }
}
