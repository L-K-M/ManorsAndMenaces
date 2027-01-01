import { expect, test, type Page } from "@playwright/test";
import { runAiUntilHuman } from "@manors-menaces/ai";
import { rulesContentFor } from "@manors-menaces/content";
import { SAVE_SCHEMA_VERSION, type SaveFile, type SeatConfig } from "@manors-menaces/protocol";
import { RULESET_VERSION, createRng, createRulesEngine, seedRng, standardRuleset } from "@manors-menaces/rules";

// Watching a finished match again (spec §62): from the victory screen and from
// the Load list, scrub the replay, and leave back to where it came from.

function finishedSave(seed = "e2e-replay"): SaveFile {
  const engine = createRulesEngine(rulesContentFor("greenvale"));
  const seats: SeatConfig[] = ["Ysolde", "Wat", "Maud"].map((displayName, i) => ({ playerId: `P${i + 1}`, displayName, kind: "human" as const, color: i }));
  const initialState = engine.createGame({
    matchId: `local-${seed}`,
    seed,
    rulesetVersion: RULESET_VERSION,
    ruleset: standardRuleset(3, { targetRenown: 15 }),
    players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })),
  });
  const rng = createRng(seedRng(`${seed}-ai`));
  const { state, commands } = runAiUntilHuman(engine, initialState, () => true, () => ({ level: "normal", rng }), 20_000);
  expect(state.status).toBe("finished");
  return { schemaVersion: SAVE_SCHEMA_VERSION, rulesetVersion: RULESET_VERSION, savedAt: new Date(0).toISOString(), mapId: "greenvale", seats, initialState, state, commandHistory: commands };
}

async function cleanTitle(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
}

test("watch a finished match from the victory screen: scrub, play, leave back", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await cleanTitle(page);
  await page.getByRole("button", { name: "Load game" }).click();
  await page.getByLabel(/Import a save file/).setInputFiles({ name: "replay.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(finishedSave())) });

  const victory = page.getByRole("dialog", { name: "Victory!" });
  await expect(victory).toBeVisible();
  await victory.getByRole("button", { name: "Watch replay" }).click();

  const replay = page.locator(".replay");
  await expect(replay).toBeVisible();
  await expect(page.locator("svg.board")).toBeVisible();
  // Opens at the very start: round 1, nothing built yet.
  await expect(replay.locator(".round")).toHaveText(/Round 1 of \d+/);
  expect(await page.locator(".layer-sites .holding").count()).toBe(0);

  // Keyboard: step forward through setup until the first Manors stand.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => page.locator(".layer-sites .holding").count()).toBeGreaterThan(0);

  // The round slider jumps to the last round; End goes to the very last
  // step, where the Chronicle names the winner. (Focus the play button first:
  // with the slider focused, End natively jumps to the slider's max, i.e.
  // the last round's start, and the replay keys stay out of form controls.)
  const roundText = await replay.locator(".round").textContent();
  const last = Number(/of (\d+)/.exec(roundText ?? "")?.[1]);
  await replay.locator('input[type="range"]').fill(String(last));
  await expect(replay.locator(".round")).toHaveText(`Round ${last} of ${last}`);
  await replay.getByRole("button", { name: "Play", exact: true }).focus();
  await page.keyboard.press("End");
  await expect(replay.locator(".round")).toHaveText(`Round ${last} of ${last}`);
  await expect(page.locator(".log li").last()).toContainText(/wins with \d+ Renown/);

  // Play the last round at 4x from its start: it runs to the end and pauses.
  await replay.locator('input[type="range"]').fill(String(last));
  await replay.getByRole("button", { name: "4×" }).click();
  await replay.getByRole("button", { name: "Play", exact: true }).click();
  await expect(replay.getByRole("button", { name: "Pause" })).toBeVisible();
  await expect
    .poll(() => replay.getByRole("button", { name: "Play", exact: true }).count(), { timeout: 30_000 })
    .toBe(1);
  await expect(replay.locator(".round")).toHaveText(`Round ${last} of ${last}`);

  // Leaving returns to the game, whose victory screen is up again.
  await replay.getByRole("button", { name: "Leave replay" }).press("Space");
  await expect(replay).toBeHidden();
  await expect(victory).toBeVisible();
  expect(errors).toEqual([]);
});

test("watch a finished save from the Load list", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await cleanTitle(page);
  const save = finishedSave("e2e-replay-list");
  await page.evaluate(async (save) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("manors-menaces", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("saves", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("saves", "readwrite");
      tx.objectStore("saves").put({ id: "save:local-e2e-replay-list:r1:abc", label: "Ysolde · Wat · Maud · Round 22", savedAt: new Date(0).toISOString(), data: save });
      const broken = structuredClone(save);
      (broken.initialState as { pending: unknown }).pending = { kind: "charge", playerId: "P1", chargeIds: null };
      tx.objectStore("saves").put({ id: "save:broken", label: "Broken", savedAt: new Date(0).toISOString(), data: broken });
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, save);
  await page.reload();

  await page.getByRole("button", { name: "Load game" }).click();
  const dialog = page.getByRole("dialog", { name: "Load game" });
  await expect(dialog.getByRole("button", { name: "Watch replay" })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Watch replay" }).click();

  const replay = page.locator(".replay");
  await expect(replay).toBeVisible();
  await expect(page.locator("svg.board")).toBeVisible();
  // Unfinished saves get no replay button.
  await replay.getByRole("button", { name: "Leave replay" }).click();
  await expect(page.locator(".title-screen")).toBeVisible();
  await page.getByRole("button", { name: "Load game" }).click();
  expect(await page.getByRole("dialog", { name: "Load game" }).getByRole("button", { name: "Watch replay" }).count()).toBe(1);
  expect(errors).toEqual([]);
});
