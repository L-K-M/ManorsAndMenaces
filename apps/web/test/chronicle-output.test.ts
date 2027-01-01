import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { asyncRuleset, hashState, mvpRuleset, redactEvent, standardRuleset, type GameEvent } from "@manors-menaces/rules";
import { engineFor, mapFor } from "../src/lib/game/engine.js";
import { feedItemsFor, SILENT_FEED_EVENT_REASONS } from "../src/lib/game/feed.js";
import { formatEvents, openingLog, SILENT_CHRONICLE_EVENT_REASONS } from "../src/lib/game/log.js";
import { playGame } from "./helpers.js";

interface HashSummary {
  hash: string;
  count: number;
}

interface Baseline {
  seed: string;
  players: number;
  rules: "mvp" | "standard" | "async";
  chronicle: HashSummary;
  feed: Record<string, HashSummary>;
}

const baselines = JSON.parse(readFileSync(new URL("./chronicle-output-baseline.json", import.meta.url), "utf8")) as Baseline[];
const rulesFor = { mvp: mvpRuleset, standard: standardRuleset, async: asyncRuleset };
const withoutIds = <T extends { id: number }>(entries: readonly T[]) => entries.map(({ id: _id, ...entry }) => entry);
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex");
const summarize = (entries: readonly unknown[]): HashSummary => ({ hash: hash(entries), count: entries.length });

function outputFor(baseline: Baseline) {
  const engine = engineFor("greenvale");
  const map = mapFor("greenvale");
  const game = playGame(rulesFor[baseline.rules](baseline.players), baseline.seed, baseline.players);
  const viewers = [null, ...game.final.turnOrder];
  const feed = new Map(viewers.map((viewer) => [viewer ?? "all", [] as ReturnType<typeof feedItemsFor>]));
  const chronicle = openingLog(game.initial, map);
  let state = game.initial;
  for (const command of game.commands) {
    const result = engine.applyCommand(state, command);
    if (!result.newState) throw new Error(`replay rejected ${command.commandId}`);
    chronicle.push(...formatEvents(result.events, result.newState, map));
    for (const viewer of viewers) feed.get(viewer ?? "all")!.push(...feedItemsFor(result.events, result.newState, map, viewer));
    state = result.newState;
  }
  expect(hashState(state)).toBe(hashState(game.final));
  return {
    chronicle: withoutIds(chronicle),
    feed: Object.fromEntries([...feed].map(([viewer, items]) => [viewer, items])),
  };
}

describe("Chronicle output preservation", () => {
  it("covers 20 seeded games", () => expect(baselines).toHaveLength(20));
  for (const baseline of baselines) {
    it(`preserves ${baseline.seed} (${baseline.players} players, ${baseline.rules})`, () => {
      const output = outputFor(baseline);
      expect(summarize(output.chronicle)).toEqual(baseline.chronicle);
      expect(Object.keys(output.feed).sort()).toEqual(Object.keys(baseline.feed).sort());
      for (const [viewer, expected] of Object.entries(baseline.feed)) {
        expect(summarize(output.feed[viewer] ?? [])).toEqual(expected);
      }
    }, 15_000);
  }
});

describe("silent event policy", () => {
  it("gives a reason for every intentionally silent event", () => {
    for (const [name, reasons] of Object.entries({ chronicle: SILENT_CHRONICLE_EVENT_REASONS, feed: SILENT_FEED_EVENT_REASONS })) {
      expect(Object.keys(reasons).length, name).toBeGreaterThan(0);
      for (const [type, reason] of Object.entries(reasons)) expect(reason.trim().length, `${name}:${type}`).toBeGreaterThan(0);
    }
  });

  it("keeps proposed public-only messages free of hidden data", () => {
    const shuffled: GameEvent = { type: "deck_reshuffled", size: 7 };
    const ruined: GameEvent = { type: "site_ruined", byPlayerId: "P1", siteId: "site_1" };
    expect(redactEvent(shuffled, "P2")).toEqual(shuffled);
    expect(redactEvent(ruined, "P2")).toEqual(ruined);
  });
});
