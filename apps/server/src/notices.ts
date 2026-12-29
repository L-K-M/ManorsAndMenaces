// Who to tell about a match they may not have open (spec §85): the player who
// must act next, everyone once the match ends, and everyone but the claimer
// when an opponent completes a major Quest. Nothing for moves that leave the
// same player acting, so a turn of many actions is one notice.

import { EN } from "@manors-menaces/content";
import type { MatchNotice, NoticeKind } from "@manors-menaces/protocol";
import type { GameEvent, GameState, PlayerId } from "@manors-menaces/rules";

/** Who must act next: reaction, prophecy and Charge (§27A) decisions come before the active player. */
export function actorOf(state: GameState): PlayerId | null {
  if (state.status === "finished") return null;
  if (state.pending?.kind === "reaction") return state.pending.eligiblePlayerIds[0] ?? null;
  if (state.pending?.kind === "prophecy" || state.pending?.kind === "charge") return state.pending.playerId;
  return state.activePlayerId;
}

/** A Quest worth telling the other players about (spec §85's "major Quest"). */
export const MAJOR_QUEST_RENOWN = 2;

export type NoticeDue =
  | { playerId: PlayerId; kind: "your_turn" }
  | { playerId: PlayerId; kind: "match_over" }
  | { playerId: PlayerId; kind: "quest_claimed"; questClaim: Extract<GameEvent, { type: "quest_claimed" }> };

/**
 * The players to notify after a commit took the match from `before` to
 * `after`, given the batch's events; `before` is null when the match has just
 * started.
 */
export function noticesAfter(before: GameState | null, after: GameState, events: readonly GameEvent[] = []): NoticeDue[] {
  if (after.status === "finished") {
    if (before?.status === "finished") return [];
    return Object.keys(after.players).map((playerId) => ({ playerId, kind: "match_over" as const }));
  }
  const due: NoticeDue[] = [];
  const actor = actorOf(after);
  if (actor && actor !== (before && actorOf(before))) due.push({ playerId: actor, kind: "your_turn" });
  // An opponent completing a major Quest: everyone but the claimer hears it.
  for (const e of events) {
    if (e.type !== "quest_claimed" || e.renown < MAJOR_QUEST_RENOWN) continue;
    for (const playerId of Object.keys(after.players)) {
      if (playerId !== e.playerId && !due.some((d) => d.playerId === playerId && d.kind === "quest_claimed")) {
        due.push({ playerId, kind: "quest_claimed", questClaim: e });
      }
    }
  }
  return due;
}

export function text(key: string, params: Record<string, string | number> = {}): string {
  return (EN[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? `{${name}}`));
}

/** The notice for `due`, worded for that player (the catalog's English, like the push service's). */
export function noticeFor(matchId: string, due: NoticeDue, state: GameState): MatchNotice {
  const playerId = due.playerId;
  const others = Object.entries(state.players)
    .filter(([id]) => id !== playerId)
    .map(([, p]) => p.displayName);
  const names = others.join(", ");
  const revision = state.revision;
  if (due.kind === "your_turn") {
    return { matchId, kind: due.kind, revision, title: text("notify.your_turn_title"), body: text("notify.your_turn_body", { names }) };
  }
  if (due.kind === "quest_claimed") {
    const { questClaim } = due;
    const claimer = state.players[questClaim.playerId]?.displayName ?? questClaim.playerId;
    return {
      matchId,
      kind: due.kind,
      revision,
      title: text("notify.quest_title"),
      body: text("notify.quest_body", { name: claimer, quest: text(`quest.${questClaim.questId}.name`), renown: questClaim.renown, names }),
    };
  }
  const winner = state.winnerId ? state.players[state.winnerId] : undefined;
  const body = !winner ? text("notify.match_over_body", { names }) : state.winnerId === playerId ? text("notify.you_won_body", { names }) : text("notify.won_body", { name: winner.displayName });
  return { matchId, kind: "match_over", revision, title: text("notify.match_over_title"), body };
}
