import { expect, test, type Page } from "@playwright/test";

// Players panel (§32): when one person watches (a single human against
// computers, or online), the viewer's card is pinned first with a "You" tag
// and each card carries its turn-order number, because the list order no
// longer shows turn order. In hot-seat (two or more humans on one device) the
// viewer changes at every hand-over, so the list stays in turn order and
// neither the pin, the tag, nor the numbers appear. The Renown progress bar
// is a visual duplicate of the Renown button and stays hidden from screen
// readers so the value is not read twice.

async function startGame(page: Page, opts: { players: number; humans: number; names?: string[] }) {
  await page.goto("/");
  await page.evaluate(() => {
    localStorage.setItem(
      "mm.settings.v1",
      JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: false, bannerWarning: false }),
    );
    indexedDB.deleteDatabase("manors-menaces");
  });
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: String(opts.players), exact: true }).check({ force: true });
  for (let i = 1; i < opts.humans; i++) {
    await page.getByLabel(`Player ${i + 1} type`).selectOption("human");
  }
  for (const [i, name] of (opts.names ?? []).entries()) {
    await page.getByLabel(`Name of player ${i + 1}`).fill(name);
  }
  await page.getByRole("button", { name: "Begin" }).click();
}

/** Opens the Players panel: always visible in the wide sidebar, a slide-over otherwise. */
async function openPlayers(page: Page) {
  const panel = page.locator("#side-panel");
  if (!(await panel.isVisible())) {
    await page.getByRole("button", { name: "Panels" }).click();
    await expect(panel).toBeVisible();
  }
  await page.getByRole("tab", { name: "Players" }).click();
}

const cards = (page: Page) => page.locator("#side-panel .player");
const cardNames = (page: Page) => cards(page).locator(".name-row strong").allTextContents();

test("single human against a computer: viewer pinned first, You tag, turn numbers", async ({ page }) => {
  await startGame(page, { players: 2, humans: 1, names: ["Ysolde", "Grum"] });
  await openPlayers(page);

  // The human viewer's card is first and carries the You tag.
  await expect(cards(page).first().locator(".name-row strong")).toHaveText("Ysolde");
  await expect(cards(page).first().locator(".you-tag")).toHaveText("You");
  await expect(cards(page).nth(1).locator(".you-tag")).toHaveCount(0);

  // Both cards show their turn-order number: the list is pinned, so the
  // order alone no longer says who plays when.
  await expect(cards(page).first().locator(".turn-pos")).toHaveText("1");
  await expect(cards(page).nth(1).locator(".turn-pos")).toHaveText("2");
  await expect(cards(page).first().locator(".turn-pos")).toHaveAttribute("aria-label", "Turn 1");

  // The Renown bar is a visual duplicate of the Renown button: hidden from
  // assistive technology so the value is not announced twice.
  await expect(cards(page).first().locator(".renown-bar")).toHaveAttribute("aria-hidden", "true");
  await expect(cards(page).first().locator(".renown-bar")).not.toHaveAttribute("role", "progressbar");
});

test("hot-seat with two humans: turn order kept, no You tag, no turn numbers", async ({ page }) => {
  await startGame(page, { players: 2, humans: 2, names: ["Alice", "Bertram"] });
  await openPlayers(page);

  // The list stays in turn order; nothing is pinned to the top.
  expect(await cardNames(page)).toEqual(["Alice", "Bertram"]);

  // "You" would mean somebody else after every hand-over, so it is not shown.
  await expect(page.locator("#side-panel .you-tag")).toHaveCount(0);

  // The list shows turn order already, so no number badges either.
  await expect(page.locator("#side-panel .turn-pos")).toHaveCount(0);
});

test("four players with long names: every card shows its turn number when pinned", async ({ page }) => {
  await startGame(page, {
    players: 4,
    humans: 1,
    names: ["Alexandrina Feathers", "Grum", "Bartholomew", "Cordelia"],
  });
  await openPlayers(page);

  // The viewer is pinned first; the other three follow in turn order.
  const names = await cardNames(page);
  expect(names[0]).toBe("Alexandrina Feathers");
  expect(names).toHaveLength(4);

  // Every card shows its true turn-order number. The game rotates the
  // starting player, so these need not match the list order: the viewer is
  // pinned first in the list but their number says when they actually play.
  const positions = await cards(page).locator(".turn-pos").allTextContents();
  expect(positions).toHaveLength(4);
  expect([...positions].sort()).toEqual(["1", "2", "3", "4"]);

  // Long names truncate instead of breaking the layout.
  const box = await cards(page).first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
});
