import { expect, test } from "@playwright/test";
import { pick } from "./pick";
import { setPlayerType } from "./seats";

// Named AI rivals: New Game seats distinct rivals with portraits, and a
// rival introduces itself with a quip when it builds its first Manor.

test("computer seats are distinct named rivals who quip when they build", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "3", exact: true }).check({ force: true });

  // Two AI seats, two different rivals, each named after its rival.
  const rival2 = await page.getByLabel("Player 2 rival").inputValue();
  const rival3 = await page.getByLabel("Player 3 rival").inputValue();
  expect(rival2).not.toBe(rival3);
  const name2 = await page.getByLabel("Name of player 2").inputValue();
  const name3 = await page.getByLabel("Name of player 3").inputValue();
  expect(name2).not.toBe(name3);
  expect(await page.getByLabel("Player 2 rival").locator("option:checked").textContent()).toContain(name2);

  // A rival already seated cannot be picked twice.
  await expect(page.getByLabel("Player 2 rival").locator(`option[value="${rival3}"]`)).toBeDisabled();

  await page.getByText("Advanced").click();
  // A seed whose draft opens on the first turn-order seat (§28.2 draws it at
  // random for three seats), so the rivals' quips land in the tested order.
  await page.getByLabel(/Seed/).fill("rivals-e2e-3");
  await page.getByRole("button", { name: "Begin" }).click();

  // The player cards show both rivals with their own portraits.
  const cards = page.locator(".players .player");
  await expect(cards).toHaveCount(3);
  const portraits = page.locator(".players .player .portrait");
  await expect(portraits).toHaveCount(2);
  const labels = await portraits.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(labels[0]).not.toBe(labels[1]);
  for (const name of [name2, name3]) {
    await expect(cards.filter({ hasText: name }).locator(".portrait")).toBeVisible();
  }

  // Play the human's placements until a rival has built and said something.
  const bubble = page.locator(".players .player .quip");
  for (let k = 0; k < 8 && !(await bubble.count()); k++) {
    const status = (await page.locator(".actions .status").first().textContent()) ?? "";
    if (/place a Manor/.test(status)) await pick(page.locator(".site.hl").first());
    else if (/free Route/.test(status)) await pick(page.locator(".route.hl").first());
    await page.waitForTimeout(400);
  }
  await expect(bubble.first()).toBeVisible();
  const speaker = (await bubble.first().locator("xpath=ancestor::article").locator("strong").textContent()) ?? "";
  expect([name2, name3]).toContain(speaker);
  const line = ((await bubble.first().textContent()) ?? "").trim();
  expect(line.length).toBeGreaterThan(3);

  // The same line is recorded in the Chronicle.
  await page.getByRole("tab", { name: "Chronicle" }).click();
  await expect(page.locator(".log li.quip").first()).toContainText(`${speaker}: “${line}”`);
  expect(errors).toEqual([]);
});

test("rivals on seats left out of the game stay free to pick", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
  const heldBy3 = await page.getByLabel("Player 3 rival").inputValue();

  // Seats 3 and 4 are not playing, so their rivals must not be greyed out.
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  const picker = page.getByLabel("Player 2 rival");
  await expect(picker.locator("option:disabled")).toHaveCount(0);

  // Take seat 3's rival, then bring seat 3 back: it gets another rival
  // rather than a duplicate.
  await picker.selectOption(heldBy3);
  await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
  const ids = await Promise.all([2, 3, 4].map((n) => page.getByLabel(`Player ${n} rival`).inputValue()));
  expect(ids[0]).toBe(heldBy3);
  expect(new Set(ids).size).toBe(3);
});

test("a quip said just before the privacy curtain waits for the reveal", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "3", exact: true }).check({ force: true });
  await setPlayerType(page, 3, "human");
  await page.getByText("Advanced").click();
  // A seed whose draft opens on the first turn-order seat (§28.2 draws it at
  // random for three seats): player 1 places, the rival quips, the curtain
  // rises for player 3.
  await page.getByLabel(/Seed/).fill("rivals-mask");
  await page.getByRole("button", { name: "Begin" }).click();

  // Player 1 places; the rival (player 2) introduces itself with its first
  // Manor, then the curtain goes up for player 3.
  const curtain = page.getByRole("dialog", { name: /^Pass to / });
  // A hot-seat game opens behind the curtain for its first human (#9).
  await curtain.getByRole("button", { name: "Tap to begin turn" }).click();
  for (let k = 0; k < 8 && !(await curtain.count()); k++) {
    const status = (await page.locator(".actions .status").first().textContent()) ?? "";
    if (/place a Manor/.test(status)) await pick(page.locator(".site.hl").first());
    else if (/free Route/.test(status)) await pick(page.locator(".route.hl").first());
    await page.waitForTimeout(400);
  }
  await expect(curtain).toBeVisible();

  // Wait longer than a bubble stays up: nobody could read it behind the
  // curtain, so it must still be there once player 3 looks.
  await page.waitForTimeout(6500);
  await curtain.getByRole("button", { name: "Tap to begin turn" }).click();
  await expect(page.locator(".players .player .quip")).toHaveCount(1);
});

test("folded computer seat names stay readable at 360px and 150% text", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.evaluate(() => {
    // 150% text through the app's own setting (--text-scale on :root).
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false, textScale: 1.5 }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "3", exact: true }).check({ force: true });

  // Seat the longest available rival names so the measurement always
  // exercises a long name, whatever the random line-up dealt: open each
  // seat, pick its longest free rival, fold it again.
  for (const n of [2, 3]) {
    const toggle = page.locator(".player-seat").nth(n - 1).locator(".seat-toggle");
    await toggle.click();
    const picker = page.getByLabel(`Player ${n} rival`);
    const labels = await picker.locator("option:not([disabled])").allTextContents();
    const longest = labels.reduce((a, b) => (b.length > a.length ? b : a), "");
    await picker.selectOption({ label: longest });
    await toggle.click();
  }

  // The folded AI seats show the rival name. At 150% text the name must not
  // be cut off — it wraps to a second line instead.
  const toggles = page.locator(".seat-toggle");
  await expect(toggles.first()).toBeVisible();

  for (let i = 0; i < 2; i++) {
    const nameEl = toggles.nth(i).locator(".compact-name");
    const name = (await nameEl.textContent()) ?? "";
    const m = await nameEl.evaluate((el) => {
      const text = el.firstChild;
      if (!text) return null;
      const six = document.createRange();
      six.setStart(text, 0);
      six.setEnd(text, Math.min(6, text.textContent?.length ?? 0));
      return {
        boxWidth: el.getBoundingClientRect().width,
        sixWidth: six.getBoundingClientRect().width,
        // overflow:hidden + text-overflow:ellipsis cuts the name when its
        // content is wider than the box; scrollWidth still reports it all.
        truncated: el.scrollWidth > el.clientWidth + 1,
      };
    });
    // What a player needs to read the name: it is not cut off, and at least
    // its first six letters (the whole name when shorter) fit in the visible
    // box. An absolute pixel threshold would fail short names that are fully
    // readable — what matters is that the text fits, not how wide it is.
    expect(m, `seat ${i + 2} name "${name}" measured`).not.toBeNull();
    expect(name.length, `seat ${i + 2} name "${name}"`).toBeGreaterThan(3);
    expect(m!.truncated, `seat ${i + 2} name "${name}" is cut off`).toBe(false);
    expect(m!.boxWidth + 1, `seat ${i + 2} shows the first letters of "${name}"`).toBeGreaterThanOrEqual(m!.sixWidth);
  }
});

test("Advanced disclosure scrolls clear of the sticky button row on phones", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();

  // Scroll to the very bottom of the page.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);

  // The Advanced summary must sit above the sticky row, not behind it.
  const advanced = page.getByText("Advanced", { exact: true });
  await expect(advanced).toBeVisible();
  const advBox = await advanced.boundingBox();
  const rowBox = await page.locator(".row").boundingBox();
  expect(advBox).not.toBeNull();
  expect(rowBox).not.toBeNull();
  expect(advBox!.y + advBox!.height).toBeLessThanOrEqual(rowBox!.y + 5);
});
