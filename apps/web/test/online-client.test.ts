import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OnlineClient } from "../src/lib/online/client.js";

// A fake WebSocket the tests drive by hand: `openNow()` and `drop()` fire the
// handlers the client sets, so the reconnect logic runs without a network.
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0; // CONNECTING
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: string[] = [];
  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3; // CLOSED
    this.onclose?.();
  }
  openNow(): void {
    this.readyState = 1; // OPEN
    this.onopen?.();
  }
  drop(): void {
    this.readyState = 3; // CLOSED
    this.onclose?.();
  }
}

/** A minimal `document` that records its visibilitychange listeners. */
function stubDocument(visibilityState: string) {
  const listeners = new Map<string, Set<() => void>>();
  const doc = {
    visibilityState,
    addEventListener: (type: string, fn: () => void) => {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
    fire(type: string) {
      for (const fn of listeners.get(type) ?? []) fn();
    },
  };
  vi.stubGlobal("document", doc);
  return doc;
}

function client(): OnlineClient {
  const c = new OnlineClient();
  c.serverUrl = "http://server.test";
  c.token = "tok";
  c.userId = "u_1";
  return c;
}

describe("OnlineClient socket reconnect", () => {
  let win: EventTarget;
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    win = new EventTarget();
    vi.stubGlobal("window", win);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reconnects at once when the network comes back, instead of waiting out the backoff", () => {
    const statuses: boolean[] = [];
    const stop = client().subscribe("m_1", () => {}, (c) => statuses.push(c), () => 1);
    expect(FakeWebSocket.instances).toHaveLength(1);
    FakeWebSocket.instances[0]?.openNow();
    expect(statuses).toEqual([true]);
    FakeWebSocket.instances[0]?.drop();
    expect(statuses).toEqual([true, false]);
    vi.advanceTimersByTime(499); // the backoff timer (500 ms) has not fired
    expect(FakeWebSocket.instances).toHaveLength(1);
    win.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.instances).toHaveLength(2); // immediate reconnect
    FakeWebSocket.instances[1]?.openNow();
    expect(FakeWebSocket.instances[1]?.sent).toContain(JSON.stringify({ type: "subscribe", matchId: "m_1", since: 1 }));
    stop();
  });

  it("reconnects at once when a hidden page becomes visible again", () => {
    const doc = stubDocument("hidden");
    const stop = client().subscribe("m_1", () => {}, () => {});
    const first = FakeWebSocket.instances[0];
    first?.openNow();
    first?.drop();
    doc.visibilityState = "visible";
    doc.fire("visibilitychange");
    expect(FakeWebSocket.instances).toHaveLength(2);
    stop();
  });

  it("stays hidden-waiting while the page is still hidden", () => {
    const doc = stubDocument("hidden");
    const stop = client().subscribe("m_1", () => {}, () => {});
    const first = FakeWebSocket.instances[0];
    first?.drop();
    doc.fire("visibilitychange");
    expect(FakeWebSocket.instances).toHaveLength(1);
    stop();
  });

  it("does not open a second socket while one is connecting or open", () => {
    const stop = client().subscribe("m_1", () => {}, () => {});
    win.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.instances).toHaveLength(1); // still CONNECTING
    FakeWebSocket.instances[0]?.openNow();
    win.dispatchEvent(new Event("online"));
    expect(FakeWebSocket.instances).toHaveLength(1); // OPEN
    stop();
  });

  it("retries a failed handshake even if no close event follows the error", () => {
    const statuses: boolean[] = [];
    const stop = client().subscribe("m_1", () => {}, (c) => statuses.push(c), () => 14);
    const first = FakeWebSocket.instances[0]!;
    first.openNow();
    first.drop();
    vi.advanceTimersByTime(500);
    const retry = FakeWebSocket.instances[1]!;
    retry.close = () => {}; // No close event even if the client requests one.
    retry.onerror?.(); // A refused handshake can leave readyState at CONNECTING.
    vi.advanceTimersByTime(999);
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
    const restored = FakeWebSocket.instances[2]!;
    restored.openNow();
    expect(restored.sent).toEqual([JSON.stringify({ type: "subscribe", matchId: "m_1", since: 14 })]);
    retry.onclose?.();
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(statuses).toEqual([true, false, false, true]);
    stop();
  });

  it("keeps the doubling backoff when nothing wakes it, capped at 10 s", () => {
    const stop = client().subscribe("m_1", () => {}, () => {});
    FakeWebSocket.instances[0]?.drop();
    vi.advanceTimersByTime(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    FakeWebSocket.instances[1]?.drop();
    vi.advanceTimersByTime(999);
    expect(FakeWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(FakeWebSocket.instances).toHaveLength(3);
    FakeWebSocket.instances[2]?.drop();
    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(4);
    stop();
  });

  it("a CLOSING socket replaced by wake() neither reports offline nor spawns a third socket", () => {
    const statuses: boolean[] = [];
    const updates: string[] = [];
    const stop = client().subscribe("m_1", (m) => updates.push(m.matchId), (c) => statuses.push(c));
    const a = FakeWebSocket.instances[0] as FakeWebSocket;
    a.openNow();
    expect(statuses).toEqual([true]);
    a.readyState = 2; // CLOSING: the server's close frame is in flight
    win.dispatchEvent(new Event("online")); // wake() replaces it at once
    expect(FakeWebSocket.instances).toHaveLength(2);
    const b = FakeWebSocket.instances[1] as FakeWebSocket;
    b.openNow();
    expect(statuses).toEqual([true, true]);
    // A's late close event and a late message from it are not ours any more.
    a.onclose?.();
    a.onmessage?.({ data: JSON.stringify({ type: "match_update", match: { matchId: "m_1" }, events: [] }) });
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2); // no third socket from the backoff timer
    expect(statuses).toEqual([true, true]); // still connected
    expect(updates).toEqual([]); // the stale socket's message was ignored
    stop();
  });

  it("stops reconnecting and removes its listeners after close", () => {
    const doc = stubDocument("visible");
    const stop = client().subscribe("m_1", () => {}, () => {});
    const first = FakeWebSocket.instances[0];
    first?.openNow();
    first?.drop();
    stop();
    win.dispatchEvent(new Event("online"));
    doc.fire("visibilitychange");
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
