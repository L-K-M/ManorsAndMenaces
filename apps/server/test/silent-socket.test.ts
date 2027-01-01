import { createECDH } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { connect, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { chooseAction, fallbackIntents } from "@manors-menaces/ai";
import type { GuestSessionResponse, MatchNotice, MatchView, ServerMessage, SubmitCommandsResponse } from "@manors-menaces/protocol";
import { createRng, seedRng, type GameCommand, type GameState } from "@manors-menaces/rules";
import { createApp } from "../src/app.js";
import { engineFor } from "./engines.js";

// A phone that loses its network leaves a half-open socket on the server:
// until the heartbeat drops it (a socket that misses its ping), the server
// believes the player is connected, so notices are sent into the dead socket
// and no push goes out. These tests pin that a notice is not skipped just
// because a socket is open: the send over a socket only counts once a later
// ping is answered, and the socket's close hands the notice over by push
// instead. Same guarantee as the restart tests: at least once, at most
// MAX_NOTICE_TRIES (5) hand-over attempts, remembered durably per match,
// seat, kind and revision.

let dir: string | null = null;
let app: ReturnType<typeof createApp>;
let base = "";
let pushes: { url: string; body: Buffer }[] = [];

afterEach(async () => {
  await app.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

async function start(heartbeatMs: number): Promise<void> {
  dir = mkdtempSync(join(tmpdir(), "mm-silent-"));
  pushes = [];
  const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
    pushes.push({ url: String(url), body: Buffer.from(init?.body as Uint8Array) });
    return new Response(null, { status: 201 });
  }) as typeof fetch;
  app = createApp({
    dbPath: join(dir, "test.sqlite"),
    webDist: null,
    aiDelayMs: 5,
    rateLimitPerSecond: 10_000,
    heartbeatMs,
    push: { subject: "mailto:test@example.org", fetch: fakeFetch },
  });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

async function api<T>(path: string, token: string | null, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, data: (await res.json()) as T };
}

const guest = async (name: string) => (await api<GuestSessionResponse>("/api/guest", null, { displayName: name })).data;

/** A browser's push keys (RFC 8291 receiver). */
function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = Buffer.from("0123456789abcdef");
  return { keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
}

/**
 * A raw TCP socket that completes the WebSocket upgrade but never answers a
 * ping: a phone whose network is gone. The server cannot tell until its
 * heartbeat drops the socket.
 */
function silentSocket(token: string): Promise<Socket> {
  const port = (app.server.address() as AddressInfo).port;
  return new Promise((resolve, reject) => {
    const sock = connect(port, "127.0.0.1");
    let buf = Buffer.alloc(0);
    let done = false;
    sock.on("connect", () => {
      sock.write(
        `GET /api/ws?token=${encodeURIComponent(token)} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    sock.on("data", (chunk: Buffer) => {
      if (done) return;
      buf = Buffer.concat([buf, chunk]);
      const i = buf.indexOf("\r\n\r\n");
      if (i < 0) return;
      const head = buf.subarray(0, i).toString("latin1");
      if (!head.startsWith("HTTP/1.1 101")) return reject(new Error(`upgrade refused: ${head.split("\r\n")[0]}`));
      done = true;
      resolve(sock);
    });
    sock.on("error", reject);
  });
}

/** The pending_notices a background connection gets on connect. */
async function pendingNoticesOf(token: string): Promise<{ notices: MatchNotice[]; closed: Promise<void> }> {
  const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?token=${encodeURIComponent(token)}&mode=background`);
  let onClose: () => void = () => {};
  const closed = new Promise<void>((r) => (onClose = r));
  ws.on("close", () => onClose());
  try {
    const notices = await new Promise<MatchNotice[]>((resolve, reject) => {
      ws.on("message", (raw) => {
        const msg = JSON.parse(String(raw)) as ServerMessage;
        if (msg.type === "pending_notices") resolve(msg.notices);
      });
      ws.on("error", reject);
      setTimeout(() => reject(new Error("no pending_notices message")), 5_000);
    });
    return { notices, closed };
  } finally {
    ws.close();
  }
}

const actorOf = (s: GameState): string =>
  (s.pending?.kind === "reaction" ? s.pending.eligiblePlayerIds[0] : s.pending?.kind === "prophecy" || s.pending?.kind === "charge" ? s.pending.playerId : s.activePlayerId) as string;

let seq = 0;
/** Plays with easy-AI choices for every seat until `done(view)` holds; returns that view. */
async function playUntil(matchId: string, byPlayer: Record<string, GuestSessionResponse>, done: (v: MatchView) => boolean): Promise<MatchView> {
  const rng = createRng(seedRng("silent-socket"));
  const anyToken = Object.values(byPlayer)[0]!.token;
  for (let i = 0; i < 1_500; i++) {
    const view = (await api<MatchView>(`/api/matches/${matchId}`, anyToken)).data;
    if (done(view)) return view;
    const state = view.state as GameState | null;
    if (!state) return view; // the match has not started yet
    const actor = actorOf(state);
    const token = byPlayer[actor]!.token;
    const mine = (await api<MatchView>(`/api/matches/${matchId}`, token)).data.state as GameState;
    const engine = engineFor(view.mapId);
    const intents = [chooseAction(engine, mine, actor, { level: "easy", rng }), ...fallbackIntents(engine.ctx, mine, actor)].filter(Boolean);
    for (const intent of intents) {
      const command = { ...intent, commandId: `s-${++seq}`, matchId, playerId: actor } as GameCommand;
      const res = await api<SubmitCommandsResponse>(`/api/matches/${matchId}/commands`, token, { matchId, expectedRevision: mine.revision, commands: [command] });
      if (res.data.accepted) break;
    }
  }
  throw new Error("playUntil: the condition was never reached");
}

/** Two guests, Bob's push subscription at `endpoint`. */
async function guestsWithPush(endpoint: string): Promise<{ alice: GuestSessionResponse; bob: GuestSessionResponse }> {
  const alice = await guest("Alice");
  const bob = await guest("Bob");
  expect((await api(`/api/push/subscribe`, bob.token, { endpoint, keys: browserKeys().keys })).status).toBe(200);
  return { alice, bob };
}

/** A two-player match between the two guests. */
async function createMatch(alice: GuestSessionResponse, bob: GuestSessionResponse): Promise<{ matchId: string; byPlayer: Record<string, GuestSessionResponse>; bobPlayer: string }> {
  const created = await api<{ matchId: string; inviteCode: string }>(`/api/matches`, alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
  await api(`/api/matches/join`, bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
  const matchId = created.data.matchId;
  const alicePlayer = (await api<MatchView>(`/api/matches/${matchId}`, alice.token)).data.youAre as string;
  const bobPlayer = (await api<MatchView>(`/api/matches/${matchId}`, bob.token)).data.youAre as string;
  const byPlayer: Record<string, GuestSessionResponse> = { [alicePlayer]: alice, [bobPlayer]: bob };
  return { matchId, byPlayer, bobPlayer };
}

/** A normal WebSocket client (its library answers pings and can say goodbye). */
async function liveSocket(token: string): Promise<{ ws: WebSocket; notices: MatchNotice[] }> {
  const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?token=${encodeURIComponent(token)}`);
  await new Promise<void>((r) => ws.on("open", () => r()));
  const notices: MatchNotice[] = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw)) as ServerMessage;
    if (msg.type === "notice") notices.push(msg.notice);
  });
  return { ws, notices };
}

/** For "nothing more arrives": give stragglers time to show up. */
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms));
/** For "this arrives": poll instead of guessing how long delivery takes. */
async function waitFor(ok: () => boolean, ms = 3_000): Promise<void> {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
  if (!ok()) throw new Error(`waitFor: still not true after ${ms} ms`);
}

describe("notices during a silent socket (a phone that lost its network)", () => {
  it("a pong for an earlier ping cannot confirm a later notice", async () => {
    await start(300);
    const bob = await guest("Bob");
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?token=${bob.token}`, { autoPong: false });
    const ping = await new Promise<Buffer>((resolve) => ws.once("ping", resolve));
    const delivered = app.service.notify(bob.userId, { matchId: "gone", revision: 1, kind: "your_turn", title: "", body: "" });
    ws.pong(ping);
    await new Promise<void>((resolve) => ws.once("ping", () => resolve()));
    ws.terminate();
    expect(await delivered).toBe(false);
  });

  it("a new socket cannot acknowledge an older socket's notice", async () => {
    await start(150);
    const bob = await guest("Bob");
    const dead = await silentSocket(bob.token);
    const delivered = app.service.notify(bob.userId, { matchId: "gone", revision: 1, kind: "your_turn", title: "", body: "" });
    const { ws } = await liveSocket(bob.token);
    await new Promise<void>((resolve) => ws.once("ping", () => resolve()));
    dead.destroy();
    expect(await delivered).toBe(false);
    ws.close();
  });

  it("pushes a Quest claim when its only recipient goes silent", async () => {
    await start(5000);
    const endpoint = "https://fcm.googleapis.com/fcm/send/quest";
    const { alice, bob } = await guestsWithPush(endpoint);
    const { matchId } = await createMatch(alice, bob);
    const count = pushes.length;
    const dead = await silentSocket(bob.token);
    const delivered = app.service.notify(bob.userId, { matchId, revision: 1, kind: "quest_claimed", title: "Quest", body: "Claimed" });
    dead.destroy();
    expect(await delivered).toBe(true);
    expect(pushes.slice(count).map((p) => p.url)).toEqual([endpoint]);
  });

  it("hands a notice over by push as soon as the socket has missed its ping, and remembers it durably", async () => {
    await start(3_000); // ping at 3 s; a socket that never pongs is dropped at ~6 s
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const endpoint = "https://fcm.googleapis.com/fcm/send/silent-phone";
    expect((await api(`/api/push/subscribe`, bob.token, { endpoint, keys: browserKeys().keys })).status).toBe(200);

    const t0 = Date.now();
    const raw = await silentSocket(bob.token); // the silence starts here
    const created = await api<{ matchId: string; inviteCode: string }>(`/api/matches`, alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    await api(`/api/matches/join`, bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const matchId = created.data.matchId;
    const alicePlayer = (await api<MatchView>(`/api/matches/${matchId}`, alice.token)).data.youAre as string;
    const bobPlayerId = (await api<MatchView>(`/api/matches/${matchId}`, bob.token)).data.youAre as string;
    const byPlayer: Record<string, GuestSessionResponse> = { [alicePlayer]: alice, [bobPlayerId]: bob };
    const bobPlayer = Object.keys(byPlayer).find((p) => byPlayer[p] === bob)!;
    // Play until it is the silenced player's turn: the "your turn" notice is
    // sent into the dead socket (on the old code it is marked delivered there).
    const view = await playUntil(matchId, byPlayer, (v) => actorOf(v.state as GameState) === bobPlayer);
    const revision = view.revision;

    await waitFor(() => pushes.some((p) => p.url === endpoint), 10_000);
    const waitMs = Date.now() - t0;
    console.log(`[silent-socket] push after the missed ping arrived ${waitMs} ms after the silence started (heartbeatMs 3000, drop at ~6000 ms)`);
    expect(waitMs).toBeLessThan(2 * 3_000 + 4_000);
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(1);
    // The hand-over is remembered durably, so a later trigger does not re-send it.
    await waitFor(() => app.store.sentNotice(matchId, bobPlayer, "your_turn", revision)?.sent_at != null);
    await settle(1_500); // no retrigger: exactly one push
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(1);
    raw.destroy();
  }, 30_000);

  it("a match that ends during the silence still reaches the player: pending_notices on reconnect, push when the dead socket closes", async () => {
    await start(120_000); // the heartbeat never fires during this test: the dead socket stays open
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const endpoint = "https://fcm.googleapis.com/fcm/send/silent-phone-2";
    expect((await api(`/api/push/subscribe`, bob.token, { endpoint, keys: browserKeys().keys })).status).toBe(200);

    const raw = await silentSocket(bob.token); // the silence starts here
    const created = await api<{ matchId: string; inviteCode: string }>(`/api/matches`, alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    await api(`/api/matches/join`, bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const matchId = created.data.matchId;
    const alicePlayer = (await api<MatchView>(`/api/matches/${matchId}`, alice.token)).data.youAre as string;
    const bobPlayerId = (await api<MatchView>(`/api/matches/${matchId}`, bob.token)).data.youAre as string;
    const byPlayer: Record<string, GuestSessionResponse> = { [alicePlayer]: alice, [bobPlayerId]: bob };
    const bobPlayer = Object.keys(byPlayer).find((p) => byPlayer[p] === bob)!;
    let bobTurnRevision = 0;
    let prevActor: string | null = null;
    // Play the whole match (the silenced player is driven over HTTP, as if the
    // phone could still send but not receive): a "your turn" notice and the
    // "match over" notice both fire during the silence.
    const final = await playUntil(matchId, byPlayer, (v) => {
      const s = v.state as GameState | null;
      const actor = s ? actorOf(s) : null;
      if (s && actor === bobPlayer && prevActor !== bobPlayer) bobTurnRevision = v.revision; // the turn just passed to them
      prevActor = actor;
      return v.status === "finished";
    });
    expect(final.status).toBe("finished");
    expect(bobTurnRevision).toBeGreaterThan(0);

    // While the dead socket is still open, nothing was pushed...
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(0);
    // ...and nothing was marked as delivered.
    expect(app.store.sentNotice(matchId, bobPlayer, "match_over", final.state!.revision)?.sent_at ?? null).toBeNull();

    // The phone is back and reconnects in the background: the match over must
    // be among the pending notices now.
    const pending = await pendingNoticesOf(bob.token);
    expect(pending.notices.some((n) => n.matchId === matchId && n.kind === "match_over")).toBe(true);
    await pending.closed;
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(0); // told over the socket, no push needed

    // When the dead socket finally closes (in the field: the heartbeat after
    // the missed ping), the notice that is still due — the match over — goes by
    // push exactly once; the turn notices of the finished match are stale.
    raw.destroy();
    await waitFor(() => pushes.filter((p) => p.url === endpoint).length >= 1, 5_000);
    await waitFor(() => app.store.sentNotice(matchId, bobPlayer, "match_over", final.state!.revision)?.sent_at != null);
    await settle(500);
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(1);
    expect(app.store.sentNotice(matchId, bobPlayer, "your_turn", bobTurnRevision)?.sent_at ?? null).toBeNull();
  }, 90_000);

  it("sends no second notice to a player who is really looking at the game (their socket answers pings)", async () => {
    await start(200); // many ping intervals during the test
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const endpoint = "https://fcm.googleapis.com/fcm/send/live-watcher";
    expect((await api(`/api/push/subscribe`, bob.token, { endpoint, keys: browserKeys().keys })).status).toBe(200);

    // A normal WebSocket client: the library answers the server's pings unseen.
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?token=${encodeURIComponent(bob.token)}`);
    await new Promise<void>((r) => ws.on("open", () => r()));
    const notices: MatchNotice[] = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw)) as ServerMessage;
      if (msg.type === "notice") notices.push(msg.notice);
    });

    const created = await api<{ matchId: string; inviteCode: string }>(`/api/matches`, alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    await api(`/api/matches/join`, bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const matchId = created.data.matchId;
    const alicePlayer = (await api<MatchView>(`/api/matches/${matchId}`, alice.token)).data.youAre as string;
    const bobPlayerId = (await api<MatchView>(`/api/matches/${matchId}`, bob.token)).data.youAre as string;
    const byPlayer: Record<string, GuestSessionResponse> = { [alicePlayer]: alice, [bobPlayerId]: bob };
    const bobPlayer = Object.keys(byPlayer).find((p) => byPlayer[p] === bob)!;
    const view = await playUntil(matchId, byPlayer, (v) => actorOf(v.state as GameState) === bobPlayer);

    await waitFor(() => notices.some((n) => n.kind === "your_turn"));
    await settle(1_200); // several ping intervals: the pongs confirm the notice
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(0);
    await waitFor(() => app.store.sentNotice(matchId, bobPlayer, "your_turn", view.revision)?.sent_at != null);
    ws.close();
  }, 30_000);
});

describe("goodbye versus dead line (the close code says which)", () => {
  it("a clean close (1000) before any ping counts as delivered: no push, sent remembered", async () => {
    await start(10_000); // no ping goes out during this test
    const endpoint = "https://fcm.googleapis.com/fcm/send/goodbye-1000";
    const { alice, bob } = await guestsWithPush(endpoint);
    const live = await liveSocket(bob.token);
    const { matchId, byPlayer, bobPlayer } = await createMatch(alice, bob);
    const view = await playUntil(matchId, byPlayer, (v) => actorOf(v.state as GameState) === bobPlayer);
    await waitFor(() => live.notices.some((n) => n.kind === "your_turn"));
    live.ws.close(1000); // looked at the game, thought "later", closed the tab
    await waitFor(() => app.store.sentNotice(matchId, bobPlayer, "your_turn", view.revision)?.sent_at != null);
    await settle(500);
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(0);
  }, 30_000);

  it("a destroyed TCP connection (1006, no close frame) still hands the notice over by push", async () => {
    await start(10_000);
    const endpoint = "https://fcm.googleapis.com/fcm/send/dead-line";
    const { alice, bob } = await guestsWithPush(endpoint);
    const raw = await silentSocket(bob.token);
    const { matchId, byPlayer, bobPlayer } = await createMatch(alice, bob);
    const view = await playUntil(matchId, byPlayer, (v) => actorOf(v.state as GameState) === bobPlayer);
    raw.destroy(); // no close frame: the server sees 1006
    await waitFor(() => pushes.some((p) => p.url === endpoint), 5_000);
    await waitFor(() => app.store.sentNotice(matchId, bobPlayer, "your_turn", view.revision)?.sent_at != null);
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(1);
  }, 30_000);

  it("two sockets of one user: the dead one drops first, the living one's goodbye still counts as delivered", async () => {
    await start(10_000);
    const endpoint = "https://fcm.googleapis.com/fcm/send/two-sockets";
    const { alice, bob } = await guestsWithPush(endpoint);
    const live = await liveSocket(bob.token);
    const raw = await silentSocket(bob.token); // a second connection that never pongs
    const { matchId, byPlayer, bobPlayer } = await createMatch(alice, bob);
    const view = await playUntil(matchId, byPlayer, (v) => actorOf(v.state as GameState) === bobPlayer);
    await waitFor(() => live.notices.some((n) => n.kind === "your_turn"));
    raw.destroy(); // 1006, but the living socket is still open: nothing is pushed yet
    await settle(300);
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(0);
    live.ws.close(1001); // going away, cleanly
    await waitFor(() => app.store.sentNotice(matchId, bobPlayer, "your_turn", view.revision)?.sent_at != null);
    await settle(500);
    expect(pushes.filter((p) => p.url === endpoint)).toHaveLength(0);
  }, 30_000);
});
