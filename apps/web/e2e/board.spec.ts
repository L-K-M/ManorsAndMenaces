import { expect, test, type Locator, type Page } from "@playwright/test";
import { clickSite, pick, selectBanner } from "./pick";
import { setPlayerType } from "./seats";

// Board readability (targets, labels, focus, hover, motion settings).

/** A two-player hot-seat game; name an island to play one board, otherwise the seed draws it. */
async function startHotseat(page: Page, settings: Record<string, unknown> = {}, island?: string) {
  await page.goto("/");
  await page.evaluate((s) => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "off", sound: false, privacyCurtain: true, ...s }));
    indexedDB.deleteDatabase("manors-menaces");
  }, settings);
  await page.reload();
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  await setPlayerType(page, 2, "human");
  if (island) await page.getByLabel("Island").selectOption({ label: island });
  await page.getByText("Advanced").click();
  await page.getByLabel(/Seed/).fill("e2e-seed");
  await page.getByRole("button", { name: "Begin" }).click();
  await passCurtain(page);
}

async function passCurtain(page: Page) {
  await page
    .getByRole("button", { name: "Tap to begin turn" })
    .click({ timeout: 1500 })
    .catch(() => undefined);
}

async function status(page: Page): Promise<string> {
  const el = page.locator(".actions .status").first();
  return (await el.count()) ? ((await el.textContent()) ?? "") : "";
}

async function completeSetup(page: Page) {
  for (let k = 0; k < 12; k++) {
    await passCurtain(page);
    const s = await status(page);
    if (/place a Manor/.test(s)) await pick(page.locator(".site.hl").first());
    else if (/free Route/.test(s)) await pick(page.locator(".route.hl").first());
    else if (/starting Banners/.test(s)) {
      const n = await page.locator(".banner.hl").count();
      for (let i = 0; i < n; i++) {
        if (!(await selectBanner(page, page.locator(".banner.hl").nth(i)))) continue;
        const regions = page.locator(".region.hl");
        if (await regions.count()) await pick(regions.first());
      }
      await page.getByRole("button", { name: /Confirm Banners/ }).click();
    } else break;
  }
  await passCurtain(page);
  await expect(page.getByRole("button", { name: /Assign Banners →/ })).toBeVisible();
}

const runningAnimations = (page: Page) => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);

/** On-screen font size (CSS px) of the first element matching `selector`. */
const screenFontPx = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const g = el as SVGGraphicsElement;
      return parseFloat(getComputedStyle(g).fontSize) * (g.getScreenCTM()?.a ?? 0);
    });

test.describe("motion settings", () => {
  test("in-app Reduced motion stops board animations", async ({ page }) => {
    await startHotseat(page, { animationSpeed: "normal", reducedMotion: true });
    await expect(page.locator(".site.hl").first()).toBeVisible();
    await page.waitForTimeout(300);
    expect(await runningAnimations(page)).toBe(0);
  });

  test("Animation: Off stops board animations", async ({ page }) => {
    await startHotseat(page, { animationSpeed: "off", reducedMotion: false });
    await expect(page.locator(".site.hl").first()).toBeVisible();
    await page.waitForTimeout(300);
    expect(await runningAnimations(page)).toBe(0);
  });

  test("normal motion keeps the target highlight breathing", async ({ page }) => {
    await startHotseat(page, { animationSpeed: "normal", reducedMotion: false });
    await expect(page.locator(".site.hl").first()).toBeVisible();
    await expect.poll(() => runningAnimations(page)).toBeGreaterThan(0);
  });
});

test.describe("targets", () => {
  test("the board dims around targets and outlines legal Regions", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    await expect(page.locator(".veil")).toHaveCount(0);

    await page.getByRole("button", { name: /Assign Banners →/ }).click();
    await page.locator(".banner.hl").first().click();
    const legal = await page.locator(".region.hl").count();
    expect(legal).toBeGreaterThan(0);
    await expect(page.locator(".veil")).toHaveCount(1);
    await expect(page.locator(".hl-edge")).toHaveCount(legal);
    // Selecting a destination must still let you switch to another Banner.
    const banners = page.locator(".banner.hl");
    await expect(banners.last()).toHaveCSS("pointer-events", "auto");
    await banners.last().click();
    await expect(banners.last()).toHaveAttribute("aria-pressed", "true");
    const opacity = await page.locator(".veil").evaluate((el) => parseFloat(getComputedStyle(el).opacity));
    expect(opacity).toBeGreaterThanOrEqual(0.2);
  });

  test("a Banner at home wears a house badge until it is placed", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    await expect(page.locator(".banner .home-mark")).toHaveCount(0);

    await page.getByRole("button", { name: /Assign Banners →/ }).click();
    const banner = page.locator(".banner.hl").first();
    await banner.click();
    await page.getByRole("button", { name: /Send home/ }).click();
    await expect(page.locator(".banner.home .home-mark")).toHaveCount(1);
    await expect(page.locator(".banner.home")).toHaveAttribute("aria-label", /at home/);

    await page.locator(".banner.home").click();
    await pick(page.locator(".region.hl").first());
    await expect(page.locator(".banner .home-mark")).toHaveCount(0);
  });
});

test("wide resources leave southern Sites clear at fit and after resetting the camera", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 657 });
  await startHotseat(page, {}, "The Greenvale");
  const board = page.locator("svg.board");
  const purse = page.getByLabel("Your resources", { exact: true });
  const sites = board.locator(".site.hl");
  await expect(sites.first()).toBeVisible();
  const expectClear = async () => {
    await expect(purse).toBeInViewport({ ratio: 1 });
    const map = (await board.boundingBox())!;
    const counters = (await purse.boundingBox())!;
    expect(counters.y).toBeGreaterThanOrEqual(map.y + map.height - 1);
    // Keep the full camera area, including at the bottom of the island.
    const wrap = (await page.locator(".board-wrap").boundingBox())!;
    expect(Math.abs(map.height - wrap.height)).toBeLessThanOrEqual(1);
  };
  await expectClear();
  const fitted = (await board.getAttribute("data-camera"))!;
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await expect(board).not.toHaveAttribute("data-camera", fitted);
  await page.getByRole("button", { name: "Reset view", exact: true }).click();
  await expect(board).toHaveAttribute("data-camera", fitted);
  await expectClear();
  // Use a stable index in the full list. After placement the chosen Site
  // loses its highlight, and a neighbouring Site must not get the Manor.
  const all = board.locator(".site");
  const south = await all.evaluateAll((els) =>
    els.map((el, index) => ({ index, y: el.matches(".hl") ? el.querySelector("circle.hit")!.getBoundingClientRect().bottom : -1 }))
      .sort((a, b) => b.y - a.y)[0]!.index,
  );
  const target = all.nth(south);
  await clickSite(page, target);
  await expect(target).toHaveAttribute("data-owned", "");
  await expect(page.locator(".actions .status")).toContainText("place a free Route");
});

test.describe("open Sites", () => {
  test("a ring marks each empty Site that can still take a Manor, and tapping a Site says why", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    const board = page.locator("svg.board");
    const open = board.locator(".site[aria-label$=', open for a Manor']");
    const closed = board.locator(".site").filter({ has: page.locator(".empty-site.closed") });
    await expect(open.first()).toBeVisible();
    await expect(closed.first()).toBeVisible();
    // Exactly the open Sites wear the ring; the Sites next to the starting Manors do not.
    await expect(board.locator(".site .plot")).toHaveCount(await open.count());
    await expect(closed.locator(".plot")).toHaveCount(0);

    const inspector = page.locator("aside.inspect");
    await clickSite(page, closed.filter({ hasNot: page.locator("[data-landmark]") }).first());
    await expect(inspector).toContainText("Too close to a Holding: no Manor may be built here");
    await clickSite(page, open.filter({ hasNot: page.locator("[data-landmark]") }).first());
    await expect(inspector).toContainText("A Manor may still be built here");
  });
});

test.describe("focus", () => {
  test("clicking a board piece leaves no focus rectangle", async ({ page }) => {
    await startHotseat(page);
    await clickSite(page, page.locator(".site.hl").first());
    const outline = await page.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle);
    expect(outline).toBe("none");
  });

  test("Regions and Menaces show a keyboard focus ring", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    for (const kind of ["region", "menace"]) {
      await page.locator(`.${kind}`).first().focus();
      await page.keyboard.press("Tab");
      const ring = page.locator(`.${kind}:focus-visible .focus-ring`);
      await expect(ring).toHaveCount(1);
      const stroke = await ring.evaluate((el) => getComputedStyle(el).stroke);
      expect(stroke).not.toBe("none");
    }
  });
});

test.describe("labels", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("Region names are legible at 1280x720 and follow Text size", async ({ page, browser }) => {
    await startHotseat(page);
    const base = await screenFontPx(page, ".region-name");
    expect(base).toBeGreaterThanOrEqual(10);

    const large = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await startHotseat(large, { textScale: 1.5 });
    const scaled = await screenFontPx(large, ".region-name");
    expect(scaled).toBeGreaterThanOrEqual(base * 1.3);
    await large.close();
  });

  test("Banners never cover capacity pips", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    const overlaps = await page.evaluate(() => {
      const pips = [...document.querySelectorAll('.region circle[r="4"]')].map((e) => e.getBoundingClientRect());
      const flags = [...document.querySelectorAll(".banner")].map((e) => e.getBoundingClientRect());
      const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return { pips: pips.length, flags: flags.length, n: flags.filter((f) => pips.some((p) => hit(f, p))).length };
    });
    expect(overlaps.pips).toBeGreaterThan(0);
    expect(overlaps.flags).toBeGreaterThan(0);
    expect(overlaps.n).toBe(0);
  });

  test("capacity pips are centred under the resource disc", async ({ page }) => {
    await startHotseat(page);
    const offsets = await page.evaluate(() =>
      [...document.querySelectorAll(".region")].map((g) => {
        const disc = g.querySelector('circle[r="17"]')!.getBoundingClientRect();
        const pips = [...g.querySelectorAll('circle[r="4"]')].map((e) => e.getBoundingClientRect());
        const pipsCentre = pips.reduce((sum, p) => sum + p.left + p.width / 2, 0) / pips.length;
        return Math.abs(pipsCentre - (disc.left + disc.width / 2));
      }),
    );
    expect(offsets.length).toBeGreaterThan(0);
    expect(Math.max(...offsets)).toBeLessThan(0.5);
  });
});

test.describe("labels on a phone", () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

  test("names hide at the default view and return when zoomed in", async ({ page }) => {
    await startHotseat(page);
    await expect(page.locator(".site.hl").first()).toBeVisible();
    await expect(page.locator(".region-name")).toHaveCount(0);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".region-name").first()).toBeVisible();
    expect(await screenFontPx(page, ".region-name")).toBeGreaterThanOrEqual(10);
  });

  test("tapping a Region never shows a hover tooltip", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    const disc = page.locator('.region circle[r="17"]').nth(4);
    const box = await disc.boundingBox();
    if (!box) throw new Error("region disc not rendered");
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(700);
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });
});

test.describe("hover", () => {
  test("hovering a Region shows its details after a short delay", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    const region = page.locator(".region").nth(4);
    const name = ((await region.getAttribute("aria-label")) ?? "").split(",")[0] ?? "";
    const box = await region.locator('circle[r="17"]').boundingBox();
    if (!box) throw new Error("region disc not rendered");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const tip = page.getByRole("tooltip");
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(name);
    await expect(tip).toContainText(/capacity/i);
    await page.mouse.move(2, 2);
    await expect(tip).toHaveCount(0);
  });

  test("hovering a target Site shows a tooltip", async ({ page }) => {
    await startHotseat(page);
    await page.locator(".site.hl").first().hover();
    await expect(page.getByRole("tooltip")).toContainText(/Touches/);
  });
});

async function debugGrant(page: Page) {
  await page.getByRole("button", { name: "Debug" }).click();
  await page.getByRole("button", { name: "Grant 5 of each resource" }).click();
  await page.getByRole("dialog", { name: "Debug tools" }).getByRole("button", { name: "Close" }).click();
}

/** Centre and box of a Region's resource disc, in page pixels. */
async function discCentre(region: Locator) {
  const box = await region.locator('circle[r="17"]').boundingBox();
  if (!box) throw new Error("region disc not rendered");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe("hover card placement", () => {
  test("landmark inspectors reuse the board paintings and keep the site details", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    const ids = await page.locator("svg.board [data-landmark]").evaluateAll((els) => els.map((el) => el.getAttribute("data-landmark")!));
    for (const id of ids) {
      const site = page.locator("svg.board .site").filter({ has: page.locator(`[data-landmark="${id}"]`) });
      const source = await site.locator("image").getAttribute("href");
      // Keyboard activation uses the same site target as a tap, without
      // aiming at decorative artwork that deliberately ignores the pointer.
      await site.press("Enter");
      const inspector = page.locator("aside.inspect");
      await expect(inspector).toBeVisible();
      await expect(inspector.locator("image")).toHaveAttribute("href", source!);
      await expect(inspector).toContainText("Touches:");
      expect((await inspector.locator(".inspect-art").boundingBox())!.width).toBeGreaterThan(80);
      await inspector.getByRole("button", { name: "Close", exact: true }).click();
      await expect(inspector).toHaveCount(0);
    }
  });

  test("illustrated inspectors stay inside short and phone boards with large text @mobile", async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await startHotseat(page, { textScale: 1.5 });
    await completeSetup(page);
    for (const size of [{ width: 844, height: 390 }, { width: 360, height: 640 }]) {
      await page.setViewportSize(size);
      await expect(page.locator(".game")).toHaveAttribute("data-layout", size.width === 360 ? "sheet" : "rail");
      await page.locator("svg.board .menace").first().press("Enter");
      const inspector = page.locator("aside.inspect");
      await expect(inspector.locator(".inspect-art [data-menace]")).toBeVisible();
      const box = (await inspector.boundingBox())!;
      const board = (await page.locator(".board-wrap").boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(board.x);
      expect(box.y).toBeGreaterThanOrEqual(board.y);
      expect(box.x + box.width).toBeLessThanOrEqual(board.x + board.width);
      expect(box.y + box.height).toBeLessThanOrEqual(board.y + board.height);
      expect(await inspector.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await inspector.locator("p").last().scrollIntoViewIfNeeded();
      await expect(inspector.locator("p").last()).toBeInViewport();
      await inspector.getByRole("button", { name: "Close", exact: true }).click();
      await expect(inspector).toHaveCount(0);
    }
  });

  test("illustrated inspectors retain vector art in high contrast", async ({ page }) => {
    await startHotseat(page, { highContrast: true });
    await completeSetup(page);
    const castle = page.locator("svg.board .site").filter({ has: page.locator('[data-landmark="royal_castle"]') });
    await castle.press("Enter");
    const inspector = page.locator("aside.inspect");
    await expect(inspector.locator(".landmark-art")).toBeVisible();
    await expect(inspector.locator("image")).toHaveCount(0);
    expect(await inspector.locator(".landmark-art path").count()).toBeGreaterThan(5);
    await inspector.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator("svg.board .menace").first().press("Enter");
    await expect(inspector.locator(".figure")).toBeVisible();
    await expect(inspector.locator("image")).toHaveCount(0);
  });

  test("clicking a hovered piece swaps the hover card for the inspector", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    const menace = page.locator(".menace").first();
    await menace.hover();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await menace.click();
    await expect(page.locator("aside.inspect")).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  });

  test("the hover card survives a state change under a still pointer", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    await debugGrant(page);
    await page.getByRole("button", { name: /Build Route/ }).click();
    await pick(page.locator(".route.hl").first());
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Undo" })).toBeEnabled();
    const { x, y } = await discCentre(page.locator(".region").nth(4));
    await page.mouse.move(x, y);
    const tip = page.getByRole("tooltip");
    await expect(tip).toBeVisible();
    await page.keyboard.press("Control+z");
    await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
    await page.waitForTimeout(200);
    await expect(tip).toBeVisible();
  });

  test.describe("with large text", () => {
    test.use({ viewport: { width: 1400, height: 900 } });

    test("the card stays on the board and off the hovered Region", async ({ page }) => {
      await startHotseat(page, { textScale: 1.5 });
      await completeSetup(page);
      // Zoom in so Regions sit right at the board's edges.
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.mouse.move(2, 2);
      const board = await page.locator("svg.board").boundingBox();
      if (!board) throw new Error("board not rendered");
      const regions = page.locator(".region");
      const inside = (d: { x: number; y: number }) =>
        d.x > board.x + 20 && d.x < board.x + board.width - 20 && d.y > board.y + 20 && d.y < board.y + board.height - 20;
      const discs = (
        await regions.evaluateAll((els) =>
          els.map((el, i) => {
            const r = el.querySelector('circle[r="17"]')!.getBoundingClientRect();
            return { i, x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }),
        )
      ).filter(inside);
      const top = discs.reduce((a, b) => (b.y < a.y ? b : a));
      const left = discs.reduce((a, b) => (b.x < a.x ? b : a));
      const right = discs.reduce((a, b) => (b.x > a.x ? b : a));
      for (const d of [top, left, right]) {
        await page.mouse.move(2, 2);
        await page.mouse.move(d.x, d.y);
        const tip = page.getByRole("tooltip");
        await expect(tip).toBeVisible();
        const card = await tip.boundingBox();
        if (!card) throw new Error("tooltip not rendered");
        const { box: disc } = await discCentre(regions.nth(d.i));
        expect(card.x).toBeGreaterThanOrEqual(board.x);
        expect(card.x + card.width).toBeLessThanOrEqual(board.x + board.width);
        expect(card.y).toBeGreaterThanOrEqual(board.y);
        expect(overlaps(card, disc)).toBe(false);
      }
    });
  });
});

/**
 * Pieces under a harvest note, each taken as a disc of 10 board units around
 * its origin (a Site's centre, a Banner's foot, a Menace's centre).
 */
const coveredPieces = (page: Page) =>
  page.evaluate(() => {
    const notes = [...document.querySelectorAll(".note rect")].map((n) => n.getBoundingClientRect());
    return [...document.querySelectorAll(".site, .banner, .menace")]
      .map((el) => (el as SVGGraphicsElement).getScreenCTM()!)
      .filter((m) => notes.some((r) => Math.hypot(Math.max(r.left - m.e, 0, m.e - r.right), Math.max(r.top - m.f, 0, m.f - r.bottom)) < 10 * m.a)).length;
  });

test.describe("harvest notes", () => {
  test("a note never covers a Site, Banner or Menace", async ({ page }) => {
    await startHotseat(page);
    await completeSetup(page);
    await debugGrant(page);
    // Walk the Toll Troll next to one of my Banners so its Region shows a note.
    await page.getByRole("button", { name: /Hire a Warden/ }).click();
    await page.locator('.menace.hl[aria-label^="Toll Troll"]').click();
    const target = await page.evaluate(() => {
      const mine = [...document.querySelectorAll(".banner.mine")].map((e) => e.getBoundingClientRect());
      const regions = [...document.querySelectorAll(".region.hl")].map((e) => e.querySelector('circle[r="17"]')!.getBoundingClientRect());
      let best = { d: Infinity, i: -1 };
      for (const b of mine)
        regions.forEach((r, i) => {
          const d = Math.hypot(b.x - r.x, b.y - r.y);
          if (d < best.d) best = { d, i };
        });
      return best.i;
    });
    expect(target).toBeGreaterThanOrEqual(0);
    const { x, y } = await discCentre(page.locator(".region.hl").nth(target));
    await page.mouse.click(x, y);
    await page.mouse.move(2, 2);
    // Crowded Regions may retain a badge at either zoom level. Both forms
    // must keep the gameplay pieces clear.
    await expect(page.locator(".note, .note-badge")).toHaveCount(1);
    expect(await coveredPieces(page)).toBe(0);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(page.locator(".note, .note-badge")).toHaveCount(1);
    expect(await coveredPieces(page)).toBe(0);
  });
});

test("restored beach Sites can build roads along the shoreline", async ({ page }) => {
  // The Greenvale's Sites, whatever its layout: the published 36, then the beach.
  await startHotseat(page, {}, "The Greenvale");
  await expect(page.locator(".site")).toHaveCount(43);
  await expect(page.locator(".route:not(.hl) path.hit").first()).toHaveCSS("pointer-events", "none");
  // The seven restored junctions are appended after the published 36 Sites.
  await page.locator(".site").nth(36).click();
  const coast = page.locator(".route.hl").filter({ has: page.locator('path.hit[d*="L"]') });
  const roads = await coast.locator("path.hit").evaluateAll((els) => els.map((el) => {
    const path = el as SVGPathElement;
    const p = path.getPointAtLength(path.getTotalLength() / 2);
    const point = new DOMPoint(p.x, p.y).matrixTransform(path.getScreenCTM()!);
    const style = getComputedStyle(path);
    return { bends: (path.getAttribute("d")?.match(/L/g) ?? []).length, fill: style.fill, pointerEvents: style.pointerEvents, x: point.x, y: point.y };
  }));
  const road = roads.find((r) => r.bends > 1)!;
  expect(road).toBeDefined();
  expect(road.fill).toBe("none");
  expect(road.pointerEvents).toBe("stroke");
  await page.mouse.click(road.x, road.y);
  await expect(page.locator('.route[data-owned]')).toHaveCount(1);
});

test("tapping the empty sea cancels an armed tool", async ({ page }) => {
  await startHotseat(page);
  await completeSetup(page);
  await debugGrant(page);

  // Arm Build Route: the Cancel button appears in the hint toast.
  await page.getByRole("button", { name: /Build Route/ }).click();
  const cancel = page.getByRole("button", { name: /Cancel/ });
  await expect(cancel).toBeVisible();

  // Find a point on the sea: inside the board SVG but not on any
  // interactive element (role="button").
  const seaPoint = await page.evaluate(() => {
    const svg = document.querySelector("svg.board");
    if (!svg) return null;
    const r = svg.getBoundingClientRect();
    // Scan a grid of points inside the board for one that hits no button.
    for (let fx = 0.02; fx < 0.98; fx += 0.04) {
      for (let fy = 0.02; fy < 0.98; fy += 0.04) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const el = document.elementFromPoint(x, y);
        if (el && svg.contains(el) && !el.closest("[role='button']")) {
          return { x, y };
        }
      }
    }
    return null;
  });
  if (!seaPoint) throw new Error("no sea point found on the board");
  await page.mouse.click(seaPoint.x, seaPoint.y);

  // The tool is disarmed: the Cancel button and the hint toast are gone.
  await expect(cancel).toHaveCount(0);
  await expect(page.locator(".toasts .hint")).toHaveCount(0);

  // The Build Route button is no longer in its armed state.
  await expect(page.getByRole("button", { name: /Build Route/ })).not.toHaveClass(/on/);
});
