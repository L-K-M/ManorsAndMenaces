import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { GameCommand } from "@manors-menaces/rules";
import { emailableNotice, isSubmitCommandsRequest, isWellFormedCommand } from "../src/index.js";

const envelope = { commandId: "command-1", matchId: "match-1", playerId: "P1" } as const;

/** One structurally valid command of every type accepted by the protocol. */
const commands: GameCommand[] = [
  { ...envelope, type: "place_initial_manor", siteId: "s1" },
  { ...envelope, type: "place_initial_route", routeId: "r1" },
  { ...envelope, type: "assign_initial_banners", assignments: {} },
  { ...envelope, type: "build_route", routeId: "r1" },
  { ...envelope, type: "build_manor", siteId: "s1" },
  { ...envelope, type: "upgrade_holding", siteId: "s1" },
  { ...envelope, type: "buy_card" },
  { ...envelope, type: "play_card", cardId: "arcane_exchange#1", target: { effect: "arcane_exchange", give: "grain", receive: "essence" } },
  { ...envelope, type: "trade", give: "grain", receive: "timber" },
  { ...envelope, type: "issue_royal_writ", targetBannerId: "b1", bribe: "grain" },
  { ...envelope, type: "hire_warden", menaceId: "menace_toll_troll", destination: { kind: "region", regionId: "R1" } },
  { ...envelope, type: "claim_quest", questId: "kings_highway" },
  { ...envelope, type: "answer_levy", resource: "grain" },
  { ...envelope, type: "recommission_charge" },
  { ...envelope, type: "end_main_phase" },
  { ...envelope, type: "assign_banners", assignments: {} },
  { ...envelope, type: "discard_cards", cardIds: [] },
  { ...envelope, type: "end_turn" },
  { ...envelope, type: "react", cardId: "counterspell#1" },
  { ...envelope, type: "pass_reaction" },
  { ...envelope, type: "resolve_prophecy", order: [] },
  { ...envelope, type: "choose_charge", chargeId: "castle" },
];

const request = (batch: unknown[]) => ({ matchId: "match-1", expectedRevision: 7, commands: batch });

describe("protocol command guards", () => {
  it("accepts a structurally valid command of every type", () => {
    expect(commands).toHaveLength(22);
    for (const command of commands) expect(isWellFormedCommand(command), command.type).toBe(true);
  });

  it("rejects malformed envelopes and unknown command types", () => {
    const valid = commands[0]!;
    const invalid: unknown[] = [
      null,
      undefined,
      [],
      "command",
      {},
      { ...valid, type: "not_a_command" },
      { ...valid, commandId: 1 },
      { ...valid, commandId: "x".repeat(101) },
      { ...valid, matchId: null },
      { ...valid, playerId: false },
    ];
    for (const value of invalid) expect(isWellFormedCommand(value)).toBe(false);
  });

  it("enforces the command id and serialized payload limits", () => {
    const valid = commands[0]!;
    expect(isWellFormedCommand({ ...valid, commandId: "x".repeat(100) })).toBe(true);
    expect(isWellFormedCommand({ ...valid, commandId: "x".repeat(101) })).toBe(false);

    const withPadding = (length: number) => ({ ...valid, padding: "x".repeat(length) });
    const overhead = JSON.stringify(withPadding(0)).length;
    const accepted = withPadding(7_999 - overhead);
    const rejected = withPadding(8_000 - overhead);
    expect(JSON.stringify(accepted)).toHaveLength(7_999);
    expect(JSON.stringify(rejected)).toHaveLength(8_000);
    expect(isWellFormedCommand(accepted)).toBe(true);
    expect(isWellFormedCommand(rejected)).toBe(false);
  });

  it("accepts batches up to 50 commands and rejects empty or larger batches", () => {
    expect(isSubmitCommandsRequest(request(commands))).toBe(true);
    expect(isSubmitCommandsRequest(request([]))).toBe(false);
    expect(isSubmitCommandsRequest(request(Array.from({ length: 50 }, () => commands[0])))).toBe(true);
    expect(isSubmitCommandsRequest(request(Array.from({ length: 51 }, () => commands[0])))).toBe(false);
    expect(isSubmitCommandsRequest(request([commands[0], { ...commands[0], type: "unknown" }]))).toBe(false);
  });

  it("rejects malformed request envelopes", () => {
    const valid = request([commands[0]]);
    const invalid: unknown[] = [
      null,
      [],
      {},
      { ...valid, matchId: 1 },
      { ...valid, expectedRevision: "7" },
      { ...valid, commands: commands[0] },
    ];
    for (const value of invalid) expect(isSubmitCommandsRequest(value)).toBe(false);
  });

  it("never throws on arbitrary JSON-compatible input", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expect(() => isWellFormedCommand(value)).not.toThrow();
        expect(() => isSubmitCommandsRequest(value)).not.toThrow();
      }),
      { numRuns: 200 },
    );
  });
});

describe("emailableNotice", () => {
  it("mails turn and match-end notices, but not Quest claims (turn emails were agreed as turn emails)", () => {
    expect(emailableNotice("your_turn")).toBe(true);
    expect(emailableNotice("match_over")).toBe(true);
    expect(emailableNotice("quest_claimed")).toBe(false);
  });
});
