import type { Page } from "@playwright/test";

// On a phone (≤480 px) New Game folds each computer seat to one line and does
// not render its controls (name, type, difficulty, rival) until the seat is
// tapped open. These helpers open the seat first, so the same test code works
// on a phone and on a wide screen, where no toggle exists and opening is a
// no-op. Human seats never fold.

/** Opens seat `n` (1-based) when it is folded; a no-op otherwise. */
export async function openSeat(page: Page, n: number): Promise<void> {
  const toggle = page.locator(".player-seat").nth(n - 1).locator(".seat-toggle");
  if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
  }
}

/** Chooses a seat's player type, opening the seat first when it is folded. */
export async function setPlayerType(page: Page, n: number, kind: "human" | "ai"): Promise<void> {
  await openSeat(page, n);
  await page.getByLabel(`Player ${n} type`).selectOption(kind);
}
