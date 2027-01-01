// Online client (spec §58–60): HTTP for commands, WebSocket for pushes, with
// automatic reconnect. The server URL is configurable so the Tauri app and a
// statically hosted web build can talk to any server.

import type {
  ApiErrorBody,
  ApiErrorCode,
  ClientMessage,
  CreateMatchRequest,
  CreateMatchResponse,
  EmailSettings,
  GuestSessionResponse,
  InviteAcceptResponse,
  InviteSettings,
  JoinMatchResponse,
  MatchHistoryResponse,
  MatchNotice,
  MatchView,
  PushSubscriptionRequest,
  ServerMessage,
  SubmitCommandsResponse,
} from "@manors-menaces/protocol";
import type { GameCommand, GameEvent, GameState } from "@manors-menaces/rules";
import type { Transport } from "../game/session.svelte.js";

const KEY = "mm.online.v1";

// WebSocket readyState values, as named constants because tests stub the class.
const WS_CONNECTING = 0;
const WS_OPEN = 1;

interface Saved {
  serverUrl: string;
  token: string | null;
  userId: string | null;
  displayName: string;
}

function defaultServer(): string {
  const env = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (env) return env;
  if (typeof location !== "undefined" && location.protocol.startsWith("http") && location.port !== "5173") return location.origin;
  return "http://localhost:8787";
}

/** An HTTP error from the server, with its machine-readable code if it sent one. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: ApiErrorCode,
  ) {
    super(message);
  }

  /** The server rejected the session token; only a new guest session helps. */
  get sessionInvalid(): boolean {
    return this.status === 401;
  }

  /** The server is invite-only and this device has no (valid) invite: ask for its code. */
  get inviteRequired(): boolean {
    return this.code === "INVITE_REQUIRED";
  }
}

/** The code in a pasted invite link (`…/invite/<code>`), or the text itself if it is just the code. */
export function inviteCodeFrom(text: string): string {
  return /\/invite\/([A-Za-z0-9]+)/.exec(text)?.[1] ?? text.trim();
}

export class OnlineClient {
  serverUrl: string;
  token: string | null;
  userId: string | null;
  displayName: string;

  constructor() {
    let saved: Partial<Saved> = {};
    try {
      saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved>;
    } catch {
      // ignore
    }
    this.serverUrl = saved.serverUrl ?? defaultServer();
    this.token = saved.token ?? null;
    this.userId = saved.userId ?? null;
    this.displayName = saved.displayName ?? "";
  }

  persist(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ serverUrl: this.serverUrl, token: this.token, userId: this.userId, displayName: this.displayName } satisfies Saved));
    } catch {
      // ignore
    }
  }

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(this.serverUrl.replace(/\/$/, "") + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(this.token ? { authorization: `Bearer ${this.token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = (await res.json().catch(() => ({}))) as T & Partial<ApiErrorBody>;
    if (!res.ok) {
      // A rejected token never becomes valid again (the server lost its
      // database, or this is another server): forget it rather than
      // retrying it on every visit.
      if (res.status === 401) this.forgetSession();
      throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`, data.code);
    }
    return data;
  }

  private forgetSession(): void {
    this.token = null;
    this.userId = null;
    this.persist();
  }

  /** A guest session; `inviteCode` admits it to an invite-only server (the apps ask for it once). */
  async ensureGuest(displayName: string, inviteCode?: string): Promise<void> {
    this.displayName = displayName;
    if (this.token) {
      try {
        await this.call("/api/me");
        this.persist();
        return;
      } catch (e) {
        // A session from before the server became invite-only keeps its matches.
        if (e instanceof ApiError && e.inviteRequired && inviteCode) {
          // Accepting an invite names the player after it.
          this.displayName = (await this.call<InviteAcceptResponse>("/api/invites/accept", { code: inviteCode })).displayName;
          this.persist();
          return;
        }
        // Keep the session through network trouble; replace it only once
        // the server has rejected it.
        if (!(e instanceof ApiError && e.sessionInvalid)) throw e;
      }
    }
    const g = await this.call<GuestSessionResponse>("/api/guest", { displayName, ...(inviteCode ? { inviteCode } : {}) });
    this.token = g.token;
    this.userId = g.userId;
    this.displayName = g.displayName;
    this.persist();
  }

  listMatches(): Promise<MatchView[]> {
    return this.call("/api/matches");
  }
  createMatch(req: CreateMatchRequest): Promise<CreateMatchResponse> {
    return this.call("/api/matches", req);
  }
  joinMatch(inviteCode: string, displayName: string): Promise<JoinMatchResponse> {
    return this.call("/api/matches/join", { inviteCode, displayName });
  }
  /** Leaves a match: in the lobby frees the seat (the creator deletes it); during play the seat becomes a computer player. */
  leaveMatch(matchId: string): Promise<{ ok: true }> {
    return this.call(`/api/matches/${encodeURIComponent(matchId)}/leave`, {});
  }
  /** The creator fills a lobby's open seats with computer players, starting the match. */
  fillWithAi(matchId: string): Promise<MatchView> {
    return this.call(`/api/matches/${encodeURIComponent(matchId)}/fill-ai`, {});
  }
  getMatch(matchId: string): Promise<MatchView> {
    return this.call(`/api/matches/${encodeURIComponent(matchId)}`);
  }
  /** The match with every move's events, for its Chronicle. */
  async history(matchId: string): Promise<MatchHistoryResponse> {
    try {
      return await this.call(`/api/matches/${encodeURIComponent(matchId)}/history`);
    } catch (e) {
      // A server from before the history endpoint: open the match without its
      // Chronicle, which then says so. A missing match is still reported by getMatch.
      if (!(e instanceof ApiError && e.status === 404)) throw e;
      return { match: await this.getMatch(matchId), entries: [], complete: false };
    }
  }
  submit(matchId: string, expectedRevision: number, commands: GameCommand[]): Promise<SubmitCommandsResponse> {
    return this.call(`/api/matches/${encodeURIComponent(matchId)}/commands`, { matchId, expectedRevision, commands });
  }

  /**
   * Subscribe to a match; reconnects with backoff until `close()`. With
   * `since` (the revision on screen), each (re)connection's first update
   * carries the events missed meanwhile. `onGone` fires when the server
   * deletes the match (its lobby's creator left).
   */
  subscribe(
    matchId: string,
    onUpdate: (match: MatchView, events: GameEvent[]) => void,
    onStatus: (connected: boolean) => void,
    since?: () => number,
    onGone?: () => void,
  ): () => void {
    return this.socket(
      (ws) => ws.send(JSON.stringify({ type: "subscribe", matchId, ...(since ? { since: since() } : {}) } satisfies ClientMessage)),
      (msg) => {
        if (msg.type === "match_update" && msg.match.matchId === matchId) onUpdate(msg.match, msg.events);
        else if (msg.type === "match_deleted" && msg.matchId === matchId) onGone?.();
      },
      onStatus,
    );
  }

  /**
   * Listen for this guest's match notices (spec §85) while the app is open;
   * reconnects with backoff until `close()`. The server sends them to every
   * socket of the guest, so match sockets ignore them and only this one reads them.
   */
  watch(onNotice: (notice: MatchNotice) => void): () => void {
    return this.socket(
      () => {},
      (msg) => {
        if (msg.type === "notice") onNotice(msg.notice);
      },
      () => {},
    );
  }

  /**
   * A WebSocket that reconnects with backoff until the returned function is
   * called. The session token travels in the query string because browsers
   * cannot set WebSocket headers; deploy behind TLS and keep query strings out
   * of access logs.
   */
  private socket(onOpen: (ws: WebSocket) => void, onMessage: (msg: ServerMessage) => void, onStatus: (connected: boolean) => void): () => void {
    let ws: WebSocket | null = null;
    let closed = false;
    let delay = 500;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      if (closed || !this.token) return;
      // A socket that is still connecting or open already serves this
      // subscription; a CLOSING one does not (its close frame is in flight),
      // so it is replaced right away.
      if (ws && (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN)) return;
      const url = this.serverUrl.replace(/^http/, "ws").replace(/\/$/, "") + `/api/ws?token=${encodeURIComponent(this.token)}`;
      const socket = new WebSocket(url);
      ws = socket;
      socket.onopen = () => {
        // A newer socket has replaced this one: its events are not ours.
        if (ws !== socket) return;
        delay = 500;
        onStatus(true);
        onOpen(socket);
      };
      socket.onmessage = (e) => {
        if (ws !== socket) return;
        onMessage(JSON.parse(String(e.data)) as ServerMessage);
      };
      const disconnected = () => {
        // Retire the socket once, even when an error is followed by a close.
        if (ws !== socket) return;
        ws = null;
        onStatus(false);
        if (closed) return;
        timer = setTimeout(open, delay);
        delay = Math.min(delay * 2, 10_000);
      };
      socket.onclose = disconnected;
      socket.onerror = () => {
        // A refused handshake during a server restart can emit only an
        // error and stay CONNECTING indefinitely (including on Node 22.14).
        if (ws !== socket) return;
        disconnected();
        socket.close();
      };
    };
    const win = typeof window === "undefined" ? undefined : window;
    const doc = typeof document === "undefined" ? undefined : document;
    // Backoff alone can leave a phone waiting up to 10 s after its network
    // comes back, or a hidden tab after it is shown again: reconnect at once
    // then, unless a socket is already connecting or open.
    const wake = (): void => {
      if (closed) return;
      if (ws && (ws.readyState === WS_CONNECTING || ws.readyState === WS_OPEN)) return;
      if (timer) clearTimeout(timer);
      delay = 500;
      open();
    };
    const onVisible = (): void => {
      if (doc?.visibilityState === "visible") wake();
    };
    win?.addEventListener("online", wake);
    doc?.addEventListener("visibilitychange", onVisible);
    open();
    return () => {
      closed = true;
      win?.removeEventListener("online", wake);
      doc?.removeEventListener("visibilitychange", onVisible);
      if (timer) clearTimeout(timer);
      ws?.close();
    };
  }

  /** The server's VAPID key, for subscribing this browser to Web Push. */
  pushKey(): Promise<{ publicKey: string }> {
    return this.call("/api/push/key");
  }
  pushSubscribe(subscription: PushSubscriptionRequest): Promise<{ ok: true }> {
    return this.call("/api/push/subscribe", subscription);
  }
  pushUnsubscribe(endpoint: string): Promise<{ ok: true }> {
    return this.call("/api/push/unsubscribe", { endpoint });
  }
  emailSettings(): Promise<EmailSettings> {
    return this.call("/api/email");
  }
  /** Emails `address` a confirmation link; turn emails start once it is opened. */
  requestEmail(address: string): Promise<EmailSettings> {
    return this.call("/api/email", { address });
  }
  removeEmail(): Promise<EmailSettings> {
    return this.call("/api/email/remove", {});
  }
  /** The invites this player made, on an invite-only server. */
  inviteSettings(): Promise<InviteSettings> {
    return this.call("/api/invites");
  }
  inviteFriend(name: string): Promise<InviteSettings> {
    return this.call("/api/invites", { name });
  }
  withdrawInvite(id: string): Promise<InviteSettings> {
    return this.call("/api/invites/withdraw", { id });
  }
  /** The link that opens this server's game with an invite. */
  inviteLink(code: string): string {
    // An empty address means this site (call() fetches relative to it), but a link must say where.
    return `${this.serverUrl.trim().replace(/\/+$/, "") || location.origin}/invite/${code}`;
  }
}

/**
 * Statuses that mean "try again later", not a verdict: the request may have
 * been committed before the server died (500) or a proxy refused it (502-504).
 * Retrying the same command ids is safe — the server treats them
 * idempotently (§60).
 */
const RETRYABLE_STATUS = new Set([500, 502, 503, 504]);

/**
 * The session's transport for an online match. A definitive HTTP answer is
 * reported as itself (so the UI can say what happened and the session does not
 * retry it); only a lost connection or a retryable status becomes NETWORK,
 * which the session retries idempotently (§60). A 429 becomes RATE_LIMITED,
 * which the session retries with a longer pause.
 */
export function onlineTransport(client: OnlineClient, matchId: string, onClose: () => void): Transport {
  return {
    kind: "online",
    async submit(commands, expectedRevision) {
      try {
        const res = await client.submit(matchId, expectedRevision, commands);
        if (res.accepted && res.state) return { ok: true, state: res.state, events: res.events };
        return { ok: false, code: res.error?.code ?? "INVALID_COMMAND", ...(res.state ? { state: res.state as GameState } : {}) };
      } catch (e) {
        if (e instanceof ApiError) {
          // A second tab of a player who left gets 403: not a network problem.
          if (e.status === 403) return { ok: false, code: "NOT_A_MEMBER" };
          if (RETRYABLE_STATUS.has(e.status)) return { ok: false, code: "NETWORK" };
          if (e.status === 429) return { ok: false, code: "RATE_LIMITED" };
          if (e.code === "COMMAND_ID_CONFLICT") {
            // §60: a rejected batch reloads the authoritative state, but the
            // 409 carries none — fetch the match so the reload really happens.
            try {
              const m = await client.getMatch(matchId);
              if (m.state) return { ok: false, code: e.code, state: m.state };
            } catch {
              // Report the conflict without a state; the socket still delivers one.
            }
          }
          return { ok: false, code: e.code ?? (e.status === 401 ? "INVALID_SESSION" : `HTTP_${e.status}`) };
        }
        // fetch itself failed: no connection, DNS, CORS, aborted.
        return { ok: false, code: "NETWORK" };
      }
    },
    close: onClose,
  };
}
