// The interactive tutorial's coach steps (spec §55): a real MVP game against
// one easy AI, with a coach that advances when the player has actually done
// each thing. Kept out of TutorialCoach.svelte so the advance conditions are
// unit-testable; the component translates the keys.
import { getPlayerBanners, getPlayerHoldings, type GameState, type PlayerId } from "@manors-menaces/rules";

export interface TutorialStep {
  /** i18n key of the lesson line. */
  text: string;
  /** i18n key of the task line. */
  taskKey: string;
  done: (s: GameState, me: PlayerId) => boolean;
}

export function tutorialSteps(me: PlayerId): TutorialStep[] {
  return [
    {
      text: "tutorial.1",
      taskKey: "tutorial.task.1",
      done: (s) => getPlayerHoldings(s, me).length >= 1 && (s.players[me]?.routeIds.length ?? 0) >= 1,
    },
    {
      text: "tutorial.5",
      taskKey: "tutorial.task.2",
      done: (s) => getPlayerHoldings(s, me).length >= 2 && (s.players[me]?.routeIds.length ?? 0) >= 2,
    },
    {
      text: "tutorial.2",
      taskKey: "tutorial.task.3",
      done: (s) => getPlayerBanners(s, me).some((b) => b.regionId),
    },
    {
      text: "tutorial.3",
      taskKey: "tutorial.task.4",
      done: (s) => s.status === "playing" && (s.players[me]?.firstHarvestSkipped ?? false) && s.activePlayerId !== me,
    },
    {
      text: "tutorial.4",
      taskKey: "tutorial.task.5",
      // The Royal Writ lesson used to advance on the first harvest
      // (resourcesHarvestedTotal > 0), which lands at the start of the
      // player's next turn — before they had a single turn with the lesson
      // on screen, and regardless of anything Writ-related. It now advances
      // when a Writ is actually issued, with a round escape for games where
      // no settled rival Banner ever comes next to the player.
      done: (s) => (s.players[me]?.stats.writsIssued ?? 0) > 0 || s.round >= 4,
    },
    {
      text: "tutorial.6",
      taskKey: "tutorial.task.6",
      done: (s) => (s.players[me]?.stats.menacesMoved ?? 0) > 0 || s.round >= 5,
    },
    {
      text: "tutorial.7",
      taskKey: "tutorial.task.7",
      done: (s) => getPlayerHoldings(s, me).length >= 3,
    },
    {
      text: "tutorial.9",
      taskKey: "tutorial.task.8",
      done: (s) => getPlayerHoldings(s, me).some((h) => h.type === "stronghold"),
    },
    { text: "tutorial.8", taskKey: "tutorial.task.9", done: () => false },
  ];
}

/**
 * The task line's key: the step's own task while the human can act, otherwise
 * a waiting note — the coach used to show an imperative ("Select one of your
 * flags…") while the screen said a rival was thinking and no piece was
 * tappable.
 */
export function taskKeyFor(step: TutorialStep, canAct: boolean): string {
  return canAct ? step.taskKey : "tutorial.wait";
}
