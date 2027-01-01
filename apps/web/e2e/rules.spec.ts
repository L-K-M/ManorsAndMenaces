import { expect, test } from "@playwright/test";

// "How to play" (RulesReference.svelte): the rules in brief on the title
// screen and, once learned, within reach from the game menu.

test("How to play on the title names every Menace, the turn and the costs", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "How to play" }).click();
  const dialog = page.getByRole("dialog", { name: "How to play" });
  await expect(dialog).toContainText("A Banner chooses what you'll harvest");
  for (const name of ["Toll Troll", "Highwaywoman", "Young Dragon", "Bog Witch", "Goblin Tinkers"]) await expect(dialog).toContainText(name);
  for (const phase of ["Harvest", "Main Actions", "Banner Assignment", "End of Turn"]) await expect(dialog).toContainText(phase);
  await expect(dialog).toContainText("Discard down to 7 cards");
  await expect(dialog).toContainText("Build Route: 1 Timber + 1 Stone");
  await expect(dialog).toContainText("Market: Trade 3 of one resource for 1 of another");
});

test("the game menu opens How to play, which describes the Menaces of this game", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false })));
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("rules-e2e");
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.locator(".round")).toBeVisible();

  // Three players: the Toll Troll and the Young Dragon are in play, the others are not.
  await page.getByRole("button", { name: "Main menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await menu.getByRole("button", { name: "How to play" }).click();
  const rules = page.getByRole("dialog", { name: "How to play" });
  await expect(rules).toContainText("Toll Troll");
  await expect(rules).toContainText("Young Dragon");
  await expect(rules).not.toContainText("Highwaywoman");
  await expect(rules).not.toContainText("Bog Witch");
  await expect(rules).not.toContainText("Goblin Tinkers");
  await expect(menu).toBeHidden();

  // Closing the rules returns to the menu, and the game waits untouched.
  await page.keyboard.press("Escape");
  await expect(rules).toBeHidden();
  await expect(menu).toBeVisible();
  await menu.getByRole("button", { name: "Resume" }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator(".actions .status")).toContainText(/place a Manor|is thinking/);
  expect(errors).toEqual([]);
});
