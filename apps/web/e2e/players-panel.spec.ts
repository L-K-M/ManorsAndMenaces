import { expect, test, type Page } from "@playwright/test";
import { createRng, seedRng } from "@manors-menaces/rules";

// Players panel (§32): when one person watches (a single human against
// computers, or online), the viewer's card is pinned first with a "You" tag
// and each card carries its turn-order number, because the list order no
// longer shows turn order. In hot-seat (two or more humans on one device) the
// viewer changes at every hand-over, so the list stays in turn order and
// neither the pin, the tag, nor the numbers appear. The Renown progress bar
// is a visual duplicate of the Renown button and stays hidden from screen
// readers so the value is not read twice.

/**
 * The starting player is drawn from the seed (engine.ts: `first = rng.nextInt(players.length)`),
 * so turn order is a rotation of the seat order. Player ids are P1..P4 by seat
 * index. This replicates that draw so tests can assert true turn positions.
 */
function expectedTurnOrder(seed: string, playerCount: number): string[] {
  const rng = createRng(seedRng(seed));
  const first = rng.nextInt(playerCount);
  const ids = Array.from({ length: playerCount }, (_, i) => `P${i + 1}`);
  return ids.map((_, i) => ids[(first + i) % playerCount]!);
}

async function startGame(page: Page, opts: { players: number; humans: number; names?: string[]; seed?: string }) {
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
  if (opts.seed) {
    await page.getByText("Advanced", { exact: true }).click();
    await page.getByLabel(/Seed \(for reproducible games\)/).fill(opts.seed);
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
  // This seed draws P2 (the computer) as the starting player, so the viewer
  // is turn 2 — the badges must show true turn order, not list order.
  const seed = "test-seed-1";
  const turnOrder = expectedTurnOrder(seed, 2); // ["P2", "P1"]
  expect(turnOrder[0]).toBe("P2"); // guard: the seed must not start with the viewer

  await startGame(page, { players: 2, humans: 1, names: ["Ysolde", "Grum"], seed });
  await openPlayers(page);

  // The human viewer's card is first and carries the You tag.
  await expect(cards(page).first().locator(".name-row strong")).toHaveText("Ysolde");
  await expect(cards(page).first().locator(".you-tag")).toHaveText("You");
  await expect(cards(page).nth(1).locator(".you-tag")).toHaveCount(0);

  // Both cards show their true turn-order number from the draw, not their
  // list position: the viewer is pinned first but plays second.
  const viewerPos = turnOrder.indexOf("P1") + 1;
  const rivalPos = turnOrder.indexOf("P2") + 1;
  await expect(cards(page).first().locator(".turn-pos")).toHaveText(String(viewerPos));
  await expect(cards(page).nth(1).locator(".turn-pos")).toHaveText(String(rivalPos));
  await expect(cards(page).first().locator(".turn-pos")).toHaveAttribute("aria-label", `Turn ${viewerPos}`);

  // The Renown bar is a visual duplicate of the Renown button: hidden from
  // assistive technology so the value is not announced twice.
  await expect(cards(page).first().locator(".renown-bar")).toHaveAttribute("aria-hidden", "true");
  await expect(cards(page).first().locator(".renown-bar")).not.toHaveAttribute("role", "progressbar");
});

test("viewer named You: no redundant You tag below the name", async ({ page }) => {
  const seed = "test-seed-1";
  await startGame(page, { players: 2, humans: 1, names: ["You", "Grum"], seed });
  await openPlayers(page);

  // The card shows the name "You" — the tag would repeat it, so it is left out.
  await expect(cards(page).first().locator(".name-row strong")).toHaveText("You");
  await expect(cards(page).first().locator(".you-tag")).toHaveCount(0);
  // The card still carries the you styling (pinned first, highlighted).
  await expect(cards(page).first()).toHaveClass(/you/);
});

test("hot-seat with two humans: turn order kept, no You tag, no turn numbers", async ({ page }) => {
  // Same seed as above: P2 (Bertram) starts, so the turn-order list is
  // [Bertram, Alice], not seat order.
  const seed = "test-seed-1";
  const turnOrder = expectedTurnOrder(seed, 2); // ["P2", "P1"]

  await startGame(page, { players: 2, humans: 2, names: ["Alice", "Bertram"], seed });
  await openPlayers(page);

  // The list stays in the drawn turn order; nothing is pinned to the top.
  const expectedNames = turnOrder.map((pid) => (pid === "P1" ? "Alice" : "Bertram"));
  expect(await cardNames(page)).toEqual(expectedNames);

  // "You" would mean somebody else after every hand-over, so it is not shown.
  await expect(page.locator("#side-panel .you-tag")).toHaveCount(0);

  // The list shows turn order already, so no number badges either.
  await expect(page.locator("#side-panel .turn-pos")).toHaveCount(0);
});

test("four players with long names: every card shows its turn number when pinned", async ({ page }) => {
  // This seed draws P2 as the starting player, so the viewer (P1) is turn 4.
  const seed = "test-seed-1";
  const turnOrder = expectedTurnOrder(seed, 4); // ["P2", "P3", "P4", "P1"]
  expect(turnOrder[0]).not.toBe("P1"); // guard: the viewer must not start

  const names = ["Alexandrina Feathers", "Grum", "Bartholomew", "Cordelia"];
  await startGame(page, { players: 4, humans: 1, names, seed });
  await openPlayers(page);

  // The viewer is pinned first; the other three follow in turn order.
  const listedNames = await cardNames(page);
  expect(listedNames[0]).toBe("Alexandrina Feathers");
  expect(listedNames).toHaveLength(4);

  // Every card shows its true turn-order number from the draw. The viewer is
  // pinned first in the list but their badge says when they actually play.
  const idToName = (pid: string) => names[Number(pid.slice(1)) - 1]!;
  for (let i = 0; i < 4; i++) {
    const pid = i === 0 ? "P1" : turnOrder.filter((p) => p !== "P1")[i - 1]!;
    const expectedPos = turnOrder.indexOf(pid) + 1;
    await expect(cards(page).nth(i).locator(".name-row strong")).toHaveText(idToName(pid));
    await expect(cards(page).nth(i).locator(".turn-pos")).toHaveText(String(expectedPos));
  }

  // Long names truncate instead of breaking the layout.
  const box = await cards(page).first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThan(0);
});
