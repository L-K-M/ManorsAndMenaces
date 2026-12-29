import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { CreateMatchResponse, GuestSessionResponse, MatchNotice } from "@manors-menaces/protocol";
import { createApp } from "../src/app.js";

let app: ReturnType<typeof createApp>;
let base = "";

beforeEach(async () => {
  app = createApp({ dbPath: ":memory:", webDist: null, aiDelayMs: 5, rateLimitPerSecond: 10_000 });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  await app.close();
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

async function twoPlayerMatch(): Promise<{ matchId: string; alice: GuestSessionResponse; bob: GuestSessionResponse }> {
  const alice = await guest("Alice");
  const bob = await guest("Bob");
  const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
  await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
  return { matchId: created.data.matchId, alice, bob };
}

describe("after a restart", () => {
  it("re-sends the waiting-turn notice to a player whose app is closed", async () => {
    const { matchId, alice } = await twoPlayerMatch();
    // The seat that must act first is the creator's; capture deliveries.
    const sent: { userId: string; notice: MatchNotice }[] = [];
    app.service.notify = (userId, notice) => sent.push({ userId, notice });
    app.service.resumeAll(); // what startup runs
    expect(sent).toHaveLength(1);
    expect(sent[0]?.userId).toBe(alice.userId);
    expect(sent[0]?.notice).toMatchObject({ matchId, kind: "your_turn" });
  });

  it("does not re-send once the player's app is connected", async () => {
    await twoPlayerMatch();
    const sent: MatchNotice[] = [];
    app.service.notify = (_userId, notice) => sent.push(notice);
    app.service.isConnected = () => true;
    app.service.resumeAll();
    expect(sent).toEqual([]);
  });

  it("leaves matches untouched for over 30 days alone", async () => {
    const { matchId } = await twoPlayerMatch();
    const stale = new Date(Date.now() - 40 * 24 * 60 * 60_000).toISOString();
    app.store.db.prepare("UPDATE matches SET updated_at = ? WHERE id = ?").run(stale, matchId);
    const sent: MatchNotice[] = [];
    app.service.notify = (_userId, notice) => sent.push(notice);
    app.service.resumeAll();
    expect(sent).toEqual([]);
  });
});
