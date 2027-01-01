import { expect, test, type Page } from "@playwright/test";

// Keyboard play: game actions (setup placements, Banner assignment, end turn,
// the computer's turns, back to you) are played using only Tab/Enter/Space/
// Escape. The New Game form (player count, seed, Begin) is filled with mouse
// check/click/fill — the test name says so rather than claiming full
// keyboard-only play. Records what has focus after every step.
//
// A fixed seed makes the run deterministic. No programmatic .focus()/.blur()
// is used during game actions: every focus move there is caused by a key press.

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

/** Presses Enter on any open dialog's first button, using only the keyboard. */
async function clearDialog(page: Page): Promise<void> {
  const dialog = page.getByRole("dialog");
  if (!(await dialog.count())) return;
  // Tab into the dialog and press Enter on the first button.
  await tabUntil(page, (d) => d.includes("button") || d.includes("dialog"), 10);
  await press(page, "Enter", "dialog-button");
}

// Game actions (setup placements, Banner assignment, end turn) are played with
// Tab/Enter only. Game creation (New Game form: player count, seed, Begin) uses
// mouse check/click/fill — renaming the test to say so rather than claiming
// full keyboard-only play.
test("keyboard play: game actions use Tab/Enter only (setup form uses mouse)", async ({ page }) => {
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

  // --- New game form: fixed seed for determinism, 2 players (1 human + 1 AI).
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("e2e-keyboard-round-v2");
  await page.getByLabel("Starting cards and regular draws").uncheck({ force: true });

  const foundBegin = await tabUntil(page, (d) => d.includes("Begin"), 60);
  expect(foundBegin, "reached Begin button by Tab").toBe(true);
  await press(page, "Enter", "activate-begin");

  // --- Wait for the game screen.
  await expect(page.locator(".game")).toBeVisible({ timeout: 10_000 });

  // --- Setup phase: place Manors, free Routes, starting Banners.
  for (let guard = 0; guard < 80; guard++) {
    if (await inMainPhase(page)) break;
    await clearDialog(page);
    const ps = await phaseStatus(page);

    if (/place a Manor|free Route/i.test(ps)) {
      const found = await tabUntil(page, (d) => d.includes("g[button]"), 150);
      if (found) await press(page, "Enter", "place-piece");
      else { await page.waitForTimeout(300); continue; }
    } else if (/starting Banners|assign your starting/i.test(ps)) {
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
      await page.waitForTimeout(400);
    }
  }

  // --- Verify we reached the main phase.
  await expect(page.getByRole("button", { name: /Assign Banners/ })).toBeVisible({ timeout: 15_000 });

  // --- Enter the Banner Assignment phase and end the turn.
  const foundAssign = await tabUntil(page, (d) => d.includes("Assign Banners"), 300);
  expect(foundAssign, "reached Assign Banners by Tab").toBe(true);
  await press(page, "Enter", "activate-assign-banners");
  // The phase guard deliberately delays activation. Keyboard focus returns
  // to the safe Back button, one reverse tab away from ending the turn.
  await expect(page.getByRole("button", { name: /Back to actions/ })).toBeFocused();
  await press(page, "Shift+Tab", "reach-end-turn");
  await expect(page.getByRole("button", { name: /End Turn/ })).toBeFocused();
  await press(page, "Enter", "end-turn");
  await page.waitForTimeout(300);
  await clearDialog(page);

  // --- The computer's turn: wait for control to return to the human.
  await expect(page.getByRole("button", { name: /Assign Banners/ })).toBeVisible({ timeout: 60_000 });

  // --- Report (numbers are logged for reference, not asserted — they depend
  // on the random game state even with a fixed seed, because the AI's choices
  // and the resulting DOM changes affect tab order).
  const finalFocus = await focusedDesc(page);
  console.log(`\n=== Keyboard-only round: ${keyCount} key presses ===`);
  console.log(`Final focus after computer's turn: ${finalFocus}`);
  console.log(`Steps recorded: ${steps.length}`);

  // The round completed: we are back in the main phase.
  expect(await inMainPhase(page)).toBe(true);
});

test("skip link: first Tab reaches it, Enter jumps to actions", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, rivalChatter: false, bannerWarning: false, pauseOnCardPlay: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();

  // Start a game with a fixed seed.
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("e2e-skip-link");
  await page.getByLabel("Starting cards and regular draws").uncheck({ force: true });
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.locator(".game")).toBeVisible({ timeout: 10_000 });

  // Dismiss any privacy curtain or setup dialog.
  for (let i = 0; i < 10; i++) {
    const curtain = page.getByRole("button", { name: "Tap to begin turn" });
    if (await curtain.count()) {
      await curtain.click().catch(() => undefined);
      await page.waitForTimeout(300);
      continue;
    }
    const dialog = page.getByRole("dialog");
    if (await dialog.count()) {
      const btn = dialog.getByRole("button").first();
      if (await btn.count()) await btn.click().catch(() => undefined);
      await page.waitForTimeout(300);
      continue;
    }
    break;
  }

  // Wait for the skip link to be attached to the DOM.
  const skipLink = page.locator(".skip-link");
  await skipLink.waitFor({ state: "attached", timeout: 10_000 });
  await expect(skipLink).toHaveCount(1);

  // Tab from the top of the document: the skip link must be first.
  // (Focus starts on body after page load.)
  await page.keyboard.press("Tab");
  const firstFocus = await focusedDesc(page);
  expect(firstFocus).toContain("Skip to actions");

  // Activate the skip link. The click handler explicitly focuses #actions.
  await page.keyboard.press("Enter");
  await page.waitForTimeout(100);

  // Focus must now be on the #actions container itself. This is the core
  // skip-link behavior: keyboard users jump from the top of the page
  // straight to the action bar, skipping 111+ board tab stops.
  const afterEnter = await focusedDesc(page);
  const onActions = await page.evaluate(() => {
    const el = document.activeElement;
    return el?.id === "actions";
  });
  expect(onActions, `expected focus on #actions, got: ${afterEnter}`).toBe(true);
});
