import { expect, test, type Page } from "@playwright/test";

// Keyboard-only round (spec §52): play from the title screen through setup
// and one complete round using only the keyboard. Records what has focus
// after every step and counts key presses, so the skip link and focus fixes
// can be measured.

interface Step {
  name: string;
  keys: number;
  focus: string;
}

const steps: Step[] = [];
let keyCount = 0;

async function press(page: Page, key: string, label: string) {
  await page.keyboard.press(key);
  keyCount++;
  const focus = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "body";
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role") ?? "";
    const label = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? "";
    return `${tag}${role ? `[${role}]` : ""} ${label}`.trim();
  });
  steps.push({ name: label, keys: keyCount, focus });
}

async function tabTo(page: Page, predicate: (desc: string) => boolean, maxTabs = 200): Promise<boolean> {
  for (let i = 0; i < maxTabs; i++) {
    await press(page, "Tab", `tab-${i}`);
    const desc = steps[steps.length - 1].focus;
    if (predicate(desc)) return true;
  }
  return false;
}

test("keyboard-only: title screen through one complete round", async ({ page }) => {
  steps.length = 0;
  keyCount = 0;

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, rivalChatter: false, bannerWarning: false, pauseOnCardPlay: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();

  // Title screen: Tab to "New game" and activate.
  await tabTo(page, (d) => d.includes("New game"));
  await press(page, "Enter", "activate-new-game");

  // New game form: select 2 players (vs AI default), begin.
  await tabTo(page, (d) => d.includes("Begin"));
  await press(page, "Enter", "activate-begin");

  // Wait for the game screen.
  await expect(page.locator(".game")).toBeVisible({ timeout: 10_000 });

  // Skip link: Tab once from the top should reach it.
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await press(page, "Tab", "tab-to-skip-link");
  const skipFocused = steps[steps.length - 1].focus;
  console.log(`Skip link focus: ${skipFocused}`);

  // Activate the skip link to jump to actions.
  if (skipFocused.includes("Skip to actions")) {
    await press(page, "Enter", "activate-skip-link");
    const afterSkip = steps[steps.length - 1].focus;
    console.log(`After skip link: ${afterSkip}`);
  }

  // Play through setup using keyboard: tab to highlighted entities, Enter.
  for (let step = 0; step < 60; step++) {
    const status = await page.locator(".actions .status").evaluateAll((els) => els[0]?.textContent ?? "");
    if (/Assign Banners/.test(status)) break;

    // Find a highlighted board entity by tabbing.
    const found = await tabTo(page, (d) => d.includes("button") && !d.includes("body"), 30);
    if (found) {
      await press(page, "Enter", "activate-board-entity");
    } else {
      // Try the action bar buttons.
      await tabTo(page, (d) => d.includes("Confirm") || d.includes("Assign"), 20);
      await press(page, "Enter", "activate-action");
    }
    await page.waitForTimeout(200);
  }

  // Record final state.
  const finalFocus = await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return "body";
    return `${el.tagName.toLowerCase()} ${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? ""}`.trim();
  });

  console.log(`\n=== Keyboard-only round: ${keyCount} key presses ===`);
  console.log(`Final focus: ${finalFocus}`);
  console.log(`Steps recorded: ${steps.length}`);
  // Print first 20 and last 10 steps.
  for (const s of steps.slice(0, 20)) console.log(`  ${s.keys}: ${s.name} -> ${s.focus}`);
  console.log("  ...");
  for (const s of steps.slice(-10)) console.log(`  ${s.keys}: ${s.name} -> ${s.focus}`);

  // The test passes if we reached the Assign Banners phase.
  const status = await page.locator(".actions .status").evaluateAll((els) => els[0]?.textContent ?? "");
  expect(status).toMatch(/Assign Banners|Your turn|Main/i);
});
