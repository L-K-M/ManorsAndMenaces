import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import type { CreateMatchResponse, GuestSessionResponse, MatchView, SubmitCommandsResponse } from "@manors-menaces/protocol";
import { getLegalActions, type CommandIntent, type GameCommand, type GameState } from "@manors-menaces/rules";
import { RIVALS } from "@manors-menaces/content";
import { text } from "../src/notices.js";
import { chooseAction } from "@manors-menaces/ai";
import { createRng, seedRng } from "@manors-menaces/rules";
import { createApp } from "../src/app.js";
import { actorOf } from "../src/notices.js";
import { engineFor } from "./engines.js";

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

let seq = 0;
function command(state: GameState, playerId: string, intent: CommandIntent): GameCommand {
  return { ...intent, commandId: `leave-${++seq}`, matchId: state.matchId, playerId } as GameCommand;
}

async function view(matchId: string, token: string): Promise<MatchView> {
  const res = await api<MatchView>(`/api/matches/${matchId}`, token);
  expect(res.status).toBe(200);
  return res.data;
}

describe("leaving a match", () => {
  it("during play, the seat becomes a computer player that keeps playing without the leaver", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    expect((await view(matchId, alice.token)).status).toBe("playing");

    expect((await api(`/api/matches/${matchId}/leave`, bob.token, {})).status).toBe(200);
    const after = await view(matchId, alice.token);
    const bobSeat = after.seats.find((s) => s.playerId === "P2");
    expect(bobSeat?.kind).toBe("ai");
    expect(bobSeat?.displayName).toBe("Bob"); // the name stays, the computer plays it
    // Bob is out: no view, no commands.
    expect((await api(`/api/matches/${matchId}`, bob.token)).status).toBe(403);

    // Drive Alice with the local AI; when P2 must act, the server's own AI moves.
    const rng = createRng(seedRng("takeover"));
    const deadline = Date.now() + 20_000;
    let sawComputerMove = false;
    while (Date.now() < deadline && !sawComputerMove) {
      const v = await view(matchId, alice.token);
      const s = v.state as GameState;
      if (!s || s.status === "finished") break;
      if (actorOf(s) === "P2") {
        const r0 = v.revision;
        for (let i = 0; i < 50 && !sawComputerMove; i++) {
          await new Promise((r) => setTimeout(r, 100));
          const v2 = await view(matchId, alice.token);
          if (v2.revision > r0) sawComputerMove = true;
        }
        break;
      }
      const engine = engineFor(v.mapId);
      const legal = getLegalActions(engine.ctx, s, "P1");
      const fallback: CommandIntent = legal.mode === "main" ? { type: "end_main_phase" } : legal.mode === "banner_assignment" ? { type: "assign_banners", assignments: {} } : { type: "end_turn" };
      const intent = chooseAction(engine, s, "P1", { level: "easy", rng }) ?? fallback;
      const res = await api<SubmitCommandsResponse>(`/api/matches/${matchId}/commands`, alice.token, {
        matchId,
        expectedRevision: s.revision,
        commands: [command(s, "P1", intent)],
      });
      if (!res.data.accepted) {
        const r2 = await api<SubmitCommandsResponse>(`/api/matches/${matchId}/commands`, alice.token, {
          matchId,
          expectedRevision: s.revision,
          commands: [command(s, "P1", fallback)],
        });
        expect(r2.data.accepted, JSON.stringify(res.data.error)).toBe(true);
      }
    }
    expect(sawComputerMove).toBe(true);
  }, 30_000);

  it("in the lobby, a joiner frees the seat; the creator's leaving deletes the match and tells the others over the socket", async () => {
    const alice = await guest("Alice");
    const carol = await guest("Carol");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 3, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", carol.token, { inviteCode: created.data.inviteCode, displayName: "Carol" });

    // Carol watches the lobby over a socket, as an open waiting room does.
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?token=${carol.token}`);
    const messages: { type: string; matchId?: string }[] = [];
    await new Promise<void>((r) => ws.on("open", () => r()));
    ws.on("message", (raw) => messages.push(JSON.parse(String(raw)) as { type: string; matchId?: string }));
    ws.send(JSON.stringify({ type: "subscribe", matchId }));
    await new Promise((r) => setTimeout(r, 100));

    // Carol leaves: her seat is open again and she is no longer a member.
    expect((await api(`/api/matches/${matchId}/leave`, carol.token, {})).status).toBe(200);
    const afterCarol = await view(matchId, alice.token);
    expect(afterCarol.seats.find((s) => s.playerId === "P2")?.kind).toBe("open");
    expect((await api(`/api/matches/${matchId}`, carol.token)).status).toBe(403);

    // The creator leaves: the match is gone for everyone, and Carol's socket hears it.
    expect((await api(`/api/matches/${matchId}/leave`, alice.token, {})).status).toBe(200);
    expect((await api(`/api/matches/${matchId}`, alice.token)).status).toBe(404);
    await new Promise((r) => setTimeout(r, 200));
    expect(messages.some((m) => m.type === "match_deleted" && m.matchId === matchId)).toBe(true);
    // Its invite code no longer joins anything.
    const dave = await guest("Dave");
    expect((await api("/api/matches/join", dave.token, { inviteCode: created.data.inviteCode, displayName: "Dave" })).status).toBe(404);
    ws.close();
  });

  it("refuses leaving a match you are not in, or one that is finished", async () => {
    const alice = await guest("Alice");
    const mallory = await guest("Mallory");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const matchId = created.data.matchId;
    expect((await api(`/api/matches/${matchId}/leave`, mallory.token, {})).status).toBe(403);
    app.store.db.prepare("UPDATE matches SET status = 'finished' WHERE id = ?").run(matchId);
    expect((await api(`/api/matches/${matchId}/leave`, alice.token, {})).status).toBe(409);
  });
});

describe("filling a lobby with computer players", () => {
  it("the creator fills the open seats with named rivals and the match starts", async () => {
    const alice = await guest("Alice");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 4, rulesetName: "standard" });
    const matchId = created.data.matchId;
    const view = (await api<MatchView>(`/api/matches/${matchId}/fill-ai`, alice.token, {})).data;
    expect(view.status).toBe("playing");
    const aiSeats = view.seats.filter((s) => s.kind === "ai");
    expect(aiSeats).toHaveLength(3);
    expect(new Set(aiSeats.map((s) => s.displayName)).size).toBe(3); // distinct rivals
    expect(aiSeats.every((s) => s.displayName !== "Open seat")).toBe(true);
    // Filling again once started is a conflict.
    expect((await api(`/api/matches/${matchId}/fill-ai`, alice.token, {})).status).toBe(409);
  });

  it("keeps a new rival distinct from a human with the same name", async () => {
    const name = text(createRng(seedRng("collision:fill")).shuffle(RIVALS)[0]!.nameKey);
    const alice = await guest(name);
    const { data } = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: name, seatCount: 2, rulesetName: "standard" });
    app.store.db.prepare("UPDATE matches SET seed = ? WHERE id = ?").run("collision", data.matchId);
    const filled = await api<MatchView>(`/api/matches/${data.matchId}/fill-ai`, alice.token, {});
    expect(filled.data.seats.map((s) => s.displayName)).toEqual([name, `${name} (2)`]);
  });

  it("only the creator may fill, and only while in the lobby", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 3, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    expect((await api(`/api/matches/${matchId}/fill-ai`, bob.token, {})).status).toBe(403);
    // Once playing (here: after the creator filled), filling is a conflict.
    await api(`/api/matches/${matchId}/fill-ai`, alice.token, {});
    expect((await api(`/api/matches/${matchId}/fill-ai`, alice.token, {})).status).toBe(409);
  });
});

describe("takeover visibility and edge cases", () => {
  async function wsClient(token: string, matchId: string) {
    const ws = new WebSocket(`${base.replace("http", "ws")}/api/ws?token=${token}`);
    const messages: { type: string; match?: MatchView; matchId?: string }[] = [];
    await new Promise<void>((r) => ws.on("open", () => r()));
    ws.on("message", (raw) => messages.push(JSON.parse(String(raw)) as { type: string; match?: MatchView; matchId?: string }));
    ws.send(JSON.stringify({ type: "subscribe", matchId }));
    await new Promise((r) => setTimeout(r, 100));
    return { ws, messages };
  }

  it("the other players see the seat become a computer player over their socket", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const { ws, messages } = await wsClient(alice.token, matchId);
    await api(`/api/matches/${matchId}/leave`, bob.token, {});
    await new Promise((r) => setTimeout(r, 200));
    const update = messages.map((m) => m.match).find((m) => m?.seats.find((s) => s.playerId === "P2")?.kind === "ai");
    expect(update).toBeTruthy();
    ws.close();
  });

  it("when the last human leaves, the match is removed and its watchers are told", async () => {
    const alice = await guest("Alice");
    // One human seat plus a computer seat: Alice is the only human.
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, {
      displayName: "Alice",
      seatCount: 2,
      rulesetName: "standard",
      aiSeats: [{ displayName: "Robo", level: "easy" }],
    });
    const matchId = created.data.matchId;
    const { ws, messages } = await wsClient(alice.token, matchId);
    expect((await view(matchId, alice.token)).status).toBe("playing");
    expect((await api(`/api/matches/${matchId}/leave`, alice.token, {})).status).toBe(200);
    expect((await api(`/api/matches/${matchId}`, alice.token)).status).toBe(404);
    await new Promise((r) => setTimeout(r, 200));
    expect(messages.some((m) => m.type === "match_deleted" && m.matchId === matchId)).toBe(true);
    // Nobody's list has it any more.
    const list = await api<MatchView[]>("/api/matches", alice.token);
    expect(list.data.some((m) => m.matchId === matchId)).toBe(false);
    ws.close();
  });

  it("the remaining human still gets the match-over notice and a result", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "mvp" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const notices: { userId: string; kind: string }[] = [];
    app.service.notify = (userId, notice) => {
      notices.push({ userId, kind: notice.kind });
      return true;
    };
    await api(`/api/matches/${matchId}/leave`, bob.token, {});
    // Drive Alice with the local AI until the match (against the takeover AI) ends.
    const rng = createRng(seedRng("final-notice"));
    const deadline = Date.now() + 60_000;
    let steps = 0;
    while (Date.now() < deadline && steps < 400) {
      steps++;
      const v = await view(matchId, alice.token);
      const s = v.state as GameState;
      if (s.status === "finished") break;
      const actor = actorOf(s);
      if (actor !== "P1") {
        await new Promise((r) => setTimeout(r, 50)); // the server's AI plays P2
        continue;
      }
      const engine = engineFor(v.mapId);
      const legal = getLegalActions(engine.ctx, s, "P1");
      const fallback: CommandIntent = legal.mode === "main" ? { type: "end_main_phase" } : legal.mode === "banner_assignment" ? { type: "assign_banners", assignments: {} } : { type: "end_turn" };
      const intent = chooseAction(engine, s, "P1", { level: "easy", rng }) ?? fallback;
      const res = await api<SubmitCommandsResponse>(`/api/matches/${matchId}/commands`, alice.token, { matchId, expectedRevision: s.revision, commands: [command(s, "P1", intent)] });
      if (!res.data.accepted) await api(`/api/matches/${matchId}/commands`, alice.token, { matchId, expectedRevision: s.revision, commands: [command(s, "P1", fallback)] });
    }
    const final = await view(matchId, alice.token);
    expect(final.status).toBe("finished");
    expect(final.state?.winnerId).toBeTruthy();
    expect(notices.some((n) => n.userId === alice.userId && n.kind === "match_over")).toBe(true);
  }, 90_000);

  it("leaving while your own decision (a prophecy) is pending hands it to the computer", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    // Put a prophecy decision on P2's plate.
    const raw = app.store.match(matchId)?.state;
    expect(raw).toBeTruthy();
    const patched = { ...raw!, pending: { kind: "prophecy", playerId: "P2", cardIds: raw!.cardDeck.slice(0, 3) } };
    app.store.db.prepare("UPDATE matches SET state_snapshot = ? WHERE id = ?").run(JSON.stringify(patched), matchId);
    expect((await api(`/api/matches/${matchId}/leave`, bob.token, {})).status).toBe(200);
    // The computer now resolves P2's prophecy.
    const deadline = Date.now() + 10_000;
    let resolved = false;
    while (Date.now() < deadline && !resolved) {
      const v = await view(matchId, alice.token);
      if (v.revision > 0 && !v.state?.pending) resolved = true;
      else await new Promise((r) => setTimeout(r, 100));
    }
    expect(resolved).toBe(true);
  }, 20_000);

  it("a command in flight versus leaving: both orders stay consistent", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const v0 = await view(matchId, alice.token);
    const s0 = v0.state as GameState;
    const actorToken = s0.activePlayerId === v0.youAre ? alice.token : bob.token;
    const actorId = s0.activePlayerId as string;
    const site = getLegalActions(engineFor(v0.mapId).ctx, s0, actorId).initialManorSites[0] as string;
    const cmd = command(s0, actorId, { type: "place_initial_manor", siteId: site });
    // Submit first, then the actor leaves.
    const ok = await api<SubmitCommandsResponse>(`/api/matches/${matchId}/commands`, actorToken, { matchId, expectedRevision: s0.revision, commands: [cmd] });
    expect(ok.data.accepted).toBe(true);
    expect((await api(`/api/matches/${matchId}/leave`, actorToken, {})).status).toBe(200);
    // View as the player who stayed.
    const otherToken = actorToken === alice.token ? bob.token : alice.token;
    const v1 = await view(matchId, otherToken);
    expect(v1.revision).toBe(s0.revision + 1);
    // Leaving first, then submitting: 403, and the command is not applied.
    const bob2 = await guest("Bob2");
    const created2 = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const m2 = created2.data.matchId;
    await api("/api/matches/join", bob2.token, { inviteCode: created2.data.inviteCode, displayName: "Bob2" });
    await api(`/api/matches/${m2}/leave`, bob2.token, {});
    const v2 = await view(m2, alice.token);
    const s2 = v2.state as GameState;
    const cmd2 = command(s2, "P2", { type: "place_initial_manor", siteId: getLegalActions(engineFor(v2.mapId).ctx, s2, "P2").initialManorSites[0] as string });
    expect((await api(`/api/matches/${m2}/commands`, bob2.token, { matchId: m2, expectedRevision: s2.revision, commands: [cmd2] })).status).toBe(403);
    expect((await view(m2, alice.token)).revision).toBe(s2.revision);
  });

  it("a second tab of the leaver gets no further updates and 403 on submit", async () => {
    const alice = await guest("Alice");
    const bob = await guest("Bob");
    const created = await api<CreateMatchResponse>("/api/matches", alice.token, { displayName: "Alice", seatCount: 2, rulesetName: "standard" });
    const matchId = created.data.matchId;
    await api("/api/matches/join", bob.token, { inviteCode: created.data.inviteCode, displayName: "Bob" });
    const { ws, messages } = await wsClient(bob.token, matchId);
    const updatesBefore = messages.filter((m) => m.type === "match_update").length;
    await api(`/api/matches/${matchId}/leave`, bob.token, {});
    // Alice acts: revision grows, but Bob's tab must not get the update.
    const v = await view(matchId, alice.token);
    const s = v.state as GameState;
    const actorId = s.activePlayerId as string;
    const token = actorId === v.youAre ? alice.token : bob.token;
    if (actorId === "P2") {
      // wait for the takeover AI to move instead
      await new Promise((r) => setTimeout(r, 500));
    } else {
      const site = getLegalActions(engineFor(v.mapId).ctx, s, actorId).initialManorSites[0] as string;
      await api(`/api/matches/${matchId}/commands`, token, { matchId, expectedRevision: s.revision, commands: [command(s, actorId, { type: "place_initial_manor", siteId: site })] });
    }
    await new Promise((r) => setTimeout(r, 300));
    const updatesAfter = messages.filter((m) => m.type === "match_update").length;
    expect(updatesAfter).toBe(updatesBefore);
    // And submitting from the left player's tab is a clean 403.
    const s2 = (await view(matchId, alice.token)).state as GameState;
    const cmd = command(s2, "P2", { type: "end_turn" });
    expect((await api(`/api/matches/${matchId}/commands`, bob.token, { matchId, expectedRevision: s2.revision, commands: [cmd] })).status).toBe(403);
    ws.close();
  });
});
