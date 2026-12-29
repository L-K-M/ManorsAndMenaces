import { describe, expect, it, vi } from "vitest";
import { rememberedSetup, rememberSetup } from "../src/lib/game/newGameSetup.js";

// The setup is held in memory for the app session, not in localStorage: a page
// reload starts fresh. These tests run in one module instance, so state carries
// between them — each test sets what it needs explicitly.

describe("newGameSetup", () => {
  it("returns defaults before anything is remembered", () => {
    expect(rememberedSetup()).toEqual({ count: 3, island: "" });
  });

  it("round-trips a saved setup", () => {
    rememberSetup({ count: 4, island: "hollowmere" });
    expect(rememberedSetup()).toEqual({ count: 4, island: "hollowmere" });
  });

  it("falls back when the remembered count is invalid", () => {
    rememberSetup({ count: 7 as number, island: "" });
    expect(rememberedSetup().count).toBe(3);
  });

  it("falls back when the remembered island no longer exists", () => {
    rememberSetup({ count: 2, island: "removed-island" });
    expect(rememberedSetup().island).toBe("");
  });

  it("accepts an empty island (any island)", () => {
    rememberSetup({ count: 2, island: "" });
    expect(rememberedSetup().island).toBe("");
  });

  it("a fresh module instance (page reload) starts from defaults", async () => {
    rememberSetup({ count: 4, island: "hollowmere" });
    // Simulate a page reload: a fresh import has no memory of the last setup.
    vi.resetModules();
    const fresh = await import("../src/lib/game/newGameSetup.js");
    expect(fresh.rememberedSetup()).toEqual({ count: 3, island: "" });
  });
});
