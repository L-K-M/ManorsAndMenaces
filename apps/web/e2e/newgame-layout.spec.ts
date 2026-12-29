import { expect, test, type Page } from "@playwright/test";

// New Game on a wide screen (NewGame.svelte): the form is laid out to fit
// the screen, so Begin is in sight as soon as the panel opens. On narrower
// screens the single column scrolls, as layout.spec.ts checks.

/**
 * Viewports of common displays with the browser's chrome taken off the
 * height. On the roomier two the whole form is on screen at once; on the
 * shortest, a small laptop, the explanatory notes scroll inside the panel.
 */
const WIDE = [
  [1366, 657, false],
  [1440, 789, true],
  [1920, 969, true],
] as const;

/** The panel needs no scrolling of its own: everything it holds is on screen. */
async function expectPanelToFit(page: Page) {
  const fits = await page.locator("section.panel").evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
  expect(fits, "the New Game panel would have to scroll").toBe(true);
}

for (const [width, height, whole] of WIDE) {
  test(`at ${width}x${height} New Game fits the screen for three and four players`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page.getByRole("button", { name: "New game" }).click();
    for (const players of [3, 4]) {
      await page.getByRole("radio", { name: String(players), exact: true }).check({ force: true });
      // Seen as the player sees it, before any scrolling.
      await expect(page.getByRole("button", { name: "Begin" })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("combobox", { name: "Island", exact: true })).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("radio", { name: /Core/ })).toBeInViewport({ ratio: 1 });
      if (whole) await expectPanelToFit(page);
    }
    // The panel stays inside the screen: the page itself does not scroll.
    const scrolls = await page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);
    expect(scrolls).toBe(false);
  });
}

test("Advanced open on a short screen keeps Begin in sight", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 657 });
  await page.goto("/");
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
  await page.getByText("Advanced").click();
  await expect(page.getByLabel(/Seed/)).toBeVisible();
  // The options can call for scrolling the panel; Begin never leaves the screen.
  await expect(page.getByRole("button", { name: "Begin" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Back" })).toBeInViewport({ ratio: 1 });
  await page.getByLabel(/Seed/).fill("advanced-e2e");
  await page.getByRole("checkbox", { name: /Sealed Charges/ }).check();
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.locator(".round")).toBeVisible();
});

test("at large text the wide layout waits for a window with room for it", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("mm.settings.v1", JSON.stringify({ textScale: 1.5 })));
  await page.reload();
  // Every rem is half as large again: 1400 px keeps the single column, whose controls then stay whole.
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
  await expect(page.locator("section.panel")).not.toHaveClass(/wide/);
  for (const n of [1, 2, 3, 4]) {
    const group = page.getByRole("group", { name: `Player ${n}`, exact: true });
    const inside = await group.evaluate((el) => {
      const outer = el.getBoundingClientRect();
      return [...el.querySelectorAll("input, select, q")].every((child) => {
        const box = child.getBoundingClientRect();
        return box.left >= outer.left && box.right <= outer.right && box.top >= outer.top && box.bottom <= outer.bottom;
      });
    });
    expect(inside, `player ${n}'s controls leave their group`).toBe(true);
  }
  // Room enough, and the seats share a row again.
  await page.setViewportSize({ width: 1920, height: 969 });
  await expect(page.locator("section.panel")).toHaveClass(/wide/);
  await expect(page.getByRole("button", { name: "Begin" })).toBeInViewport({ ratio: 1 });
  await expectPanelToFit(page);
});

test("Back and Begin keep a gap in the wide footer", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 657 });
  await page.goto("/");
  await page.getByRole("button", { name: "New game" }).click();
  const back = (await page.getByRole("button", { name: "Back" }).boundingBox())!;
  const begin = (await page.getByRole("button", { name: "Begin" }).boundingBox())!;
  // Side by side there, they keep at least 0.6 rem between them.
  expect(Math.round(begin.x - (back.x + back.width))).toBeGreaterThanOrEqual(10);
});
