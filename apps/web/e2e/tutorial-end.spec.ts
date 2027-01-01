import { expect, test, type Page } from "@playwright/test";
import { runAiUntilHuman } from "@manors-menaces/ai";
import { rulesContentFor } from "@manors-menaces/content";
import { SAVE_SCHEMA_VERSION, type SaveFile } from "@manors-menaces/protocol";
import { RULESET_VERSION, createRng, createRulesEngine, getPlayerHoldings, mvpRuleset, seedRng, type GameState } from "@manors-menaces/rules";
import { TUTORIAL_SEED } from "../src/lib/game/saves.js";

// The tutorial's coach (TutorialCoach.svelte) ends by sending a player who
// has done every lesson on to a real game, or letting them play the practice
// game on.

const ME = "P1";

/** The tutorial's game once its first eight lessons are done, on the rival's turn. */
function tutorialAtLastLesson(): SaveFile {
  const engine = createRulesEngine(rulesContentFor("greenvale"));
  const seats = [
    { playerId: ME, displayName: "You", kind: "human" as const, color: 0 },
    { playerId: "P2", displayName: "Lord Mumble", kind: "ai" as const, aiLevel: "easy" as const, rivalId: "lord_mumble", color: 1 },
  ];
  const ruleset = mvpRuleset(2);
  const initialState = engine.createGame({ matchId: `local-${TUTORIAL_SEED}`, seed: TUTORIAL_SEED, rulesetVersion: RULESET_VERSION, ruleset, players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })) });
  const rng = createRng(seedRng(`${TUTORIAL_SEED}-ai`));
  const done = (s: GameState) => {
    const me = s.players[ME];
    const holdings = getPlayerHoldings(s, ME);
    return (
      holdings.length >= 3 &&
      holdings.some((h) => h.type === "stronghold") &&
      !!me &&
      (me.stats.resourcesHarvestedTotal ?? 0) > 0 &&
      ((me.stats.menacesMoved ?? 0) > 0 || s.round >= 5) &&
      // The rival's turn: the fourth lesson ("resources arrive at the start
      // of your next turn") counts as done only while it is not the player's.
      s.phase === "main" &&
      s.activePlayerId !== ME &&
      !s.pending
    );
  };
  let state = initialState;
  const commandHistory = [];
  for (let i = 0; i < 4000 && !done(state) && state.status !== "finished"; i++) {
    const r = runAiUntilHuman(engine, state, () => true, () => ({ level: "normal", rng }), 1);
    if (!r.commands.length) break;
    commandHistory.push(...r.commands);
    state = r.state;
  }
  expect(done(state), "the AI must reach the tutorial's last lesson").toBe(true);
  return { schemaVersion: SAVE_SCHEMA_VERSION, rulesetVersion: RULESET_VERSION, savedAt: new Date(0).toISOString(), mapId: "greenvale", seats, initialState, state, commandHistory };
}

let save: SaveFile | undefined;

async function openAtLastLesson(page: Page) {
  save ??= tutorialAtLastLesson();
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true })));
  await page.reload();
  await page.getByRole("button", { name: "Load game", exact: true }).click();
  await page.getByLabel(/Import a save file/).setInputFiles({ name: "tutorial.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(save)) });
  const coach = page.getByRole("complementary", { name: "Tutorial" });
  await expect(coach).toContainText("9/9");
  return coach;
}

test("the last lesson offers a real game, and finishing keeps the practice game", async ({ page }) => {
  const coach = await openAtLastLesson(page);
  await expect(coach.getByRole("button", { name: "Play a real game" })).toBeVisible();
  await coach.getByRole("button", { name: "Finish tutorial and keep playing" }).click();
  await expect(coach).toHaveCount(0);
  await expect(page.locator(".round")).toBeVisible();
});

test("Play a real game at the end of the tutorial opens New Game", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const coach = await openAtLastLesson(page);
  await coach.getByRole("button", { name: "Play a real game" }).click();
  await expect(page.getByRole("heading", { name: "New game" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Begin" })).toBeVisible();
  await expect(page.locator(".coach")).toHaveCount(0);
  expect(errors).toEqual([]);
});
