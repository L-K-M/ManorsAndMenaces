import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import type { CreateMatchResponse, GuestSessionResponse, MatchView } from "@manors-menaces/protocol";
import { createApp } from "../src/app.js";
import { HttpError, randomCode } from "../src/service.js";
import type { MatchRow } from "../src/store.js";

let app: ReturnType<typeof createApp>;
let base = "";

beforeEach(async () => {
  app = createApp({ dbPath: ":memory:", webDist: null, rateLimitPerSecond: 10_000 });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await app.close();
  vi.restoreAllMocks();
});

async function api<T>(path: string, token: string | null, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: (await res.json()) as T };
}

async function guest(name: string): Promise<GuestSessionResponse> {
  return (await api<GuestSessionResponse>("/api/guest", null, { displayName: name })).data;
}

describe("match invite codes", () => {
  it("draws 6-character codes from the unambiguous alphabet, never repeating one", () => {
    const user = app.service.authenticate(app.service.createGuest("Alice").token);
    const codes = new Set<string>();
    for (let i = 0; i < 120; i++) {
      const { inviteCode } = app.service.createMatch(user, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
      expect(inviteCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
      codes.add(inviteCode);
    }
    expect(codes.size).toBe(120);
  });

  it("shares the unbiased draw with the server's invite codes", () => {
    // 31 characters do not divide 256, so rejection sampling must keep
    // every character reachable and none outside the alphabet.
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = randomCode(31 * 4);
      expect(code).toMatch(/^[23456789abcdefghjkmnpqrstuvwxyz]+$/);
      for (const ch of code) seen.add(ch);
    }
    expect(seen.size).toBe(31);
  });

  it("redraws past a taken code instead of failing with a UNIQUE violation", () => {
    const user = app.service.authenticate(app.service.createGuest("Alice").token);
    let draws = 0;
    const spy = vi.spyOn(app.store, "matchByInvite").mockImplementation(() => {
      draws++;
      return draws === 1 ? ({ id: "m_taken" } as MatchRow) : undefined;
    });
    const { inviteCode } = app.service.createMatch(user, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    expect(draws).toBe(2);
    expect(spy.mock.calls[1]?.[0]).toBe(inviteCode);
  });

  it("answers 409, not 500, when no free code can be drawn", async () => {
    vi.spyOn(app.store, "matchByInvite").mockReturnValue({ id: "m_taken" } as MatchRow);
    const alice = await guest("Alice");
    const res = await api("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    expect(res.status).toBe(409);
    expect((res.data as { error: string }).error).toMatch(/invite code/);
  });

  it("accepts an invite code typed in lowercase", async () => {
    const alice = await guest("Alice");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const bob = await guest("Bob");
    const joined = await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode.toLowerCase(), displayName: "Bob" });
    expect(joined.status).toBe(200);
    expect((joined.data as { matchId: string }).matchId).toBe(created.data.matchId);
  });
});

describe("player names", () => {
  it("strips zero-width, bidi and DEL characters from guest and seat names", () => {
    const g = app.service.createGuest("A\u200bb\u202e\u2066c\u007f");
    expect(g.displayName).toBe("Abc");
  });

  it("keeps ZWNJ/ZWJ between letters (Persian, Indic, emoji) but strips them at the edges", () => {
    expect(app.service.createGuest("ع\u200cلی").displayName).toBe("ع\u200cلی");
    expect(app.service.createGuest("👨\u200d👩\u200d👧").displayName).toBe("👨\u200d👩\u200d👧");
    expect(app.service.createGuest("\u200dAli\u200c").displayName).toBe("Ali");
  });

  it("compares names for uniqueness ignoring ZWNJ/ZWJ", async () => {
    const alice = await guest("Ali\u200dce");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Ali\u200dce", seatCount: 2, rulesetName: "standard" });
    const bob = await guest("Bob");
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Alice" });
    const view = (await api<MatchView>(`/api/matches/${created.data.matchId}`, alice.token)).data;
    expect(view.seats.map((s) => s.displayName)).toEqual(["Ali\u200dce", "Alice (2)"]);
  });

  it("keeps a deduplicated name within the 24-character limit", () => {
    const user = app.service.authenticate(app.service.createGuest("A".repeat(40)).token);
    const { matchId } = app.service.createMatch(user, {
      displayName: "A".repeat(40),
      seatCount: 2,
      rulesetName: "standard",
      aiSeats: [{ displayName: "A".repeat(40), level: "easy" }],
    });
    const names = app.service.view(matchId, user).seats.map((s) => s.displayName);
    expect(names[0]).toBe("A".repeat(24));
    expect(names[1]).toHaveLength(24);
    expect(names[1]?.endsWith(" (2)")).toBe(true);
  });

  it("deduplicates seat names: a second Alice joins as Alice (2)", async () => {
    const alice = await guest("Alice");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 3, rulesetName: "standard" });
    const bob = await guest("Bob");
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Alice" });
    const carol = await guest("Carol");
    await api("/api/matches/join", carol.token, { inviteCode: created.data.inviteCode, displayName: "Alice" });
    const view = (await api<MatchView>(`/api/matches/${created.data.matchId}`, alice.token)).data;
    expect(view.seats.map((s) => s.displayName)).toEqual(["Alice", "Alice (2)", "Alice (3)"]);
  });

  it("keeps an AI seat name unique against the creator's", () => {
    const user = app.service.authenticate(app.service.createGuest("Alice").token);
    const { matchId } = app.service.createMatch(user, {
      displayName: "Alice",
      seatCount: 2,
      rulesetName: "standard",
      aiSeats: [{ displayName: "Alice", level: "easy" }],
    });
    const view = app.service.view(matchId, user);
    expect(view.seats.map((s) => s.displayName)).toEqual(["Alice", "Alice (2)"]);
  });

  it("throws HttpError, not a raw SQL error, from createMatch when codes run out", () => {
    const user = app.service.authenticate(app.service.createGuest("Alice").token);
    vi.spyOn(app.store, "matchByInvite").mockReturnValue({ id: "m_taken" } as MatchRow);
    try {
      app.service.createMatch(user, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
      expect.unreachable("createMatch should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(HttpError);
      expect((e as HttpError).status).toBe(409);
    }
  });
});
