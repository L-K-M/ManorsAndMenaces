import {
  hashState,
  type ApplyResult,
  type DebugCommand,
  type GameCommand,
  type GameConfig,
  type GameState,
  type RulesEngine,
} from "@manors-menaces/rules";

export interface ReplayCommandStep {
  kind: "command";
  command: GameCommand;
  hash: string;
  round: number;
  changed: string[];
}

export interface ReplayDebugStep {
  kind: "debug";
  command: DebugCommand;
  hash: string;
  round: number;
  changed: string[];
}

export type ReplayStep = ReplayCommandStep | ReplayDebugStep;

export interface ReplayFixture {
  version: 1;
  name: string;
  mapId: string;
  config: GameConfig;
  initialHash: string;
  steps: ReplayStep[];
  /** Hash at the first command that enters each round, plus the final state. */
  roundHashes: Array<{ round: number; step: number; hash: string }>;
  final: {
    hash: string;
    status: GameState["status"];
    winnerId: string | null;
    winnerRenown: number;
    round: number;
    renown: Record<string, number>;
    endCause?: string;
  };
  coverage: {
    cards: string[];
    menaces: string[];
  };
}

export function applyReplayStep(engine: RulesEngine, state: GameState, step: ReplayStep): ApplyResult & { newState: GameState } {
  const result = step.kind === "debug" ? engine.applyDebugCommand(state, step.command) : engine.applyCommand(state, step.command);
  if (!result.newState) {
    const id = step.command.commandId;
    throw new Error(`Replay rejected ${id} (${step.command.type}): ${result.error?.code ?? "UNKNOWN_ERROR"} ${result.error?.detail ?? ""}`);
  }
  return result as ApplyResult & { newState: GameState };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const equal = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((value, index) => equal(value, b[index]));
  }
  if (isObject(a) && isObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return aKeys.length === bKeys.length && aKeys.every((key) => key in b && equal(a[key], b[key]));
  }
  return false;
};

/** Field paths changed by one replay step; arrays are reported as one field. */
export function changedFieldRoots(before: GameState, after: GameState): string[] {
  return [...new Set(changedFields(before, after).map((path) => path.split(".")[0] as string))].sort();
}

export function changedFields(before: GameState, after: GameState): string[] {
  const changed = new Set<string>();
  const visit = (a: unknown, b: unknown, path: string): void => {
    if (Object.is(a, b)) return;
    if (Array.isArray(a) && Array.isArray(b) && equal(a, b)) return;
    if (isObject(a) && isObject(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const next = path ? `${path}.${key}` : key;
        if (!(key in a) || !(key in b)) changed.add(next);
        else visit(a[key], b[key], next);
      }
      return;
    }
    if (path) changed.add(path);
    else if (hashState(a) !== hashState(b)) changed.add("state");
  };
  visit(before, after, "");
  return [...changed].sort();
}
