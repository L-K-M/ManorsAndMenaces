import { expect, test, type Page } from "@playwright/test";

// Keyboard-only round: play from the title screen through setup and one
// complete round (assign Banners, end turn, the computer's turns, back to
// you) using only the keyboard — Tab, Enter, Space, Escape. Records what has
// focus after every step and counts key presses, so the skip link and focus
// fixes can be measured against main.

interface Step {
  name: string;
  keys: number;
  focus: string;
}

const steps: Step[] = [];
let keyCount = 0;

/** Describes the focused element as "tag[role] label". */
async function focusedDesc(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "body";
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") ?? "";
    const label = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 60) ?? "";
    return `${tag}${role ? `[${role}]` : ""} ${label}`.trim();
  });
}

/** Presses a key, counts it, and records what has focus afterwards. */
async function press(page: Page, key: string, label: string): Promise<string> {
  await page.keyboard.press(key);
  keyCount++;
  const focus = await focusedDesc(page);
  steps.push({ name: label, keys: keyCount, focus });
  return focus;
}

/** Tabs forward until the focused element matches, or maxTabs is reached. */
async function tabUntil(page: Page, predicate: (desc: string) => boolean, maxTabs = 300): Promise<boolean> {
  for (let i = 0; i < maxTabs; i++) {
    const desc = await press(page, "Tab", `tab-${i}`);
    if (predicate(desc)) return true;
  }
  return false;
}

/** The phase instruction line inside the action bar ("Alice: place a Manor"). */
async function phaseStatus(page: Page): Promise<string> {
  const el = page.locator(".actions .status").first();
  return (await el.count()) ? ((await el.textContent()) ?? "") : "";
}

/** True when the main phase action bar is showing (setup is complete). */
async function inMainPhase(page: Page): Promise<boolean> {
  return (await page.getByRole("button", { name: /Assign Banners/ }).count()) > 0;
}

/** Presses Enter on any open dialog's first button. */
async function clearDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog");
  if (!(await dialog.count())) return;
  const btn = dialog.getByRole("button").first();
  if (await btn.count()) {
    await btn.focus().catch(() => undefined);
    await press(page, "Enter", "dialog-button");
  } else {
    await press(page, "Escape", "dialog-escape");
  }
}

test("keyboard-only: title screen through one complete round", async ({ page }) => {
  test.setTimeout(120_000);
  steps.length = 0;
  keyCount = 0;

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, rivalChatter: false, bannerWarning: false, pauseOnCardPlay: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();

  // --- Title screen: Tab to "New game" and activate.
  const foundNewGame = await tabUntil(page, (d) => d.includes("New game"), 20);
  expect(foundNewGame, "reached New game button by Tab").toBe(true);
  await press(page, "Enter", "activate-new-game");
  await page.waitForTimeout(300);

  // --- New game form: use the defaults (3 players, 1 human + 2 computer).
  const foundBegin = await tabUntil(page, (d) => d.includes("Begin"), 60);
  expect(foundBegin, "reached Begin button by Tab").toBe(true);
  await press(page, "Enter", "activate-begin");

  // --- Wait for the game screen.
  await expect(page.locator(".game")).toBeVisible({ timeout: 10_000 });

  // --- Skip link check: is it the first tabbable element?
  const skipLinkExists = (await page.locator(".skip-link").count()) > 0;
  let skipLinkWorks = false;
  if (skipLinkExists) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const first = await press(page, "Tab", "tab-to-skip-link");
    skipLinkWorks = first.includes("Skip to actions");
    if (skipLinkWorks) {
      await press(page, "Enter", "activate-skip-link");
    }
  }

  // --- Setup phase: place Manors, free Routes, starting Banners.
  // During setup the highlighted board entities are the only tabbable ones.
  for (let guard = 0; guard < 80; guard++) {
    if (await inMainPhase(page)) break;
    await clearDialog(page);
    const ps = await phaseStatus(page);

    if (/place a Manor|free Route/i.test(ps)) {
      // Tab to any highlighted board entity (g[button]) and press Enter.
      const found = await tabUntil(page, (d) => d.includes("g[button]"), 150);
      if (found) await press(page, "Enter", "place-piece");
      else { await page.waitForTimeout(300); continue; }
    } else if (/starting Banners|assign your starting/i.test(ps)) {
      // Select each highlighted Banner and assign it to a Region.
      for (let b = 0; b < 5; b++) {
        const foundBanner = await tabUntil(page, (d) => d.includes("g[button]") && /banner/i.test(d), 150);
        if (!foundBanner) break;
        await press(page, "Enter", `select-banner-${b}`);
        await page.waitForTimeout(150);
        const foundRegion = await tabUntil(page, (d) => d.includes("g[button]") && /region/i.test(d), 150);
        if (foundRegion) await press(page, "Enter", `assign-region-${b}`);
        else break;
        await page.waitForTimeout(150);
      }
      const foundConfirm = await tabUntil(page, (d) => d.includes("Confirm Banners"), 150);
      if (foundConfirm) await press(page, "Enter", "confirm-banners");
    } else {
      // The computer is taking its setup turns: wait.
      await page.waitForTimeout(400);
    }
  }

  // --- Verify we reached the main phase.
  await expect(page.getByRole("button", { name: /Assign Banners/ })).toBeVisible({ timeout: 15_000 });

  // --- Measure: tabs from current focus to "Assign Banners".
  const tabsBefore = keyCount;
  const foundAssign = await tabUntil(page, (d) => d.includes("Assign Banners"), 300);
  const tabsToAssign = keyCount - tabsBefore;
  expect(foundAssign, "reached Assign Banners by Tab").toBe(true);
  await press(page, "Enter", "activate-assign-banners");
  await page.waitForTimeout(300);

  // --- End the turn.
  const foundEnd = await tabUntil(page, (d) => /End Turn|Confirm & End Turn/.test(d), 100);
  expect(foundEnd, "reached End Turn by Tab").toBe(true);
  await press(page, "Enter", "end-turn");
  await page.waitForTimeout(300);
  await clearDialog(page);

  // --- The computer's turns: wait for control to return to the human.
  await expect(page.getByRole("button", { name: /Assign Banners/ })).toBeVisible({ timeout: 60_000 });

  // --- Measure focus and tabs after the computer's turns.
  const finalFocus = await focusedDesc(page);
  const tabsBefore2 = keyCount;
  const foundAssign2 = await tabUntil(page, (d) => d.includes("Assign Banners"), 300);
  const tabsToAssignAfterAI = keyCount - tabsBefore2;

  // --- Report.
  console.log(`\n=== Keyboard-only round: ${keyCount} key presses ===`);
  console.log(`Skip link in DOM: ${skipLinkExists}`);
  console.log(`Skip link reached by first Tab: ${skipLinkWorks}`);
  console.log(`Tabs to Assign Banners (first time): ${tabsToAssign}`);
  console.log(`Tabs to Assign Banners (after AI turns): ${tabsToAssignAfterAI}`);
  console.log(`Final focus after computer's turns: ${finalFocus}`);
  console.log(`Steps recorded: ${steps.length}`);
  console.log(`--- First 10 steps ---`);
  for (const s of steps.slice(0, 10)) console.log(`  ${s.keys}: ${s.name} -> ${s.focus}`);
  console.log(`  ...`);
  console.log(`--- Last 10 steps ---`);
  for (const s of steps.slice(-10)) console.log(`  ${s.keys}: ${s.name} -> ${s.focus}`);

  expect(foundAssign2, "reached Assign Banners after AI turns").toBe(true);
  expect(await inMainPhase(page)).toBe(true);
});
