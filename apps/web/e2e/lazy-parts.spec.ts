import { expect, test, type Page } from "@playwright/test";

// Parts a first view does not need load only when opened: the match screen,
// the online lobby, the rules dialog (with the tutorial texts), the licences.
// A part that fails to load says so and offers a page reload — a failed module
// stays failed in the page's module map, so re-importing the same address can
// never recover; after the reload the part loads normally.

async function cleanTitle(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
}

test("the rules dialog opens at once and fills in when its chunk arrives", async ({ page }) => {
  await cleanTitle(page);
  await page.getByRole("button", { name: "How to play" }).click();
  const dialog = page.getByRole("dialog", { name: "How to play" });
  // The frame is there immediately — never an empty dialog — and focus is in it.
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.querySelector(".modal")?.contains(document.activeElement) ?? false)).toBe(true);
  // Its content chunk then fills the dialog with the rules (tutorial texts included).
  await expect(dialog).toContainText("Holdings (Manors and Strongholds) each raise Banners");
  await expect(dialog).toContainText("Build Route: 1 Timber + 1 Stone");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a part that cannot load says so and reloading the page recovers it, every time", async ({ page }) => {
  // Ten times in a row: a failed module stays in the module map for the life
  // of the page, so the recovery must be the reload, not a re-import.
  for (let attempt = 0; attempt < 10; attempt++) {
    await cleanTitle(page);
    // Block the rules content's chunk (dev server: the module request). Abort,
    // not 404: both fail the import the same way.
    await page.route("**/src/lib/components/RulesReference.svelte**", (route) => route.abort());
    await page.getByRole("button", { name: "How to play" }).click();
    const dialog = page.getByRole("dialog", { name: "How to play" });
    await expect(dialog.getByRole("alert")).toContainText("could not be loaded");
    const reload = dialog.getByRole("button", { name: "Reload the page" });
    await expect(reload).toBeVisible();
    // Unblock, then reload: after the reload the chunk loads and fills the dialog.
    await page.unroute("**/src/lib/components/RulesReference.svelte**");
    await Promise.all([page.waitForNavigation(), reload.click()]);
    await page.getByRole("button", { name: "How to play" }).click();
    await expect(page.getByRole("dialog", { name: "How to play" })).toContainText("Holdings (Manors and Strongholds) each raise Banners");
  }
});

test("when only the tutorial texts' chunk fails, the match view says so and reload recovers the real lesson", async ({ page }) => {
  await cleanTitle(page);
  // Block only the en-lazy texts chunk; the match view's part awaits it, so the
  // whole part reports the failure instead of the coach showing raw keys.
  await page.route("**/en-lazy*", (route) => route.abort());
  await page.getByRole("button", { name: "Tutorial" }).click();
  await expect(page.locator("p.version[role='status']")).toContainText("could not be loaded");
  const reload = page.getByRole("button", { name: "Reload the page" });
  await expect(reload).toBeVisible();
  await page.unroute("**/en-lazy*");
  await Promise.all([page.waitForNavigation(), reload.click()]);
  await page.getByRole("button", { name: "Tutorial" }).click();
  // The first lesson's real text, not the raw key "tutorial.1".
  await expect(page.locator(".coach")).toContainText("Holdings (Manors and Strongholds) each raise Banners");
  await expect(page.locator(".coach")).not.toContainText("tutorial.");
});

test("the match screen loads when a game starts", async ({ page }) => {
  await cleanTitle(page);
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("lazy-e2e");
  await page.getByRole("button", { name: "Begin" }).click();
  // The board appears once the match view's chunk has arrived.
  await expect(page.locator("svg.board")).toBeVisible();
  await expect(page.locator(".round")).toBeVisible();
});

test("the online lobby loads when Play online is opened", async ({ page }) => {
  await cleanTitle(page);
  await page.getByRole("button", { name: "Play online" }).click();
  // The lobby's own chunk renders its panel (the guest session itself may fail
  // against the dev server — that is a server error, not a missing chunk).
  await expect(page.getByRole("heading", { name: "Play online" })).toBeVisible();
});

test("the licences load inside Settings", async ({ page }) => {
  await cleanTitle(page);
  await page.getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  // The licences part's chunk arrived and rendered its list.
  await expect(dialog).toContainText("Third-party notices");
});
