import { expect, test, type Page } from "@playwright/test";
import { openSeat, setPlayerType } from "./seats";

// Storybook look: self-hosted fonts, SVG icons, the illustrated title
// screen and the parchment form controls.

async function openTitle(page: Page, settings: Record<string, unknown> = {}) {
  await page.goto("/");
  await page.evaluate((s) => {
    localStorage.setItem("mm.settings.v1", JSON.stringify({ animationSpeed: "normal", sound: false, ...s }));
    indexedDB.deleteDatabase("manors-menaces");
  }, settings);
  await page.reload();
}

test("fonts are self-hosted Alegreya faces, never a font CDN @mobile", async ({ page }) => {
  const fontRequests: string[] = [];
  page.on("request", (r) => {
    if (r.resourceType() === "font") fontRequests.push(r.url());
  });
  await openTitle(page);
  await page.evaluate(() => document.fonts.ready);

  const loaded = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, "")));
  expect(loaded).toContain("Alegreya SC");
  expect(loaded).toContain("Alegreya Sans");
  expect(await page.getByRole("heading", { name: "Manors & Menaces" }).evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Alegreya SC/);
  expect(await page.getByRole("button", { name: "Tutorial" }).evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Alegreya Sans/);

  expect(fontRequests.length).toBeGreaterThan(0);
  const origin = new URL(page.url()).origin;
  for (const url of fontRequests) {
    expect(new URL(url).origin).toBe(origin);
    expect(url).toMatch(/\.woff2(\?|$)/);
  }
});

test("the title screen is an illustrated realm with the menu on a card @mobile", async ({ page }) => {
  await openTitle(page);
  const vignette = page.locator(".vignette");
  await expect(vignette).toBeVisible();
  await expect(vignette).toHaveAttribute("aria-hidden", "true");
  const landscape = vignette.locator(".landscape");
  await expect(landscape).toBeVisible();
  await expect.poll(() => landscape.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThanOrEqual(960);
  expect(await landscape.evaluate((el) => getComputedStyle(el).objectFit)).toBe("cover");
  await expect(page.getByText("Build wisely. Trouble wanders.")).toBeVisible();

  const viewport = page.viewportSize()!;
  for (const name of ["New game", "Tutorial", "Play online", "Load game", "How to play", "Settings"]) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box, name).not.toBeNull();
    expect(box!.y + box!.height, `${name} fits on screen`).toBeLessThanOrEqual(viewport.height);
    expect(box!.x + box!.width, `${name} fits on screen`).toBeLessThanOrEqual(viewport.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
});

test("with an autosave, the whole title card fits short screens", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await openTitle(page, { animationSpeed: "off", privacyCurtain: false });
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("button", { name: "Begin" }).click();
  // Main menu opens the in-game menu (#10); leaving from there keeps the autosave.
  await page.getByRole("button", { name: "Main menu" }).click();
  await page.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "Exit to title" }).click();
  await page.getByRole("dialog", { name: "Leave this game?" }).getByRole("button", { name: "Exit to title" }).click();
  await expect(page.getByRole("button", { name: /^Continue/ })).toBeVisible();

  for (const size of [
    { width: 1024, height: 600 },
    { width: 360, height: 640 },
    { width: 1400, height: 900 },
  ]) {
    await page.setViewportSize(size);
    // The card, its last button and the version chip, not just the buttons.
    expect(await page.evaluate(() => document.documentElement.scrollHeight), `${size.width}x${size.height}`).toBeLessThanOrEqual(size.height);
    const menu = (await page.locator(".menu").boundingBox())!;
    const resume = (await page.getByRole("button", { name: /^Continue/ }).boundingBox())!;
    expect(resume.x + resume.width).toBeLessThanOrEqual(menu.x + menu.width);
  }
});

test("title scenery respects animation settings and reduced motion", async ({ page }) => {
  await openTitle(page);
  const mote = page.locator(".vignette .mote").first();
  expect(await mote.evaluate((el) => getComputedStyle(el).animationName)).not.toBe("none");

  await openTitle(page, { animationSpeed: "off" });
  await expect(page.locator(".vignette")).toHaveClass(/still/);
  expect(await mote.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");

  await openTitle(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await mote.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  expect(await page.locator(".vignette").evaluate((el) => el.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length)).toBe(0);
});

test("title menu stays usable without scenery and in high contrast @mobile", async ({ page }) => {
  await page.route("**/art/title-coast*.webp", (route) => route.abort());
  await openTitle(page);
  await expect(page.locator(".vignette .landscape")).toHaveCount(0);
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await expect(page.getByRole("button", { name: "Begin", exact: true })).toBeVisible();

  await page.unroute("**/art/title-coast*.webp");
  await openTitle(page, { highContrast: true });
  await expect(page.locator(".vignette .landscape")).toBeHidden();
  expect(await page.locator(".vignette").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 248, 232)");
  await expect(page.getByRole("button", { name: "New game", exact: true })).toBeVisible();
});

test("new-game controls stay in distinct player groups at large text @mobile", async ({ page }) => {
  for (const highContrast of [false, true]) {
    await openTitle(page, { textScale: 1.5, highContrast });
    await page.getByRole("button", { name: "New game" }).click();
    await page.getByRole("radio", { name: "4", exact: true }).check({ force: true });
    for (let n = 1; n <= 4; n++) {
      const group = page.getByRole("group", { name: `Player ${n}`, exact: true });
      // On a phone the computer seats are folded; open each to see its controls.
      await openSeat(page, n);
      await expect(group).toBeVisible();
      await expect(group.getByLabel(`Name of player ${n}`)).toBeVisible();
      await expect(group.getByLabel(`Player ${n} type`)).toBeVisible();
      if (n > 1) {
        await expect(group.getByLabel(`Player ${n} difficulty`)).toBeVisible();
        await expect(group.getByLabel(`Player ${n} rival`)).toBeVisible();
        await expect(group.locator("q")).toBeVisible();
      }
      expect(await group.evaluate((el) => {
        const outer = el.getBoundingClientRect();
        return [...el.querySelectorAll("input, select, q")].every((child) => {
          const box = child.getBoundingClientRect();
          return box.left >= outer.left && box.right <= outer.right && box.top >= outer.top && box.bottom <= outer.bottom;
        });
      })).toBe(true);
    }
    await setPlayerType(page, 2, "human");
    await expect(page.getByRole("group", { name: "Player 2", exact: true }).getByRole("combobox")).toHaveCount(1);
    await expect(page.getByRole("group", { name: "Player 3", exact: true }).getByLabel("Player 3 rival")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Begin", exact: true }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Begin", exact: true })).toBeInViewport({ ratio: 1 });
  }
});

test("radio options are compact selectable cards", async ({ page }) => {
  await openTitle(page);
  await page.getByRole("button", { name: "New game" }).click();

  // A global min-height for text fields used to stretch radios to 40px.
  const radio = page.getByRole("radio", { name: /Standard/ });
  const box = await radio.boundingBox();
  expect(box!.height).toBeLessThan(24);

  const card = page.locator("label", { has: radio });
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
  expect(accent).toBe("#2f6b3a");
  expect(await card.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(47, 107, 58)");

  await page.getByRole("radio", { name: /Core/ }).check();
  expect(await card.evaluate((el) => getComputedStyle(el).borderTopColor)).not.toBe("rgb(47, 107, 58)");
});

test("icon-only buttons draw SVG icons and keep their names", async ({ page }) => {
  await openTitle(page, { animationSpeed: "off", privacyCurtain: false });
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("button", { name: "Begin" }).click();

  for (const name of ["Main menu", "Settings", "Zoom in", "Zoom out", "Reset view", "Zoom to my holdings"]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button.locator("svg")).toHaveCount(1);
    expect((await button.textContent())?.trim(), `${name} has no glyph text`).toBe("");
  }
});

test("text-link buttons skip the button bevel", async ({ page }) => {
  await openTitle(page);
  // Same markup as the action hint's Cancel link, which needs a full turn
  // to reach; the global kit must not paint a raised face on it.
  const shadow = await page.evaluate(() => {
    const link = document.createElement("button");
    link.className = "link";
    link.textContent = "Cancel";
    document.body.append(link);
    return getComputedStyle(link).boxShadow;
  });
  expect(shadow).toBe("none");
});

test("pressing a button keeps a component's own transform", async ({ page }) => {
  await openTitle(page);
  // Some buttons are centred with transform (the victory pill, the Chronicle's
  // jump pill); the press must not replace it, or the button jumps away
  // from under the pointer and the click is lost.
  await page.evaluate(() => {
    // A component rule (a class, as Svelte scopes it), not an inline style.
    const style = document.createElement("style");
    style.textContent = ".centred.probe { position: fixed; left: 50%; top: 8px; z-index: 1000; transform: translateX(-50%); }";
    document.head.append(style);
    const b = document.createElement("button");
    b.id = "centred";
    b.className = "centred probe";
    b.textContent = "Centred";
    document.body.append(b);
  });
  const button = page.locator("#centred");
  const before = (await button.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  // Let the press transition finish.
  await page.waitForTimeout(200);
  const pressed = (await button.boundingBox())!;
  await page.mouse.up();
  expect(Math.abs(pressed.x - before.x)).toBeLessThan(1);
});

test("high contrast drops the paper texture and gradients", async ({ page }) => {
  await openTitle(page, { highContrast: true });
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundImage)).not.toMatch(/url\(/);
  const primary = page.getByRole("button", { name: "New game" });
  expect(await primary.evaluate((el) => getComputedStyle(el).backgroundImage)).toBe("none");
  expect(await primary.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(0, 54, 163)");
  expect(await primary.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(255, 255, 255)");

  // --paper-sheet feeds background-image, so it must stay a valid <image>.
  await primary.click();
  expect(await page.locator("section.panel").first().evaluate((el) => getComputedStyle(el).backgroundImage)).toMatch(/^linear-gradient/);
});

test("storybook portraits load for every rival and keep vector high-contrast alternatives @mobile", async ({ page }) => {
  await openTitle(page);
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });
  // On a phone the computer seat is folded; open it to reach the rival picker.
  await openSeat(page, 2);
  const portraits = {
    lord_mumble: "emperor-mumble", grum: "grum", madame_quill: "madame-quill",
    sir_brash: "dame-brash", tally_nib: "tally-nib", lady_fennick: "lady-fennick",
  };
  for (const [id, file] of Object.entries(portraits)) {
    await page.getByLabel("Player 2 rival", { exact: true }).selectOption(id);
    // The seat's legend portrait: on a phone the folded toggle carries a
    // second portrait, so an unscoped ".portrait image" is ambiguous there.
    const image = page.getByRole("group", { name: "Player 2", exact: true }).locator("legend .portrait image");
    await expect(image).toHaveAttribute("href", `/art/rivals/${file}.png`);
    const response = await page.request.get(`/art/rivals/${file}.png`);
    expect(response.ok()).toBe(true);
    expect(response.headers()["content-type"]).toContain("image/png");
  }
  await openTitle(page, { highContrast: true });
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await expect(page.locator(".portrait").first()).toBeVisible();
  await expect(page.locator(".portrait image")).toHaveCount(0);
});

test("duplicate player names block Begin with a visible reason", async ({ page }) => {
  await openTitle(page);
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });

  const begin = page.getByRole("button", { name: "Begin", exact: true });
  const name1 = page.getByLabel("Name of player 1");
  const name2 = page.getByLabel("Name of player 2");

  // Distinct names: Begin is enabled.
  await name1.fill("Alice");
  await name2.fill("Bertram");
  await expect(begin).toBeEnabled();

  // Same name (case-insensitive, trimmed): Begin is disabled, both inputs
  // are marked invalid, and the reason is visible.
  await name2.fill("  alice  ");
  await expect(begin).toBeDisabled();
  await expect(name1).toHaveAttribute("aria-invalid", "true");
  await expect(name2).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Every player needs a different name.")).toBeVisible();

  // Fixing the duplicate re-enables Begin and clears the invalid marks.
  await name2.fill("Cordelia");
  await expect(begin).toBeEnabled();
  await expect(name1).not.toHaveAttribute("aria-invalid", "true");
  await expect(name2).not.toHaveAttribute("aria-invalid", "true");
});

test("an empty name and a typed default name are duplicates, as shown", async ({ page }) => {
  await openTitle(page);
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });

  const begin = page.getByRole("button", { name: "Begin", exact: true });
  const name1 = page.getByLabel("Name of player 1");
  const name2 = page.getByLabel("Name of player 2");

  // An empty first name displays as "Player 1" at game start (start():
  // displayName = name.trim() || `Player ${i+1}`). A typed "Player 1" on the
  // second seat is therefore a duplicate — the old check skipped empty names
  // and let this through.
  await name1.fill("");
  await name2.fill("Player 1");
  await expect(begin).toBeDisabled();
  await expect(name1).toHaveAttribute("aria-invalid", "true");
  await expect(name2).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Every player needs a different name.")).toBeVisible();

  // Case-insensitive too: "player 1" matches the empty seat's "Player 1".
  await name2.fill("player 1");
  await expect(begin).toBeDisabled();

  // A genuinely different name re-enables Begin.
  await name2.fill("Bertram");
  await expect(begin).toBeEnabled();
});

test("Begin names both visible notes in aria-describedby", async ({ page }) => {
  await openTitle(page);
  await page.getByRole("button", { name: "New game", exact: true }).click();
  await page.getByRole("radio", { name: "2", exact: true }).check({ force: true });

  const begin = page.getByRole("button", { name: "Begin", exact: true });
  const name1 = page.getByLabel("Name of player 1");
  const name2 = page.getByLabel("Name of player 2");

  // Make both seats computers (no humans) AND create a duplicate name.
  await page.getByLabel("Player 1 type").selectOption("ai");
  await page.getByLabel("Player 2 type").selectOption("ai");
  await name1.fill("Same");
  await name2.fill("Same");

  // Both notes are visible: the duplicate-name error and the no-humans note.
  await expect(page.locator("#duplicate-names-note")).toBeVisible();
  await expect(page.locator("#no-humans-note")).toBeVisible();

  // aria-describedby must name BOTH, not just the first.
  const describedby = await begin.getAttribute("aria-describedby");
  expect(describedby).toContain("duplicate-names-note");
  expect(describedby).toContain("no-humans-note");
});
