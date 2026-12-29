import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import type { CreateMatchResponse, GuestSessionResponse, MatchView, SubmitCommandsResponse } from "@manors-menaces/protocol";
import { getLegalActions, type CommandIntent, type GameCommand, type GameState } from "@manors-menaces/rules";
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
