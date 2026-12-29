import { expect, test, type Page } from "@playwright/test";
import { runAiUntilHuman } from "@manors-menaces/ai";
import { rulesContentFor } from "@manors-menaces/content";
import { SAVE_SCHEMA_VERSION, type SaveFile } from "@manors-menaces/protocol";
import { RULESET_VERSION, createRng, createRulesEngine, seedRng, standardRuleset, type GameState } from "@manors-menaces/rules";

// The Players tab (PlayersPanel.svelte) shows each player's Renown, resources,
// next Harvest and holdings. On the wide layout the side panel is only as
// tall as the board, so the cards are packed for a table's worth to fit.

/**
 * A `players`-seat game of `seed` played by the AI until the first human
 * seat (P1) must act in the Main phase of `round`, with the others seated as
 * named rivals.
 */
function saveInRound(seed: string, players: number, round: number): SaveFile {
  const engine = createRulesEngine(rulesContentFor("greenvale"));
  // The human sits at P1; the rivals, each under her rival's name and id, follow.
  const rivals = [
    { name: "Grum", id: "grum" },
    { name: "Lady Fennick", id: "lady_fennick" },
    { name: "Madame Quill", id: "madame_quill" },
  ];
  const seats = [
    { playerId: "P1", displayName: "You", kind: "human" as const, color: 0 },
    ...rivals.slice(0, players - 1).map((r, i) => ({ playerId: `P${i + 2}`, displayName: r.name, kind: "ai" as const, aiLevel: "normal" as const, rivalId: r.id, color: i + 1 })),
  ];
  const ruleset = standardRuleset(players);
  const initialState = engine.createGame({ matchId: `local-${seed}`, seed, rulesetVersion: RULESET_VERSION, ruleset, players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })) });
  const rng = createRng(seedRng(`${seed}-ai`));
  let state = initialState;
  const commandHistory = [];
  const humanToAct = (s: GameState) => s.round === round && s.phase === "main" && s.activePlayerId === "P1" && !s.pending;
  for (let i = 0; i < 4000 && !humanToAct(state) && state.status !== "finished"; i++) {
    const r = runAiUntilHuman(engine, state, () => true, () => ({ level: "normal", rng }), 1);
    if (!r.commands.length) break;
    commandHistory.push(...r.commands);
    state = r.state;
  }
  expect(humanToAct(state), "the AI must reach the human's turn").toBe(true);
  return { schemaVersion: SAVE_SCHEMA_VERSION, rulesetVersion: RULESET_VERSION, savedAt: new Date(0).toISOString(), mapId: "greenvale", seats, initialState, state, commandHistory };
}

async function openPlayers(page: Page, save: SaveFile) {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false })));
  await page.reload();
  await page.getByRole("button", { name: "Load game", exact: true }).click();
  await page.getByLabel(/Import a save file/).setInputFiles({ name: "players.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(save)) });
  await page.getByRole("tab", { name: "Players" }).click();
}

async function expectEveryPlayerCardWhole(page: Page) {
  const panel = page.locator("#side-panel");
  const cards = panel.locator("article.player");
  await expect(cards).not.toHaveCount(0);
  // Whole cards, inside the panel's own scroll box: no card is cut off, and
  // nothing has to be scrolled to read the last one.
  await page.screenshot({ path: test.info().outputPath("players-tab.png") });
  for (const card of await cards.all()) await expect(card).toBeInViewport({ ratio: 1 });
  const size = await panel.evaluate((el) => ({ content: el.scrollHeight, visible: el.clientHeight }));
  expect(size.content, "the Players panel would have to scroll").toBeLessThanOrEqual(size.visible + 1);
}

test("at 1400x900 the Players tab shows a three-player table without scrolling", async ({ page }) => {
  await openPlayers(page, saveInRound("players-panel-3", 3, 6));
  await expect(page.locator("#side-panel article.player")).toHaveCount(3);
  // Rivals have a next Harvest to read, so their cards carry that row.
  await expect(page.locator("#side-panel article.player .next")).toHaveCount(2);
  await expectEveryPlayerCardWhole(page);
});

test("at 1920x1080 the Players tab shows a four-player table without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openPlayers(page, saveInRound("players-panel-4", 4, 6));
  await expect(page.locator("#side-panel article.player")).toHaveCount(4);
  await expectEveryPlayerCardWhole(page);
});
