import { expect, test, type Page } from "@playwright/test";
import { pick, selectBanner } from "./pick";
import { setPlayerType } from "./seats";

// Computer players decide in a Web Worker (lib/game/ai.worker.ts) and pace
// their moves on the UI thread.

test("an all-computer game plays on through a worker without errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") errors.push(`${m.type()}: ${m.text()}`);
  });
  const workers: string[] = [];
  page.on("worker", (w) => workers.push(w.url()));

  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
  await setPlayerType(page, 1, "ai");
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("e2e-ai-worker");
  await page.getByRole("button", { name: "Begin" }).click();

  await expect(page.locator(".round")).toHaveText(/Round [3-9]/, { timeout: 60_000 });
  expect(workers.some((u) => u.includes("ai.worker"))).toBe(true);
  expect(errors).toEqual([]);
});

test("failing computer decisions are reported and the game goes on", async ({ page }) => {
  // Every decision from the worker fails; the session falls back to the
  // same progression moves as the server and tells the players.
  await page.route("**/ai.worker.ts*", (route) =>
    route.fulfill({ contentType: "text/javascript", body: `addEventListener("message", (e) => postMessage({ id: e.data.id, ok: false, message: "forced failure" }));` }),
  );
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await setPlayerType(page, 1, "ai");
  await page.getByRole("button", { name: "Begin" }).click();

  await expect(page.getByRole("alert")).toContainText("couldn't settle on a move");
  await expect(page.locator(".round")).toHaveText(/Round [2-9]/, { timeout: 30_000 });
  await page.getByRole("tab", { name: "Chronicle" }).click();
  await expect(page.locator(".side").getByText(/couldn't settle on a move/).first()).toBeVisible();
});

/**
 * Serves the real AI worker with `prelude` run first, so a test can tamper
 * with the requests or replies of an otherwise working worker.
 */
async function wrapAiWorker(page: Page, prelude: string) {
  await page.route("**/ai.worker.ts*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: `${prelude}\n${await res.text()}` });
  });
}

async function startTwoComputerGame(page: Page) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await setPlayerType(page, 1, "ai");
  await page.getByRole("button", { name: "Begin" }).click();
}

test("a one-off fallback notice clears once computers play normally again", async ({ page }) => {
  // Only the first decision fails; the real worker answers the rest.
  await wrapAiWorker(
    page,
    `let failedOnce = false;
    addEventListener("message", (e) => {
      if (failedOnce) return;
      failedOnce = true;
      e.stopImmediatePropagation();
      postMessage({ id: e.data.id, ok: false, message: "forced failure" });
    });`,
  );
  await startTwoComputerGame(page);

  const alert = page.getByRole("alert");
  await expect(alert).toContainText("couldn't settle on a move");
  await expect(alert).toHaveCount(0, { timeout: 20_000 });
  // The Chronicle keeps the record.
  await page.getByRole("tab", { name: "Chronicle" }).click();
  await expect(page.locator(".side").getByText(/couldn't settle on a move/).first()).toBeVisible();
});

test("a debug command while a computer is thinking does not stall the game", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // Hold the first reply long enough to change the game underneath it.
  await wrapAiWorker(
    page,
    `const reply = self.postMessage.bind(self);
    let heldOnce = false;
    self.postMessage = (m) => {
      if (heldOnce) return reply(m);
      heldOnce = true;
      setTimeout(() => reply(m), 3000);
    };`,
  );
  await startTwoComputerGame(page);

  await expect(page.getByText(/is thinking/)).toBeVisible();
  await page.getByRole("button", { name: "Debug" }).click();
  await page.getByRole("button", { name: "Grant 5 of each resource" }).click();
  await page.getByRole("dialog", { name: "Debug tools" }).getByRole("button", { name: "Close" }).click();

  // The stale decision is dropped and the computer decides again.
  await expect(page.locator(".round")).toHaveText(/Round [2-9]/, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("Skip to my turn is a toggle that stays while the computer acts", async ({ page }) => {
  // Hold every AI reply for 2 s so the button is reliably on screen.
  await wrapAiWorker(
    page,
    `const reply = self.postMessage.bind(self);
    self.postMessage = (m) => setTimeout(() => reply(m), 2000);`,
  );
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "normal", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  // Player 1 stays human, player 2 is the computer (the defaults).
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await page.getByLabel("Name of player 2").fill("Maximilian Westbrook");
  await page.getByRole("button", { name: "Begin" }).click();

  // The narrowest wide layout must fit the counters and Skip together
  // even with the largest text setting and a full-length rival name.
  await page.setViewportSize({ width: 901, height: 660 });
  await page.evaluate(() => document.documentElement.style.setProperty("--text-scale", "1.5"));

  // Drive the human's setup picks until the computer's turn comes up.
  const skip = page.getByRole("button", { name: /Skip to my turn/ });
  for (let k = 0; k < 60; k++) {
    if (await skip.count()) break;
    const status = page.locator(".actions .status").first();
    const s = (await status.count()) ? ((await status.textContent()) ?? "") : "";
    if (/place a Manor/.test(s)) await pick(page.locator(".site.hl").first());
    else if (/place a free Route/.test(s)) await pick(page.locator(".route.hl").first());
    else if (/assign your starting Banners/.test(s)) {
      const n = await page.locator(".banner.hl").count();
      for (let i = 0; i < n; i++) {
        if (!(await selectBanner(page, page.locator(".banner.hl").nth(i)))) continue;
        const regions = page.locator(".region.hl");
        if (await regions.count()) await pick(regions.first());
      }
      const confirm = page.getByRole("button", { name: /Confirm Banners/ });
      if (await confirm.count()) await confirm.click();
    } else {
      await page.waitForTimeout(150);
    }
  }

  await expect(skip).toBeVisible({ timeout: 15_000 });
  await expect(skip).toHaveAttribute("aria-pressed", "false");

  await expect(page.getByRole("group", { name: "Your resources" })).toBeInViewport({ ratio: 1 });
  await expect(skip).toBeInViewport({ ratio: 1 });

  // Pressing it turns fast-forward on; the button stays (a toggle, so
  // keyboard focus is not dropped) and reports the pressed state.
  await skip.click();
  await expect(skip).toHaveAttribute("aria-pressed", "true");
  await expect(skip).toBeVisible();

  // Pressing again turns it back off.
  await skip.click();
  await expect(skip).toHaveAttribute("aria-pressed", "false");
});

test("keyboard focus moves to the first action when Skip disappears on the human turn", async ({ page }) => {
  // Hold every AI reply briefly so the Skip button is reliably on screen,
  // but not so long that the test times out waiting for the human turn.
  await wrapAiWorker(
    page,
    `const reply = self.postMessage.bind(self);
    self.postMessage = (m) => setTimeout(() => reply(m), 300);`,
  );
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await page.getByRole("button", { name: "Begin" }).click();

  // Drive the human's setup picks until the computer's turn comes up.
  const skip = page.getByRole("button", { name: /Skip to my turn/ });
  for (let k = 0; k < 60; k++) {
    if (await skip.count()) break;
    const status = page.locator(".actions .status").first();
    const s = (await status.count()) ? ((await status.textContent()) ?? "") : "";
    if (/place a Manor/.test(s)) await pick(page.locator(".site.hl").first());
    else if (/place a free Route/.test(s)) await pick(page.locator(".route.hl").first());
    else if (/assign your starting Banners/.test(s)) {
      const n = await page.locator(".banner.hl").count();
      for (let i = 0; i < n; i++) {
        if (!(await selectBanner(page, page.locator(".banner.hl").nth(i)))) continue;
        const regions = page.locator(".region.hl");
        if (await regions.count()) await pick(regions.first());
      }
      const confirm = page.getByRole("button", { name: /Confirm Banners/ });
      if (await confirm.count()) await confirm.click();
    } else {
      await page.waitForTimeout(150);
    }
  }

  await expect(skip).toBeVisible({ timeout: 15_000 });

  // Focus Skip by keyboard and press Enter to turn fast-forward on.
  await skip.focus();
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(skip).toHaveAttribute("aria-pressed", "true");

  // Wait for the human turn: the Skip button disappears. Focus must not
  // drop to <body>; the phase-change refocus mechanism moves it to an
  // enabled control. (During setup phases the bar may have no enabled
  // button — the board's highlighted picks are the actions then — so the
  // assertion is only that focus is not lost to <body>.)
  await expect(skip).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(600);

  const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? "none");
  expect(activeTag, "focus must not drop to <body> when Skip disappears").not.toBe("BODY");
});

test("all-computer games show no skip button", async ({ page }) => {
  await wrapAiWorker(
    page,
    `const reply = self.postMessage.bind(self);
    self.postMessage = (m) => setTimeout(() => reply(m), 1500);`,
  );
  await startTwoComputerGame(page);

  // Both seats are computers: there is no human turn to skip to.
  await expect(page.getByText(/is thinking/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /Skip to my turn|Skip computer turns/ })).toHaveCount(0);
});

test("hot-seat with several humans labels the button Skip computer turns", async ({ page }) => {
  await wrapAiWorker(
    page,
    `const reply = self.postMessage.bind(self);
    self.postMessage = (m) => setTimeout(() => reply(m), 2000);`,
  );
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "normal", sound: false, privacyCurtain: false }));
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  // Three seats: two humans and one computer. "My turn" would name somebody
  // else's turn, so the button names the computer turns instead.
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "3", exact: true }).check({ force: true });
  await page.getByLabel("Player 2 type").selectOption("human");
  await page.getByLabel("Player 3 type").selectOption("ai");
  await page.getByRole("button", { name: "Begin" }).click();

  // Drive the two humans' setup picks until the computer's turn comes up.
  for (let k = 0; k < 60; k++) {
    const skip = page.getByRole("button", { name: /Skip computer turns/ });
    if (await skip.count()) {
      await expect(skip).toBeVisible();
      return;
    }
    const status = page.locator(".actions .status").first();
    const s = (await status.count()) ? ((await status.textContent()) ?? "") : "";
    if (/place a Manor/.test(s)) await pick(page.locator(".site.hl").first());
    else if (/place a free Route/.test(s)) await pick(page.locator(".route.hl").first());
    else if (/assign your starting Banners/.test(s)) {
      const n = await page.locator(".banner.hl").count();
      for (let i = 0; i < n; i++) {
        if (!(await selectBanner(page, page.locator(".banner.hl").nth(i)))) continue;
        const regions = page.locator(".region.hl");
        if (await regions.count()) await pick(regions.first());
      }
      const confirm = page.getByRole("button", { name: /Confirm Banners/ });
      if (await confirm.count()) await confirm.click();
    } else {
      await page.waitForTimeout(150);
    }
  }
  throw new Error("the computer's turn never came up");
});

/**
 * Drives the human's setup picks until the human's first main phase arrives,
 * waiting through the computer's turns. Returns once "Assign Banners →" (the
 * main-phase end button) is on screen.
 */
async function driveUntilHumanMain(page: Page): Promise<void> {
  const endMain = page.getByRole("button", { name: /Assign Banners →/ });
  for (let k = 0; k < 150; k++) {
    if (await endMain.count()) return;
    const status = page.locator(".actions .status").first();
    const s = (await status.count()) ? ((await status.textContent()) ?? "") : "";
    if (/place a Manor/.test(s)) await pick(page.locator(".site.hl").first());
    else if (/place a free Route/.test(s)) await pick(page.locator(".route.hl").first());
    else if (/assign your starting Banners/.test(s)) {
      const n = await page.locator(".banner.hl").count();
      for (let i = 0; i < n; i++) {
        if (!(await selectBanner(page, page.locator(".banner.hl").nth(i)))) continue;
        const regions = page.locator(".region.hl");
        if (await regions.count()) await pick(regions.first());
      }
      const confirm = page.getByRole("button", { name: /Confirm Banners/ });
      if (await confirm.count()) await confirm.click();
    } else {
      await page.waitForTimeout(120);
    }
  }
  throw new Error("the human's main phase never arrived");
}

/** Stocks the computer (player 2) so its turn takes several visible steps. */
async function grantComputerResources(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Debug" }).click();
  const dialog = page.getByRole("dialog", { name: "Debug tools" });
  await dialog.getByLabel("Player").selectOption("P2");
  await dialog.getByRole("button", { name: "Grant 5 of each resource" }).click();
  await dialog.getByRole("button", { name: "Close" }).click();
}

/**
 * Drives a two-player human-vs-computer game through setup, stocks the
 * computer, ends the human's first turn, then measures how long the
 * computer's answering turn takes until the human is up again. `clickSkip`
 * presses the skip toggle as soon as the computer's turn begins.
 */
async function measureComputerTurn(page: Page, clickSkip: boolean): Promise<number> {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem(
      "mm.settings.v1",
      JSON.stringify({ animationSpeed: "normal", sound: false, privacyCurtain: false, bannerWarning: false, pauseOnCardPlay: false }),
    );
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  // Player 1 stays human, player 2 is the computer. Pin the rival: New Game
  // starts the line-up at a random rival, and a different rival plays a
  // different-length turn, which would swamp the measurement.
  await page.getByLabel("Player 2 rival").selectOption("grum");
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("skip-measure-seed");
  await page.getByRole("button", { name: "Begin" }).click();

  await driveUntilHumanMain(page);
  await grantComputerResources(page);

  // End the human's main phase and turn at once to reach the computer.
  await page.getByRole("button", { name: /Assign Banners →/ }).click();
  const endTurn = page.getByRole("button", { name: /^End Turn$|^Confirm & End Turn$/ });
  await endTurn.waitFor({ state: "visible", timeout: 5000 });
  await endTurn.click();

  // The computer's turn starts now. The skip button hides when the actor is
  // human again, which marks the human's turn.
  const skip = page.getByRole("button", { name: /Skip to my turn/ });
  await expect(skip).toBeVisible({ timeout: 20_000 });
  const t0 = Date.now();
  if (clickSkip) await skip.click();
  await expect(skip).toHaveCount(0, { timeout: 60_000 });
  return Date.now() - t0;
}

test("Skip to my turn measurably shortens the computer's turn", async ({ page }) => {
  test.setTimeout(240_000);
  // A fixed per-decision delay keeps the computer's thinking time constant
  // across the two runs; the pacing beat (550 ms per visible step at normal
  // speed) is what skipping removes.
  await wrapAiWorker(
    page,
    `const reply = self.postMessage.bind(self);
    self.postMessage = (m) => setTimeout(() => reply(m), 100);`,
  );

  const withoutSkip = await measureComputerTurn(page, false);
  const withSkip = await measureComputerTurn(page, true);
  console.log(`MEASURED computer turn: without skip ${withoutSkip} ms, with skip ${withSkip} ms (saved ${withoutSkip - withSkip} ms)`);

  // The computer's turn has several visible steps, each holding a 550 ms
  // beat at normal speed. Skipping removes them; the margin absorbs CI noise
  // on a shared machine while still requiring a real speedup.
  expect(withSkip).toBeLessThan(withoutSkip - 800);
});
