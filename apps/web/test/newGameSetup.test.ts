import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberedSetup, rememberSetup } from "../src/lib/game/newGameSetup.js";

const KEY = "mm.newGameSetup.v1";

describe("newGameSetup", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns defaults when nothing is stored", () => {
    expect(rememberedSetup()).toEqual({ count: 3, island: "", mode: "standard" });
  });

  it("round-trips a saved setup", () => {
    rememberSetup({ count: 4, island: "hollowmere", mode: "mvp" });
    expect(rememberedSetup()).toEqual({ count: 4, island: "hollowmere", mode: "mvp" });
  });

  it("falls back when the stored count is invalid", () => {
    store.set(KEY, JSON.stringify({ count: 7, island: "", mode: "standard" }));
    expect(rememberedSetup().count).toBe(3);
  });

  it("falls back when the stored island no longer exists", () => {
    store.set(KEY, JSON.stringify({ count: 2, island: "removed-island", mode: "standard" }));
    expect(rememberedSetup().island).toBe("");
  });

  it("falls back when the stored mode is invalid", () => {
    store.set(KEY, JSON.stringify({ count: 2, island: "", mode: "chaos" }));
    expect(rememberedSetup().mode).toBe("standard");
  });

  it("falls back when the stored JSON is corrupt", () => {
    store.set(KEY, "not json{{{");
    expect(rememberedSetup()).toEqual({ count: 3, island: "", mode: "standard" });
  });

  it("accepts an empty island (any island)", () => {
    rememberSetup({ count: 2, island: "", mode: "standard" });
    expect(rememberedSetup().island).toBe("");
  });

  it("keeps working when storage is unavailable", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => rememberSetup({ count: 2, island: "", mode: "standard" })).not.toThrow();
    expect(rememberedSetup()).toEqual({ count: 3, island: "", mode: "standard" });
  });
});
