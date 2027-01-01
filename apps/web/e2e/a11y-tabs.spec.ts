import { expect, test, type Page } from "@playwright/test";

// Side panel tabs: WAI-ARIA tabs pattern with arrow-key navigation.

async function startVsAi(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, rivalChatter: false, bannerWarning: false, pauseOnCardPlay: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("e2e-tabs");
  // No cards: avoids Counterspell and played-card dialogs during setup.
  await page.getByLabel("Starting cards and regular draws").uncheck({ force: true });
  await page.getByRole("button", { name: "Begin" }).click();
  // Wait for the game screen: the side panel tabs are visible on desktop.
  await expect(page.getByRole("tablist")).toBeVisible({ timeout: 15_000 });
}

test.describe("side panel tabs", () => {
  test("tabs expose the WAI-ARIA tabs pattern", async ({ page }) => {
    await startVsAi(page);

    const tablist = page.getByRole("tablist");
    await expect(tablist).toBeVisible();

    const tabs = page.getByRole("tab");
    await expect(tabs).toHaveCount(3);

    // Each tab has an id and roving tabindex. Only the selected tab has
    // aria-controls, and its target must exist in the DOM.
    for (const name of ["Players", "Quests", "Chronicle"]) {
      const tab = page.getByRole("tab", { name });
      await expect(tab).toHaveAttribute("id");
      const selected = await tab.getAttribute("aria-selected");
      if (selected === "true") {
        // Selected tab: aria-controls must point to an existing tabpanel.
        const controls = await tab.getAttribute("aria-controls");
        expect(controls).toBeTruthy();
        const target = page.locator(`#${controls}`);
        await expect(target).toHaveCount(1);
        await expect(target).toHaveAttribute("role", "tabpanel");
      } else {
        // Unselected tab: aria-controls must be absent (the panel doesn't exist).
        await expect(tab).not.toHaveAttribute("aria-controls");
      }
    }

    // Only the selected tab is in the tab order.
    const selected = page.getByRole("tab", { selected: true });
    await expect(selected).toHaveAttribute("tabindex", "0");
    const unselected = page.getByRole("tab", { selected: false });
    for (let i = 0; i < (await unselected.count()); i++) {
      await expect(unselected.nth(i)).toHaveAttribute("tabindex", "-1");
    }

    // The panel is a tabpanel labelled by the selected tab.
    const panel = page.getByRole("tabpanel");
    await expect(panel).toBeVisible();
    const selectedId = await selected.getAttribute("id");
    await expect(panel).toHaveAttribute("aria-labelledby", selectedId!);
  });

  test("arrow keys move between tabs and update the panel", async ({ page }) => {
    await startVsAi(page);

    // Dismiss any privacy curtain or dialog that blocks the panel.
    const curtain = page.getByRole("button", { name: "Tap to begin turn" });
    if (await curtain.count()) await curtain.click().catch(() => undefined);

    // Focus the selected tab (Players by default) via keyboard, not click,
    // so a blocking dialog does not matter.
    const players = page.getByRole("tab", { name: "Players" });
    await players.focus();
    await expect(players).toBeFocused();

    // ArrowRight moves to Quests and selects it.
    await page.keyboard.press("ArrowRight");
    const quests = page.getByRole("tab", { name: "Quests" });
    await expect(quests).toBeFocused();
    await expect(quests).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-quests");

    // ArrowRight again moves to Chronicle.
    await page.keyboard.press("ArrowRight");
    const chronicle = page.getByRole("tab", { name: "Chronicle" });
    await expect(chronicle).toBeFocused();
    await expect(chronicle).toHaveAttribute("aria-selected", "true");

    // ArrowRight wraps around to Players.
    await page.keyboard.press("ArrowRight");
    await expect(players).toBeFocused();
    await expect(players).toHaveAttribute("aria-selected", "true");

    // ArrowLeft wraps backwards to Chronicle.
    await page.keyboard.press("ArrowLeft");
    await expect(chronicle).toBeFocused();

    // Home jumps to the first tab.
    await page.keyboard.press("Home");
    await expect(players).toBeFocused();

    // End jumps to the last tab.
    await page.keyboard.press("End");
    await expect(chronicle).toBeFocused();
  });

  test("clicking a tab still works and updates the panel", async ({ page }) => {
    await startVsAi(page);

    const curtain = page.getByRole("button", { name: "Tap to begin turn" });
    if (await curtain.count()) await curtain.click().catch(() => undefined);

    await page.getByRole("tab", { name: "Chronicle" }).click();
    await expect(page.getByRole("tab", { name: "Chronicle" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-log");

    await page.getByRole("tab", { name: "Quests" }).click();
    await expect(page.getByRole("tab", { name: "Quests" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "tab-quests");
  });
});
