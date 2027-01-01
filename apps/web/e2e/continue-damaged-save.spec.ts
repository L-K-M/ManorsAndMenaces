import { expect, test, type Page } from "@playwright/test";
import { rulesContentFor } from "@manors-menaces/content";
import { SAVE_SCHEMA_VERSION, type SaveFile, type SeatConfig } from "@manors-menaces/protocol";
import { RULESET_VERSION, createRulesEngine, mvpRuleset } from "@manors-menaces/rules";

// Continue (the title screen) opens the newest unfinished autosave. When
// that one is damaged, the press must still answer: the Load dialog opens
// with the reason, lists every save (an older, undamaged one may still open),
// and marks the damaged row. See saveValidation.ts / App.svelte.

function unfinishedSave(seed: string, names: [string, string], mapId = "greenvale"): SaveFile {
  const engine = createRulesEngine(rulesContentFor("greenvale"));
  const seats: SeatConfig[] = names.map((displayName, i) => ({ playerId: `P${i + 1}`, displayName, kind: "human", color: i }));
  const state = engine.createGame({
    matchId: `local-${seed}`,
    seed,
    rulesetVersion: RULESET_VERSION,
    ruleset: mvpRuleset(2),
    players: seats.map((s) => ({ id: s.playerId, displayName: s.displayName })),
  });
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    rulesetVersion: RULESET_VERSION,
    savedAt: "2026-01-01T00:00:00.000Z",
    mapId,
    seats,
    initialState: state,
    state,
    commandHistory: [],
  };
}

interface Row {
  id: string;
  label: string;
  savedAt: string;
  data: SaveFile;
}

/** Write rows into the app's IndexedDB (database manors-menaces, store saves). */
async function seedSaves(page: Page, rows: Row[]) {
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("manors-menaces", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("saves", { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("saves", "readwrite");
      for (const r of rows) tx.objectStore("saves").put(r);
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, rows);
}

test("a damaged newest autosave: Continue shows why and the Load list still reaches an older save", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const good = unfinishedSave("e2e-good", ["Alice", "Bertram"]);
  const damaged = { ...unfinishedSave("e2e-bad", ["Morgan", "Ruth"]), mapId: "no-such-island@layout" };
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await seedSaves(page, [
    { id: "autosave:local-e2e-good:old", label: "Alice · Bertram · Round 1", savedAt: "2026-01-01T00:00:00.000Z", data: good },
    // Newest unfinished autosave, so Continue picks it — and it is damaged.
    { id: "autosave:local-e2e-bad:new", label: "Morgan · Ruth · Round 1", savedAt: "2026-06-01T00:00:00.000Z", data: damaged },
  ]);
  await page.reload();

  // Continue cannot open the damaged autosave: the Load dialog opens with the
  // reason instead of nothing happening.
  await page.getByRole("button", { name: /^Continue/ }).click();
  const dialog = page.getByRole("dialog", { name: "Load game" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("That save names a map this version does not know.");

  // The damaged row says so in the list; the older, undamaged save is there too.
  const damagedRow = dialog.locator(".saves li").filter({ hasText: "Morgan" });
  await expect(damagedRow).toContainText("That save names a map this version does not know.");
  await expect(dialog.locator(".saves li").filter({ hasText: "Alice" })).toBeVisible();

  // The older save still opens: the game screen with its board appears.
  await dialog.getByRole("button", { name: /Alice/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".game")).toBeVisible();
  await expect(page.locator("svg.board")).toBeVisible();
  expect(errors).toEqual([]);
});
