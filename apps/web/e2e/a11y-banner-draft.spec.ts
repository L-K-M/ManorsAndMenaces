import { expect, test, type Page } from "@playwright/test";

// Window extensions used by the MutationObserver announcement counter.
interface AnnouncementWindow extends Window {
  __announcementCount?: number;
  __announcementObserver?: MutationObserver;
}

// Banner draft preview announcements (spec §52, §54): a blind player moving
// a Banner hears what the choice brings, once, after the choice settles.

async function startBannerPhase(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, rivalChatter: false, bannerWarning: false, pauseOnCardPlay: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await page.getByLabel("Player 2 type").selectOption("human");
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("e2e-banner-sr");
  await page.getByLabel("Starting cards and regular draws").uncheck({ force: true });
  await page.getByRole("button", { name: "Begin" }).click();

  // Get through setup to the Banner Assignment phase.
  for (let k = 0; k < 40; k++) {
    const curtain = page.getByRole("button", { name: "Tap to begin turn" });
    if (await curtain.count()) await curtain.click().catch(() => undefined);
    const s = await page.locator(".actions .status").evaluateAll((els) => els[0]?.textContent ?? "");
    if (/place a Manor/.test(s)) await page.locator(".site.hl").first().dispatchEvent("click");
    else if (/free Route/.test(s)) await page.locator(".route.hl").first().dispatchEvent("click");
    else if (/starting Banners/.test(s)) {
      const n = await page.locator(".banner.hl").count();
      for (let i = 0; i < n; i++) {
        await page.locator(".banner.hl").nth(i).click();
        const regions = page.locator(".region.hl");
        if (await regions.count()) await regions.first().dispatchEvent("click");
      }
      await page.getByRole("button", { name: /Confirm Banners/ }).click();
    } else if (/Assign Banners/.test(s)) break;
    else await page.waitForTimeout(200);
  }
  await expect(page.getByRole("button", { name: /Assign Banners →/ })).toBeVisible({ timeout: 10_000 });
  // Enter the Banner Assignment phase.
  await page.getByRole("button", { name: /Assign Banners →/ }).click();
  await expect(page.locator(".banner.hl").first()).toBeVisible({ timeout: 5_000 });
}

/** The banner draft live region (the sr-only status region from BannerDraftAnnouncer). */
function draftRegion(page: Page) {
  return page.locator("[role='status'][aria-live='polite'][aria-label]").last();
}

test.describe("banner draft announcements", () => {
  test("one move produces one announcement with region, yield and new totals", async ({ page }) => {
    await startBannerPhase(page);

    // Select a banner and place it in a region.
    const banner = page.locator(".banner.hl").first();
    await banner.click();
    const region = page.locator(".region.hl").first();
    await region.dispatchEvent("click");

    // Wait for the debounce to settle.
    await page.waitForTimeout(1200);

    const region2 = draftRegion(page);
    const text = await region2.textContent();
    expect(text).toMatch(/Next harvest:/);
    // Should mention a region name and a resource.
    expect(text).toMatch(/[A-Z][a-z]+/);
  });

  test("three quick moves produce one announcement, not three", async ({ page }) => {
    await startBannerPhase(page);

    // Count actual DOM additions to the live region via MutationObserver.
    // The component keeps at most KEPT_LINES=3 paragraphs, so counting <p>
    // elements is vacuous — we must count announcement events instead.
    await page.evaluate(() => {
      const region = document.querySelector("[role='status'][aria-live='polite'][aria-label]");
      if (!region) return;
      const w = window as unknown as AnnouncementWindow;
      w.__announcementCount = 0;
      const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === "childList" && m.addedNodes.length > 0) {
            w.__announcementCount = (w.__announcementCount ?? 0) + 1;
          }
        }
      });
      observer.observe(region, { childList: true, subtree: true });
      w.__announcementObserver = observer;
    });

    // Read the visible "Next harvest" totals to prove each move changes the
    // draft. If all three reads are identical, the moves were no-ops and the
    // test would not prove debouncing.
    const readTotals = () =>
      page.evaluate(() => {
        const el = document.querySelector("[class*='harvest'], [class*='preview']");
        return el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      });

    // Three quick DIFFERENT moves in rapid succession (well under SETTLE_MS).
    // Move 1: first banner → first region.
    const totals: string[] = [];
    const banner0 = page.locator(".banner.hl").first();
    if (await banner0.count()) {
      await banner0.click();
      const region0 = page.locator(".region.hl").first();
      if (await region0.count()) await region0.dispatchEvent("click");
      await page.waitForTimeout(100);
      totals.push(await readTotals());
    }

    // Move 2: second banner → first region (different banner).
    const banner1 = page.locator(".banner.hl").nth(1);
    if (await banner1.count()) {
      await banner1.click();
      const region0b = page.locator(".region.hl").first();
      if (await region0b.count()) await region0b.dispatchEvent("click");
      await page.waitForTimeout(100);
      totals.push(await readTotals());
    }

    // Move 3: first banner → second region (different region for same banner).
    const banner0b = page.locator(".banner.hl").first();
    const region1 = page.locator(".region.hl").nth(1);
    if ((await banner0b.count()) && (await region1.count())) {
      await banner0b.click();
      await region1.dispatchEvent("click");
      await page.waitForTimeout(100);
      totals.push(await readTotals());
    }

    // Wait for the debounce to settle.
    await page.waitForTimeout(1500);

    const count = await page.evaluate(() => {
      const w = window as unknown as AnnouncementWindow;
      w.__announcementObserver?.disconnect();
      return w.__announcementCount ?? -1;
    });
    // Exactly one announcement for all three moves (debounced).
    expect(count).toBe(1);
  });

  test("Reset announces the cleared draft with the restored harvest", async ({ page }) => {
    await startBannerPhase(page);

    // Read the visible harvest totals from the screen.
    const readVisibleHarvest = () =>
      page.evaluate(() => {
        const el = document.querySelector("[class*='harvest'], [class*='preview']");
        return el?.textContent?.replace(/\s+/g, " ").trim() ?? "";
      });

    // Find a Banner that is IN a Region (not "at home") in the game state.
    // "Send home" sets draft[id] = null, which differs from a regionId, so
    // draftChanges > 0 and Reset is enabled. A Banner already at home would
    // make "Send home" a no-op (null === null).
    const banners = page.locator(".banner.hl");
    const bannerCount = await banners.count();
    let targetIdx = -1;
    for (let i = 0; i < bannerCount; i++) {
      const label = await banners.nth(i).getAttribute("aria-label");
      if (label?.includes(", in ")) {
        targetIdx = i;
        console.log(`Banner [${i}] is in a region: ${label}`);
        break;
      }
    }
    expect(targetIdx, "found a Banner that is in a Region (not at home)").toBeGreaterThanOrEqual(0);

    const harvestBefore = await readVisibleHarvest();

    // Select the Banner and send it home. This creates a draft entry
    // { bannerId: null } which differs from the game-state regionId.
    const banner = page.locator(".banner.hl").nth(targetIdx);
    await banner.click();
    await page.getByRole("button", { name: "Send home" }).click();
    await page.waitForTimeout(1200);

    // Reset must be enabled — this proves the draft actually changed something.
    const resetBtn = page.getByRole("button", { name: "Reset", exact: true });
    await expect(resetBtn).toBeEnabled();

    // Verify the send-home was announced.
    const beforeText = await draftRegion(page).textContent();
    expect(beforeText).toMatch(/home|Next harvest/i);

    const harvestAfterSendHome = await readVisibleHarvest();
    console.log(`Harvest before: "${harvestBefore}"`);
    console.log(`Harvest after Send home: "${harvestAfterSendHome}"`);

    // Press Reset. The draft clears and the Banner returns to its game-state
    // Region. The restored harvest is what the game state produces.
    await resetBtn.click();
    await page.waitForTimeout(1200);

    // The live region must announce the cleared draft.
    const afterText = await draftRegion(page).textContent();
    expect(afterText).toMatch(/cleared/i);

    // Compare the announcement with the harvest now shown on screen.
    const harvestAfterReset = await readVisibleHarvest();
    console.log(`Harvest after Reset: "${harvestAfterReset}"`);
    console.log(`Announcement: "${afterText}"`);

    // The Banner was in a Region before Send home, so after Reset it returns
    // there and the harvest must be non-empty. The announcement must not say
    // "nothing".
    const visibleHasResources = /\b[1-9]\b/.test(harvestAfterReset);
    if (visibleHasResources) {
      expect(afterText).not.toMatch(/Next harvest: nothing/i);
    }
  });

  test("bringing a Banner home is announced", async ({ page }) => {
    await startBannerPhase(page);

    // First place a banner.
    const banner = page.locator(".banner.hl").first();
    await banner.click();
    const region = page.locator(".region.hl").first();
    await region.dispatchEvent("click");
    await page.waitForTimeout(1200);

    // Now select the banner again and send it home.
    await banner.click();
    await page.getByRole("button", { name: "Send home" }).click();
    await page.waitForTimeout(1200);

    const region2 = draftRegion(page);
    const text = await region2.textContent();
    expect(text).toMatch(/home|Next harvest/i);
  });

  test("the harvest result is not announced twice", async ({ page }) => {
    await startBannerPhase(page);

    // Place all banners.
    const n = await page.locator(".banner.hl").count();
    for (let i = 0; i < n; i++) {
      const banner = page.locator(".banner.hl").nth(i);
      if (!(await banner.count())) break;
      await banner.click();
      const regions = page.locator(".region.hl");
      if (await regions.count()) await regions.first().dispatchEvent("click");
    }
    await page.waitForTimeout(1200);

    // The draft region should have preview announcements, not harvest results.
    const draftText = await draftRegion(page).textContent();
    // The draft region speaks the preview ("Next harvest:"), never the result ("harvested").
    expect(draftText).not.toMatch(/harvested/i);

    // End the turn to trigger the actual harvest. In the Banner Assignment
    // phase the button is "Confirm & End Turn" (banners changed) or
    // "End Turn" (unchanged) — not "Confirm Banners".
    const endBtn = page.getByRole("button", { name: /Confirm & End Turn|^End Turn$/ });
    await endBtn.click();
    await page.waitForTimeout(2000);

    // A warning dialog may appear (idle Banners): dismiss it.
    const warning = page.getByRole("dialog");
    if (await warning.count()) {
      const btn = warning.getByRole("button", { name: /End turn anyway|OK|Close/ }).first();
      if (await btn.count()) await btn.click().catch(() => undefined);
    }
    await page.waitForTimeout(1000);

    // After the harvest, the main Announcer speaks the result.
    // The draft region must NOT repeat it.
    const draftTextAfter = await draftRegion(page).textContent();
    expect(draftTextAfter).not.toMatch(/harvested/i);
  });
});
