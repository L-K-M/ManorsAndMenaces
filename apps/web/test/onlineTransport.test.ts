import { beforeAll, describe, expect, it, vi } from "vitest";
import type { SeatConfig } from "@manors-menaces/protocol";
import { RULESET_VERSION, mvpRuleset, type GameCommand } from "@manors-menaces/rules";
import { engineFor } from "../src/lib/game/engine.js";
import { t } from "../src/lib/i18n.js";
import { ApiError, onlineTransport, type OnlineClient } from "../src/lib/online/client.js";
import type { Transport } from "../src/lib/game/session.svelte.js";

// ------------------------------------------------------------------ transport mapping

const submitThat = (fn: () => Promise<never>): OnlineClient => ({ submit: fn }) as unknown as OnlineClient;

describe("onlineTransport error mapping", () => {
  it("passes an accepted batch through", async () => {
    const state = { revision: 7 } as never;
    const client = { submit: async () => ({ accepted: true, revision: 7, events: [], state }) } as unknown as OnlineClient;
    const res = await onlineTransport(client, "m", () => {}).submit([], 6);
    expect(res).toEqual({ ok: true, state, events: [] });
  });

  it("keeps a rule rejection's code and state", async () => {
    const client = {
      submit: async () => ({ accepted: false, revision: 7, events: [], state: { revision: 7 } as never, error: { code: "REVISION_MISMATCH" } }),
    } as unknown as OnlineClient;
    const res = await onlineTransport(client, "m", () => {}).submit([], 6);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("REVISION_MISMATCH");
      expect(res.state?.revision).toBe(7);
    }
  });

  it("reports a server rejection as itself, not as a network error", async () => {
    const cases: [ApiError, string][] = [
      [new ApiError(409, "conflict", "COMMAND_ID_CONFLICT"), "COMMAND_ID_CONFLICT"],
      [new ApiError(400, "dup", "DUPLICATE_COMMAND_ID"), "DUPLICATE_COMMAND_ID"],
      [new ApiError(403, "not a member"), "NOT_A_MEMBER"], // #138 specializes 403; generic mapping stays for other statuses
      [new ApiError(404, "no such match"), "HTTP_404"],
      [new ApiError(401, "bad token"), "INVALID_SESSION"],
    ];
    for (const [err, code] of cases) {
      const res = await onlineTransport(submitThat(() => Promise.reject(err)), "m", () => {}).submit([], 1);
      expect(res).toEqual({ ok: false, code });
    }
  });

  it("keeps NETWORK only for a lost connection or a retryable status", async () => {
    for (const status of [500, 502, 503, 504]) {
      const retryable = await onlineTransport(submitThat(() => Promise.reject(new ApiError(status, "down"))), "m", () => {}).submit([], 1);
      expect(retryable).toEqual({ ok: false, code: "NETWORK" });
    }
    const lost = await onlineTransport(submitThat(() => Promise.reject(new TypeError("fetch failed"))), "m", () => {}).submit([], 1);
    expect(lost).toEqual({ ok: false, code: "NETWORK" });
  });

  it("maps a 429 to RATE_LIMITED, which the session retries with a longer pause", async () => {
    const limited = await onlineTransport(submitThat(() => Promise.reject(new ApiError(429, "slow down"))), "m", () => {}).submit([], 1);
    expect(limited).toEqual({ ok: false, code: "RATE_LIMITED" });
  });

  it("reloads the match on a COMMAND_ID_CONFLICT 409, so 'reloaded' is true", async () => {
    const state = { revision: 9 } as never;
    const client = {
      submit: () => Promise.reject(new ApiError(409, "conflict", "COMMAND_ID_CONFLICT")),
      getMatch: async () => ({ state, revision: 9 }),
    } as unknown as OnlineClient;
    const res = await onlineTransport(client, "m", () => {}).submit([], 1);
    expect(res).toEqual({ ok: false, code: "COMMAND_ID_CONFLICT", state });
  });

  it("still reports COMMAND_ID_CONFLICT when the reload fetch fails", async () => {
    const client = {
      submit: () => Promise.reject(new ApiError(409, "conflict", "COMMAND_ID_CONFLICT")),
      getMatch: () => Promise.reject(new TypeError("fetch failed")),
    } as unknown as OnlineClient;
    const res = await onlineTransport(client, "m", () => {}).submit([], 1);
    expect(res).toEqual({ ok: false, code: "COMMAND_ID_CONFLICT" });
  });
});

// ------------------------------------------------------------------ session behaviour

type SessionModule = typeof import("../src/lib/game/session.svelte.js");
let GameSession: SessionModule["GameSession"];

beforeAll(async () => {
  // session.svelte.ts is a runes module: outside the Svelte compiler `$state`
  // is an ordinary global call, so the identity stands in for it.
  const identity = <T>(value: T) => value;
  vi.stubGlobal("$state", Object.assign(identity, { raw: identity }));
  ({ GameSession } = await import("../src/lib/game/session.svelte.js"));
});

const seats: SeatConfig[] = [
  { playerId: "P1", displayName: "Alice", kind: "human", color: 0 },
  { playerId: "P2", displayName: "Bertram", kind: "human", color: 1 },
];

function onlineSession(submit: Transport["submit"]): InstanceType<SessionModule["GameSession"]> {
  const engine = engineFor("greenvale");
  const initial = engine.createGame({
    matchId: "local-online-test",
    seed: "online-test",
    rulesetVersion: RULESET_VERSION,
    ruleset: mvpRuleset(2),
    players: [
      { id: "P1", displayName: "Alice" },
      { id: "P2", displayName: "Bertram" },
    ],
  });
  return new GameSession({
    mapId: "greenvale",
    seats,
    initialState: initial,
    state: initial,
    transport: { kind: "online", submit },
    onlinePlayerId: "P1",
  });
}

describe("GameSession online submit feedback", () => {
  it("shows a server rejection with its code and does not retry it", async () => {
    let calls = 0;
    const session = onlineSession(async (_commands: GameCommand[], _rev: number) => {
      calls += 1;
      return { ok: false, code: "HTTP_403" };
    });
    const ok = await session.perform({ type: "end_turn" });
    expect(ok).toBe(false);
    expect(calls).toBe(1);
    expect(session.error).toBe(t("error.SERVER_REJECTED", { code: "HTTP_403" }));
    expect(session.error).toContain("HTTP_403");
    expect(session.error).not.toContain("error.HTTP_403");
  });

  it("retries only a real network failure, idempotently", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const session = onlineSession(async () => {
        calls += 1;
        return { ok: false, code: "NETWORK" };
      });
      const pending = session.perform({ type: "end_turn" });
      await vi.advanceTimersByTimeAsync(10_000);
      const ok = await pending;
      expect(ok).toBe(false);
      // One try plus three retries (§60 idempotency), then the network error.
      expect(calls).toBe(4);
      expect(session.error).toBe(t("error.NETWORK"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("really reloads the match state a COMMAND_ID_CONFLICT carries", async () => {
    const probe = onlineSession(async () => ({ ok: false, code: "NETWORK" }));
    const fresh = { ...probe.authoritative, revision: probe.authoritative.revision + 2 };
    let calls = 0;
    const session = onlineSession(async () => {
      calls += 1;
      return { ok: false, code: "COMMAND_ID_CONFLICT", state: fresh };
    });
    const ok = await session.perform({ type: "end_turn" });
    expect(ok).toBe(false);
    expect(calls).toBe(1); // a conflict is a verdict: not retried
    expect(session.authoritative.revision).toBe(fresh.revision);
    expect(session.error).toBe(t("error.COMMAND_ID_CONFLICT"));
  });

  it("retries RATE_LIMITED with a longer pause, then shows it", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const session = onlineSession(async () => {
        calls += 1;
        return { ok: false, code: "RATE_LIMITED" };
      });
      const pending = session.perform({ type: "end_turn" });
      // 3s + 6s + 9s of pauses between the four attempts.
      await vi.advanceTimersByTimeAsync(20_000);
      const ok = await pending;
      expect(ok).toBe(false);
      expect(calls).toBe(4);
      expect(session.error).toBe(t("error.RATE_LIMITED"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes down only the network message when the socket is back", async () => {
    const session = onlineSession(async () => ({ ok: false, code: "NETWORK" }));
    session.error = t("error.NETWORK");
    session.onSocketStatus(false);
    expect(session.reconnecting).toBe(true);
    expect(session.error).toBe(t("error.NETWORK")); // a real refusal is not clobbered
    session.onSocketStatus(true);
    expect(session.reconnecting).toBe(false);
    expect(session.error).toBeNull();

    session.error = t("error.SERVER_REJECTED", { code: "HTTP_403" });
    session.onSocketStatus(false);
    session.onSocketStatus(true);
    expect(session.error).toBe(t("error.SERVER_REJECTED", { code: "HTTP_403" })); // stays
  });

  it("shows the sending indicator while its own batch is in flight", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const session = onlineSession(async () => {
      await gate;
      return { ok: false, code: "HTTP_500" };
    });
    const pending = session.perform({ type: "end_turn" });
    expect(session.sending).toBe(true);
    expect(session.busy).toBe(true);
    release();
    await pending;
    expect(session.sending).toBe(false);
    expect(session.busy).toBe(false);
    expect(session.error).toBe(t("error.SERVER_REJECTED", { code: "HTTP_500" }));
  });
});
