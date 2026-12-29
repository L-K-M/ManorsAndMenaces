import { expect, test, type Page } from "@playwright/test";

// Parts a first view does not need load only when opened: the match screen,
// the online lobby, the rules dialog (with the tutorial texts), the licences.
// A part that fails to load says so and offers a retry.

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

test("a part that cannot load says so and the retry loads it", async ({ page }) => {
  await cleanTitle(page);
  // Block the rules content's chunk (dev server: the module request).
  await page.route("**/src/lib/components/RulesReference.svelte**", (route) => route.abort());
  await page.getByRole("button", { name: "How to play" }).click();
  const dialog = page.getByRole("dialog", { name: "How to play" });
  await expect(dialog.getByRole("alert")).toContainText("could not be loaded");
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
  // Unblock and retry: the content arrives.
  await page.unroute("**/src/lib/components/RulesReference.svelte**");
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toContainText("Holdings (Manors and Strongholds) each raise Banners");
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
