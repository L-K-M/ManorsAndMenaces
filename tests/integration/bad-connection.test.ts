// Whole matches over a bad connection (review item 4): a real server on a
// temporary database, real OnlineClient + onlineTransport clients, and a
// seeded fault injector that loses requests, loses responses after the server
// has committed, sends requests twice, delays them, closes sockets, delays
// pushes, and restarts the server in the middle of a turn.
//
// After every commit each client's view is compared with the server's state
// redacted for that viewer; at the end every client must have converged, no
// command may be applied twice or lost, and no hidden information may reach the
// wrong client. A failure prints the seed and the faults that ran, so one run
// can be repeated with BAD_CONN_SEEDS=<seed>.
//
// The committed run is short: BAD_CONN_SEEDS defaults to "1-3". Longer runs go
// through the queue in parts, e.g. BAD_CONN_SEEDS=1000-1099.

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type {
  CreateMatchRequest,
  CreateMatchResponse,
  JoinMatchResponse,
  MatchView,
  SubmitCommandsResponse,
} from "@manors-menaces/protocol";
import { chooseAction } from "@manors-menaces/ai";
import { rulesContentFor } from "@manors-menaces/content";
import {
  createRng,
  createRulesEngine,
  getLegalActions,
  hashState,
  HIDDEN_CARD,
  redactState,
  seedRng,
  type CommandIntent,
  type GameCommand,
  type GameEvent,
  type GameRng,
  type GameState,
  type PlayerId,
  type RulesEngine,
} from "@manors-menaces/rules";
// The server and web client are loaded through computed specifiers on purpose:
// a static import would pull their sources into this program's typecheck under
// the wrong lib (the server needs undici's fetch, the web client needs
// vite/client), so only their runtime exports are used here, behind local types.
const webClientSpecifier = "../../apps/web/src/lib/online/client.js";
const serverAppSpecifier = "../../apps/server/src/app.js";
const serverNoticesSpecifier = "../../apps/server/src/notices.js";

interface MatchRowLike {
  id: string;
  status: string;
  map_id: string;
  revision: number;
  state: GameState | null;
  initial_state: GameState | null;
}
interface StoreLike {
  match(id: string): MatchRowLike | undefined;
  commandRows(id: string): { revision: number; command: GameCommand }[];
}
interface AppLike {
  server: Server;
  store: StoreLike;
  close(): Promise<void>;
}
type CreateApp = (opts: { dbPath: string; webDist: null; aiDelayMs: number; rateLimitPerSecond: number; heartbeatMs: number }) => AppLike;
type ActorOf = (state: GameState) => PlayerId | null;

interface OnlineClientLike {
  serverUrl: string;
  token: string | null;
  ensureGuest(displayName: string): Promise<void>;
  createMatch(req: CreateMatchRequest): Promise<CreateMatchResponse>;
  joinMatch(inviteCode: string, displayName: string): Promise<JoinMatchResponse>;
  getMatch(matchId: string): Promise<MatchView>;
  submit(matchId: string, expectedRevision: number, commands: GameCommand[]): Promise<SubmitCommandsResponse>;
  subscribe(matchId: string, onUpdate: (match: MatchView, events: GameEvent[]) => void, onStatus: (connected: boolean) => void, since?: () => number): () => void;
}
interface TransportLike {
  submit(commands: GameCommand[], expectedRevision: number): Promise<{ ok: true; state: GameState; events: GameEvent[] } | { ok: false; code: string; state?: GameState }>;
}

/** JSON with object keys sorted, so equal views compare equal whatever their key order. */
function canonicalJson(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonicalJson).join(",")}]`;
  if (x && typeof x === "object") {
    const entries = Object.entries(x as Record<string, unknown>).filter(([, v]) => v !== undefined);
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(x) ?? "null";
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

type Rng = GameRng;

/** One engine per map, like the server's service and the other tests. */
const engines = new Map<string, RulesEngine>();
function engineFor(mapId: string): RulesEngine {
  let engine = engines.get(mapId);
  if (!engine) {
    engine = createRulesEngine(rulesContentFor(mapId));
    engines.set(mapId, engine);
  }
  return engine;
}

// ------------------------------------------------------------------ fault injector

type FaultKind = "drop-request" | "drop-response-after-commit" | "duplicate-request" | "fetch-delay" | "ws-close" | "ws-drop" | "ws-delay" | "server-restart";

class FaultInjector {
  readonly log: string[] = [];
  readonly counts = new Map<FaultKind, number>();
  private seq = 0;

  constructor(readonly rng: Rng) {}

  roll(p: number): boolean {
    return this.rng.nextFloat() < p;
  }

  record(kind: FaultKind, detail: string): void {
    this.counts.set(kind, (this.counts.get(kind) ?? 0) + 1);
    this.log.push(`#${++this.seq} ${kind} ${detail}`);
    if (this.log.length > 400) this.log.splice(0, this.log.length - 400);
  }

  /** Wraps the global fetch; only command posts can commit, so only those get commit-affecting faults. */
  wrapFetch(realFetch: typeof fetch): typeof fetch {
    return (async (input: unknown, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      const isCommands = url.includes("/commands");
      if (this.roll(0.04)) {
        this.record("drop-request", url);
        throw new TypeError("fetch failed");
      }
      if (isCommands && this.roll(0.05)) {
        // The server commits, but the client never sees the response.
        await realFetch(input as Parameters<typeof fetch>[0], init);
        this.record("drop-response-after-commit", url);
        throw new TypeError("fetch failed");
      }
      if (isCommands && this.roll(0.06)) {
        // Sent twice, concurrently: the server must apply it once.
        const [a] = await Promise.all([
          realFetch(input as Parameters<typeof fetch>[0], init),
          realFetch(input as Parameters<typeof fetch>[0], init),
        ]);
        this.record("duplicate-request", url);
        return a;
      }
      if (this.roll(0.08)) {
        const ms = 10 + this.rng.nextInt(40);
        this.record("fetch-delay", `${url} ${ms}ms`);
        await sleep(ms);
      }
      return realFetch(input as Parameters<typeof fetch>[0], init);
    }) as typeof fetch;
  }

  /** A WebSocket wrapper the client's socket() can drive; faults fire after open. */
  wrapWebSocket(RealWebSocket: typeof WebSocket): typeof WebSocket {
    return makeFaultyWebSocket(this, RealWebSocket);
  }

  maybeSocketFault(ws: { faultClose(): void; faultDrop(): void }): void {
    const r = this.rng.nextFloat();
    if (r < 0.04) ws.faultClose();
    else if (r < 0.06) ws.faultDrop();
  }

  total(): number {
    let n = 0;
    for (const c of this.counts.values()) n += c;
    return n;
  }
}

/** The WebSocket wrapper; a factory so no method aliases `this`. */
function makeFaultyWebSocket(injector: FaultInjector, RealWebSocket: typeof WebSocket): typeof WebSocket {
  return class FaultyWebSocket {
      onopen: ((ev: Event) => void) | null = null;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      onclose: ((ev: CloseEvent) => void) | null = null;
      onerror: ((ev: Event) => void) | null = null;
      private inner: WebSocket;
      private closed = false;

      constructor(url: string | URL) {
        this.inner = new RealWebSocket(url);
        this.inner.onopen = (ev) => {
          injector.maybeSocketFault(this);
          this.onopen?.(ev);
        };
        this.inner.onmessage = (ev) => {
          if (injector.roll(0.1)) {
            const ms = 10 + injector.rng.nextInt(60);
            injector.record("ws-delay", `${ms}ms`);
            setTimeout(() => this.onmessage?.(ev), ms);
          } else {
            this.onmessage?.(ev);
          }
        };
        this.inner.onerror = (ev) => this.onerror?.(ev);
        this.inner.onclose = (ev) => {
          this.closed = true;
          this.onclose?.(ev);
        };
      }

      send(data: string): void {
        this.inner.send(data);
      }
      close(): void {
        this.closed = true;
        this.inner.close();
      }
      /** A clean close the server sees, after a random short delay. */
      faultClose(): void {
        if (this.closed) return;
        injector.record("ws-close", "");
        setTimeout(() => this.inner.close(), injector.rng.nextInt(200));
      }
      /** A half-open drop: the client sees a close now, the socket dies later. */
      faultDrop(): void {
        if (this.closed) return;
        injector.record("ws-drop", "");
        this.closed = true;
        this.onclose?.({} as CloseEvent);
        setTimeout(() => this.inner.close(), 1000 + injector.rng.nextInt(2000));
      }
    } as unknown as typeof WebSocket;
}

// ------------------------------------------------------------------ server on a temp database

interface AppHandle {
  app: AppLike;
}

async function reservePort(): Promise<number> {
  const srv = createServer();
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as AddressInfo).port;
  await new Promise<void>((r) => srv.close(() => r()));
  return port;
}

async function listenOn(app: AppLike, port: number): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      await new Promise<void>((resolve, reject) => {
        app.server.once("error", reject);
        app.server.listen(port, "127.0.0.1", () => {
          app.server.off("error", reject);
          resolve();
        });
      });
      return;
    } catch {
      await sleep(100);
    }
  }
  throw new Error(`could not listen on port ${port}`);
}

function startApp(createApp: CreateApp, dbPath: string): AppHandle {
  return { app: createApp({ dbPath, webDist: null, aiDelayMs: 25, rateLimitPerSecond: 100_000, heartbeatMs: 1_000 }) };
}

// ------------------------------------------------------------------ one seeded match

const MAX_COMMANDS = 160;

interface UpdateRecord {
  revision: number;
  state: unknown;
  checked: boolean;
}

async function playOneSeed(
  seed: number,
  Client: { OnlineClient: new () => OnlineClientLike; onlineTransport: (c: OnlineClientLike, m: string, onClose: () => void) => TransportLike },
  createApp: CreateApp,
  actorOf: ActorOf,
): Promise<{ commands: number; updates: number; faults: number }> {
  const rng = createRng(seedRng(`badconn-${seed}`));
  const injector = new FaultInjector(rng);
  const aiRng = createRng(seedRng(`badconn-ai-${seed}`));
  const dir = mkdtempSync(join(tmpdir(), "mm-badconn-"));
  const dbPath = join(dir, "test.db");
  const port = await reservePort();

  const realFetch = globalThis.fetch;
  const realWebSocket = globalThis.WebSocket;
  const realLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;
  globalThis.fetch = injector.wrapFetch(realFetch);
  globalThis.WebSocket = injector.wrapWebSocket(realWebSocket);
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

  let handle = startApp(createApp, dbPath);
  await listenOn(handle.app, port);
  const base = `http://127.0.0.1:${port}`;

  const fail = (msg: string): Error => {
    console.error(`BAD-CONNECTION FAILURE seed=${seed}: ${msg}\nfaults so far:\n${injector.log.join("\n")}`);
    return new Error(`seed=${seed}: ${msg}\nfaults:\n${injector.log.join("\n")}`);
  };

  try {
    // Three human clients over the real OnlineClient, plus one server-side AI seat.
    // Setup calls retry through the fault injector like the app's own retry loops.
    const callWithRetry = async <T>(fn: () => Promise<T>): Promise<T> => {
      for (let i = 0; i < 40; i++) {
        try {
          return await fn();
        } catch {
          await sleep(20 + rng.nextInt(60));
        }
      }
      throw fail("a setup call kept failing");
    };
    const names = ["Alice", "Bob", "Carol"];
    const clients: OnlineClientLike[] = [];
    for (const name of names) {
      const c = new Client.OnlineClient();
      c.serverUrl = base;
      await callWithRetry(() => c.ensureGuest(name));
      clients.push(c);
    }
    const created = await callWithRetry(() =>
      clients[0]!.createMatch({ displayName: "Alice", seatCount: 4, rulesetName: "standard", aiSeats: [{ displayName: "Robo", level: "easy" }] }),
    );
    const matchId = created.matchId;
    for (let i = 1; i < clients.length; i++) await callWithRetry(() => clients[i]!.joinMatch(created.inviteCode, names[i] as string));

    // Subscribe every client; remember each update for the per-commit comparison.
    const updates: UpdateRecord[][] = clients.map(() => []);
    const lastRevision: number[] = clients.map(() => 0);
    const unsubs = clients.map((c, i) =>
      c.subscribe(
        matchId,
        (match) => {
          updates[i]!.push({ revision: match.revision, state: match.state, checked: false });
          lastRevision[i] = Math.max(lastRevision[i]!, match.revision);
        },
        () => {},
        () => lastRevision[i] ?? 0,
      ),
    );
    const transports = clients.map((c) => Client.onlineTransport(c, matchId, () => {}));

    // Local replay of everything the server committed, so any revision's
    // state can be compared exactly.
    const firstRow = handle.app.store.match(matchId);
    if (!firstRow?.initial_state) throw fail("match did not start");
    const engine = engineFor(firstRow.map_id);
    const snapshots = new Map<number, GameState>();
    let local = firstRow.initial_state;
    const initialRevision = local.revision;
    snapshots.set(local.revision, local);
    let applied = 0;

    const serverRow = () => handle.app.store.match(matchId);
    const syncLocal = (): void => {
      const rows = handle.app.store.commandRows(matchId);
      while (applied < rows.length) {
        const r = engine.applyCommand(local, rows[applied]!.command);
        if (!r.accepted || !r.newState) throw fail(`committed command ${rows[applied]!.command.commandId} does not replay: ${JSON.stringify(r.error)}`);
        local = r.newState;
        snapshots.set(local.revision, local);
        applied++;
      }
      const row = serverRow();
      if (row && local.revision !== row.revision) throw fail(`local replay at ${local.revision} but server at ${row.revision}`);
    };

    const expectRedacted = (received: unknown, revision: number, viewer: string, what: string): void => {
      const snap = snapshots.get(revision);
      if (!snap) throw fail(`${what}: no local snapshot for revision ${revision}`);
      const expected = redactState(snap, viewer as PlayerId);
      if (canonicalJson(received) !== canonicalJson(expected)) throw fail(`${what}: client view at revision ${revision} differs from the server's redacted state`);
      const s = received as GameState;
      if (s.seed !== "hidden") throw fail(`${what}: seed leaked`);
      if (s.cardDeck.some((c) => c !== HIDDEN_CARD)) throw fail(`${what}: hidden deck cards leaked`);
    };

    const drainUpdates = (): number => {
      let checked = 0;
      for (let i = 0; i < clients.length; i++) {
        const viewer = clientsViewer[i]!;
        for (const u of updates[i]!) {
          if (u.checked || u.revision > local.revision) continue;
          expectRedacted(u.state, u.revision, viewer, `ws update from ${names[i]}`);
          u.checked = true;
          checked++;
        }
      }
      return checked;
    };

    const getWithRetry = async (client: OnlineClientLike): Promise<MatchView> => {
      for (let i = 0; i < 40; i++) {
        try {
          return await client.getMatch(matchId);
        } catch {
          await sleep(20 + rng.nextInt(60));
        }
      }
      throw fail("getMatch kept failing");
    };

    const submitWithRetry = async (ti: number, expectedRevision: number, cmd: GameCommand): Promise<{ ok: boolean; code?: string; state?: GameState; revision?: number }> => {
      for (let i = 0; i < 40; i++) {
        const res = await transports[ti]!.submit([cmd], expectedRevision);
        if (res.ok) return { ok: true, state: res.state, revision: (res.state as GameState).revision };
        if (res.code === "NETWORK") {
          await sleep(20 + rng.nextInt(60));
          continue; // the batch may have committed: same command id again
        }
        if (res.code === "REVISION_MISMATCH") {
          const fresh = await getWithRetry(clients[ti]!);
          return submitWithRetry(ti, fresh.revision, cmd);
        }
        return { ok: false, code: res.code };
      }
      throw fail("submit kept failing with NETWORK");
    };

    // playerId -> client index
    const clientsViewer: string[] = [];
    const clientOfPlayer = new Map<string, number>();
    for (let i = 0; i < clients.length; i++) {
      const v = await getWithRetry(clients[i]!);
      clientsViewer[i] = v.youAre as string;
      clientOfPlayer.set(v.youAre as string, i);
    }

    const fallbackFor = (legal: ReturnType<typeof getLegalActions>): CommandIntent =>
      legal.mode === "main"
        ? { type: "end_main_phase" }
        : legal.mode === "banner_assignment"
          ? { type: "assign_banners", assignments: {} }
          : legal.mode === "setup_manor"
            ? { type: "place_initial_manor", siteId: legal.initialManorSites[0] as string }
            : legal.mode === "setup_route"
              ? { type: "place_initial_route", routeId: legal.initialRoutes[0] as string }
              : { type: "end_turn" };

    // Restart the server once, in the middle of the match.
    const restartAt = 8 + rng.nextInt(12);
    let restarted = false;
    let cmdSeq = 0;
    let steps = 0;

    for (; steps < MAX_COMMANDS; steps++) {
      syncLocal();
      drainUpdates();
      const row = serverRow();
      if (!row?.state) throw fail("match lost its state");
      if (local.status === "finished") break;
      const actor = actorOf(local);
      if (!actor) throw fail("no actor in a playing match");
      const ti = clientOfPlayer.get(actor);
      if (ti === undefined) {
        // The AI seat: wait for the server to commit its move.
        const before = applied;
        for (let i = 0; i < 400 && applied === before; i++) {
          await sleep(15);
          syncLocal();
        }
        if (applied === before) throw fail(`AI seat ${actor} never moved`);
        continue;
      }
      const view = await getWithRetry(clients[ti]!);
      const mine = view.state as GameState;
      const legal = getLegalActions(engine.ctx, mine, actor);
      const intent = chooseAction(engine, mine, actor, { level: "easy", rng: aiRng }) ?? fallbackFor(legal);
      const cmd = { ...intent, commandId: `s${seed}-${cmdSeq++}`, matchId, playerId: actor } as GameCommand;
      let res = await submitWithRetry(ti, view.revision, cmd);
      if (!res.ok) {
        const fb = fallbackFor(legal);
        const cmd2 = { ...fb, commandId: `s${seed}-${cmdSeq++}`, matchId, playerId: actor } as GameCommand;
        res = await submitWithRetry(ti, (await getWithRetry(clients[ti]!)).revision, cmd2);
        if (!res.ok) throw fail(`command rejected: ${res.code} (${cmd.type})`);
      }
      syncLocal();
      if (res.revision !== undefined && res.state) expectRedacted(res.state, res.revision, clientsViewer[ti]!, `submit response from ${names[ti]}`);
      drainUpdates();

      if (!restarted && cmdSeq >= restartAt) {
        restarted = true;
        injector.log.push(`#restart server-restart at command ${cmdSeq}`);
        injector.counts.set("server-restart", 1);
        await handle.app.close();
        handle = startApp(createApp, dbPath);
        await listenOn(handle.app, port);
        syncLocal();
      }
    }

    // Quiescence: with the driver stopped, only an AI seat can still commit; wait
    // until a human is due, then the server will not move on its own.
    for (let i = 0; i < 400; i++) {
      syncLocal();
      const actor = actorOf(local);
      if (actor && !clientOfPlayer.has(actor)) {
        await sleep(30);
        continue;
      }
      break;
    }
    syncLocal();

    // Convergence: every client must have received the final revision over its socket.
    const finalRow = serverRow()!;
    const deadline = Date.now() + 30_000;
    for (;;) {
      syncLocal();
      drainUpdates();
      if (clients.every((_, i) => lastRevision[i]! >= finalRow.revision)) break;
      if (Date.now() > deadline) throw fail(`clients did not converge (revisions ${lastRevision.join(",")} vs ${finalRow.revision})`);
      await sleep(100);
    }

    // Every recorded update matches the server's redacted state for that viewer.
    let updateCount = 0;
    for (let i = 0; i < clients.length; i++) {
      for (const u of updates[i]!) {
        if (u.revision > local.revision) throw fail(`client ${names[i]} saw revision ${u.revision} beyond the server's ${local.revision}`);
        expectRedacted(u.state, u.revision, clientsViewer[i]!, `ws update from ${names[i]}`);
        updateCount++;
      }
    }
    // A fresh HTTP read per client matches too.
    for (let i = 0; i < clients.length; i++) {
      const v = await getWithRetry(clients[i]!);
      expectRedacted(v.state, v.revision, clientsViewer[i]!, `final getMatch from ${names[i]}`);
    }

    // No command applied twice, none lost: unique ids, contiguous revisions,
    // one row per commit, and the local replay hashes the same as the server's snapshot.
    const rows = handle.app.store.commandRows(matchId);
    const ids = rows.map((r) => r.command.commandId);
    if (new Set(ids).size !== ids.length) throw fail("a command id appears twice in the history");
    for (let i = 0; i < rows.length; i++) if (rows[i]!.revision !== rows[0]!.revision + i) throw fail(`history revisions not contiguous at ${i}`);
    if (rows.length !== finalRow.revision - initialRevision) throw fail(`history has ${rows.length} commands but revision moved ${initialRevision} -> ${finalRow.revision}`);
    if (hashState(local) !== hashState(finalRow.state as GameState)) throw fail("local replay does not hash to the server's final state");

    for (const u of unsubs) u();
    const stats = { commands: rows.length, updates: updateCount, faults: injector.total() };
    console.log(`badconn seed=${seed} commands=${rows.length} updates=${updateCount} faults=${injector.total()} revision=${finalRow.revision} finished=${local.status === "finished"} steps=${steps}`);
    return stats;
  } finally {
    globalThis.fetch = realFetch;
    globalThis.WebSocket = realWebSocket;
    if (realLocalStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
    else (globalThis as { localStorage?: unknown }).localStorage = realLocalStorage;
    try {
      await handle.app.close();
    } catch {
      // already closed by the restart fault
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------ run

const seedsEnv = process.env.BAD_CONN_SEEDS ?? "1-3";
const seeds: number[] = seedsEnv.includes("-")
  ? Array.from({ length: Number(seedsEnv.split("-")[1]) - Number(seedsEnv.split("-")[0]) + 1 }, (_, i) => Number(seedsEnv.split("-")[0]) + i)
  : seedsEnv.split(",").map((s) => Number(s.trim()));

describe("whole matches over a bad connection", () => {
  const totals = { matches: 0, commands: 0, updates: 0, faults: 0 };
  it(
    `plays ${seeds.length} seeded match(es) through lossy fetch/WebSocket and a mid-match restart`,
    async () => {
      const clientModule = (await import(webClientSpecifier)) as unknown as {
        OnlineClient: new () => OnlineClientLike;
        onlineTransport: (c: OnlineClientLike, m: string, onClose: () => void) => TransportLike;
      };
      const { createApp } = (await import(serverAppSpecifier)) as unknown as { createApp: CreateApp };
      const { actorOf } = (await import(serverNoticesSpecifier)) as unknown as { actorOf: ActorOf };
      for (const seed of seeds) {
        const stats = await playOneSeed(seed, clientModule, createApp, actorOf);
        totals.matches++;
        totals.commands += stats.commands;
        totals.updates += stats.updates;
        totals.faults += stats.faults;
      }
      console.log(`badconn TOTAL matches=${totals.matches} commands=${totals.commands} updates=${totals.updates} faults=${totals.faults} (seeds ${seedsEnv})`);
      expect(totals.matches).toBe(seeds.length);
    },
    600_000,
  );
});
