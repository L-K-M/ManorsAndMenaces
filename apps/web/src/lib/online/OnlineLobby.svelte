<script lang="ts">
  import { t } from "../i18n.js";
  import { RIVALS, rivalById } from "@manors-menaces/content";
  import { BALANCE, crownLevyRules } from "@manors-menaces/rules";
  import { assignRivals, rivalName } from "../game/rivals.js";
  // Online lobby (spec §86): guest session, private invite links first,
  // your asynchronous matches, and joining by code.
  import type { AiLevel, MatchHistoryResponse, MatchView, SeatConfig } from "@manors-menaces/protocol";
  import { mapFor } from "../game/engine.js";
  import { historyLog } from "../game/log.js";
  import { missedPlays } from "../game/plays.js";
  import { rememberName, rememberedName } from "../game/playerName.js";
  import { rememberRenownGoal, rememberedRenownGoal, renownGoal, renownGoalHint } from "../game/renownGoal.js";
  import { ui } from "../stores/ui.svelte.js";
  import { GameSession } from "../game/session.svelte.js";
  import { ApiError, OnlineClient, inviteCodeFrom, onlineTransport } from "./client.js";
  import { clearMatchRoute, matchRoute, setMatchRoute } from "./route.js";
  import { lastSeenRevision, watchSeen } from "./seen.js";
  import { onNotice, watchNotices } from "./notices.svelte.js";
  import { allowInBackground, disableTurnNotices, enableTurnNotices, followSession, turnNoticeSetting, type TurnNoticeSetting } from "./turnNotices.js";
  import TurnEmails from "./TurnEmails.svelte";
  import FriendInvites from "./FriendInvites.svelte";
  import ToolIcon from "../components/ToolIcon.svelte";

  let { onopen, onback }: { onopen: (s: GameSession) => void; onback: () => void } = $props();

  const client = new OnlineClient();
  // The name last played under wins over the one this device last signed in
  // with: it may come from an invite just accepted (playerName.ts).
  let name = $state(rememberedName() || client.displayName);
  let serverUrl = $state(client.serverUrl);
  let signedIn = $state(!!client.token);
  /** The server is invite-only and wants this device's invite (the apps ask once; a browser on the server's own site has it). */
  let inviteNeeded = $state(false);
  let siteInvite = $state("");
  let error: string | null = $state(null);
  let notice: string | null = $state(null);
  let busy = $state(false);
  let matches: MatchView[] = $state([]);
  let seatCount = $state(2);
  let rules: "standard" | "mvp" | "async" = $state("standard");
  // The Renown to win (§7), as on New Game: the default until you pick one.
  let pickedGoal: number | null = $state(rememberedRenownGoal());
  const goal = $derived(renownGoal(rules, seatCount, pickedGoal));
  /** Standard and async matches have the Crown's Levy (§27.3); the server builds it the same way. */
  const levy = $derived.by(() => (rules === "mvp" ? undefined : crownLevyRules(goal.value)));
  // Sealed Charges (§27A), as on New Game: off unless chosen.
  let sealedCharges = $state(false);
  let aiCount = $state(0);
  let aiLevel: AiLevel = $state("normal");
  let joinCode = $state(new URLSearchParams(location.hash.replace(/^#\/?join\/?/, "code=")).get("code") ?? "");
  let lobbyMatch: MatchView | null = $state(null);
  /** The HTTP status of the last failed request, if the server answered. */
  let errorStatus: number | null = null;

  async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
    busy = true;
    error = null;
    errorStatus = null;
    try {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof ApiError && e.sessionInvalid)) throw e;
        // The server no longer knows the saved session: start a new guest
        // session and try once more instead of stranding the lobby.
        await renewSession();
        return await fn();
      }
    } catch (e) {
      if (e instanceof ApiError && e.inviteRequired) {
        // Back to the form, which now asks for the invite.
        inviteNeeded = true;
        signedIn = false;
        return undefined;
      }
      error = e instanceof ApiError && e.code === "INVITE_INVALID" ? t("ui.site_invite_invalid") : e instanceof Error ? e.message : String(e);
      errorStatus = e instanceof ApiError ? e.status : null;
      return undefined;
    } finally {
      busy = false;
    }
  }

  async function renewSession() {
    try {
      await client.ensureGuest(name.trim() || "Guest");
    } catch (e) {
      signedIn = false; // back to the form, where the server address can be changed
      notice = null; // an earlier renewal's "signed in as a new guest" is no longer true
      throw e;
    }
    notice = t("ui.session_renewed");
    await sessionChanged();
  }

  /** Remounts the turn email setting, which belongs to the guest. */
  let guestKey = $state(0);
  /** A new guest session: hear its notices, and point this device's turn notices at it. */
  async function sessionChanged() {
    watchNotices();
    guestKey++;
    const next = await followSession(client).catch(() => null);
    if (next) setNoticeSetting(next);
  }

  async function signIn() {
    client.serverUrl = serverUrl.trim();
    rememberName(name);
    await guard(async () => {
      await client.ensureGuest(name.trim() || "Guest", inviteNeeded ? inviteCodeFrom(siteInvite) : undefined);
      // An invite accepted here names the player after it.
      if (inviteNeeded && client.displayName) {
        name = client.displayName;
        rememberName(name);
      }
      inviteNeeded = false;
      signedIn = true;
      await sessionChanged();
      await refresh();
    });
  }
  async function refresh() {
    const list = await guard(() => client.listMatches());
    if (list) matches = list;
  }
  $effect(() => {
    if (signedIn) void refresh();
  });
  // "Your turn" in the list follows the notices.
  $effect(() => onNotice(() => void refresh()));

  // Turn notices for when the app is closed (spec §85): Web Push, or in the
  // Android app its native watcher (turnNotices.ts).
  let noticeSetting: TurnNoticeSetting = $state({ channel: "push", state: "unsupported", batteryRestricted: false });
  /** Bumped by every change, so an answer that was already on its way cannot undo it. */
  let noticeGeneration = 0;
  async function loadNoticeSetting() {
    const asked = ++noticeGeneration;
    const next = await turnNoticeSetting().catch(() => null);
    if (next && asked === noticeGeneration) noticeSetting = next;
  }
  function setNoticeSetting(next: TurnNoticeSetting) {
    noticeGeneration++;
    noticeSetting = next;
  }
  void loadNoticeSetting();
  $effect(() => {
    // Android answers the notification and battery prompts on its own screens.
    const onVisible = () => {
      if (!document.hidden) void loadNoticeSetting();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  });
  async function toggleNotices(input: HTMLInputElement) {
    const next = await guard(() => (input.checked ? enableTurnNotices(client) : disableTurnNotices(client)));
    if (next) setNoticeSetting(next);
    else await loadNoticeSetting();
    // The click already flipped the box; show what actually happened.
    input.checked = noticeSetting.state === "on";
  }
  async function allowBackground() {
    const next = await guard(() => allowInBackground());
    if (next) setNoticeSetting(next);
  }
  function noticeHint(setting: TurnNoticeSetting): string {
    if (setting.channel === "android") return setting.state === "denied" ? t("ui.turn_notifications_android_denied") : t("ui.turn_notifications_android_hint");
    return setting.state === "denied" ? t("ui.turn_notifications_denied") : t("ui.turn_notifications_hint");
  }

  // A reload (or a link) with #/match/ID reopens that match straight away.
  const resumeId = matchRoute();
  if (resumeId && client.token) void resume(resumeId);
  async function resume(matchId: string) {
    await openMatch(matchId);
    // Not this guest's match (or gone): drop the link so the next reload opens
    // the lobby instead of failing again. After a network error, keep it.
    if (errorStatus === 403 || errorStatus === 404) clearMatchRoute();
  }

  async function create() {
    // A random offset varies the line-up between matches, as in New Game.
    const rivalIds = assignRivals(
      Array.from({ length: Math.min(aiCount, seatCount - 1) }, () => "ai" as const),
      Math.floor(Math.random() * RIVALS.length),
    );
    const targetRenown = goal.value;
    const res = await guard(() =>
      client.createMatch({
        displayName: name.trim() || "Guest",
        seatCount,
        rulesetName: rules,
        targetRenown,
        ...(sealedCharges ? { sealedCharges: true } : {}),
        aiSeats: rivalIds.map((id) => {
          const rival = rivalById(id);
          return { displayName: rival ? rivalName(rival) : "Robot", level: aiLevel };
        }),
      }),
    );
    if (!res) return;
    if (targetRenown === pickedGoal) rememberRenownGoal(targetRenown);
    await openMatch(res.matchId);
  }
  async function join() {
    const res = await guard(() => client.joinMatch(joinCode.trim(), name.trim() || "Guest"));
    if (res) await openMatch(res.matchId);
  }

  let unsubscribeLobby: (() => void) | null = null;
  async function openMatch(matchId: string) {
    const opened = await guard(() => client.history(matchId));
    if (!opened) return;
    if (!opened.match.state) {
      // Still in the lobby: wait for players, then open.
      lobbyMatch = opened.match;
      unsubscribeLobby?.();
      unsubscribeLobby = client.subscribe(
        matchId,
        (m) => {
          lobbyMatch = m;
          if (m.state) {
            unsubscribeLobby?.();
            unsubscribeLobby = null;
            // Fetch the history too: an AI seat may already have moved.
            void openMatch(matchId);
          }
        },
        () => {},
      );
      return;
    }
    launch(opened);
  }

  function launch({ match: view, entries, complete }: MatchHistoryResponse) {
    if (!view.state) return;
    const seats: SeatConfig[] = view.seats.map((s) => ({
      playerId: s.playerId,
      displayName: s.displayName,
      kind: s.kind === "ai" ? "ai" : "human",
      color: s.seat,
    }));
    let session: GameSession | null = null;
    const revision = () => session?.authoritative.revision ?? view.revision;
    // Read before this visit marks anything seen: the moves after it are new.
    const lastSeen = lastSeenRevision(view.matchId);
    const seen = watchSeen(view.matchId, revision);
    let stopEvents = () => {};
    const unsubscribe = client.subscribe(
      view.matchId,
      (m, events) => {
        if (!session) return;
        session.presence = Object.fromEntries(m.seats.map((s) => [s.playerId, s.connected]));
        if (m.state) session.receiveRemote(m.state, events);
      },
      // A lost socket is a status of its own, not an error: it must not
      // overwrite (or be cleared with) a real rejection shown meanwhile. Only
      // the "check your connection" message comes down when the socket is back.
      (connected) => {
        if (session) session.onSocketStatus(connected);
      },
      // Each (re)connection asks for the moves made since what is on screen.
      revision,
    );
    const log = historyLog(entries, complete, lastSeen, view.state, mapFor(view.mapId));
    // Moves were made while this player was away: open the Chronicle at them.
    if (log.some((e) => e.kind === "divider")) ui.panel = "log";
    session = new GameSession({
      mapId: view.mapId,
      seats,
      initialState: view.state,
      state: view.state,
      log,
      transport: onlineTransport(client, view.matchId, () => {
        unsubscribe();
        stopEvents();
        seen.stop();
        clearMatchRoute(view.matchId);
      }),
      onlinePlayerId: view.youAre,
      // The cards played meanwhile show one by one before play goes on.
      ...(view.youAre ? { missedPlays: missedPlays(entries, lastSeen, view.state, view.youAre) } : {}),
    });
    stopEvents = session.events.on(() => seen.update());
    seen.update();
    // Keep the match in the address so a reload comes back to it.
    setMatchRoute(view.matchId);
    onopen(session);
  }

  const inviteLinkFor = (m: MatchView | null): string => (m ? `${location.origin}${location.pathname}#/join/${m.inviteCode}` : "");
  const inviteLink = $derived(inviteLinkFor(lobbyMatch));
  $effect(() => () => unsubscribeLobby?.());
</script>

<section class="panel">
  <h2>{t("ui.play_online")}</h2>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if !signedIn}
    <form class="wh-controls" onsubmit={(e) => (e.preventDefault(), signIn())}>
      <label>{t("ui.your_name")} <input bind:value={name} maxlength="24" required /></label>
      {#if inviteNeeded}
        <label>{t("ui.site_invite")} <input bind:value={siteInvite} required autocomplete="off" /></label>
        <small class="muted">{t("ui.site_invite_hint")}</small>
      {/if}
      <details>
        <summary>{t("ui.server")}</summary>
        <!-- The invite field is for the server that asked; another may not want one. -->
        <label>{t("ui.server_address")} <input bind:value={serverUrl} oninput={() => (inviteNeeded = false)} /></label>
      </details>
      <div class="row">
        <button type="button" onclick={onback}>{t("ui.back")}</button>
        <button class="primary" disabled={busy}>{t("ui.continue_as_guest")}</button>
      </div>
    </form>
  {:else if lobbyMatch}
    <p>{t("ui.waiting_for_players_share_this")}</p>
    <p class="code">{lobbyMatch.inviteCode}</p>
    <input class="link" readonly value={inviteLink} onfocus={(e) => (e.target as HTMLInputElement).select()} aria-label={t("ui.invite_link")} />
    <ul>
      {#each lobbyMatch.seats as s}<li>{s.displayName} — {s.kind === "open" ? t("ui.seat_waiting") : s.kind}</li>{/each}
    </ul>
    <button onclick={() => ((lobbyMatch = null), unsubscribeLobby?.())}>{t("ui.back_to_lobby")}</button>
  {:else}
    <div class="cols">
      <form class="wh-controls" onsubmit={(e) => (e.preventDefault(), create())}>
        <h3>{t("ui.new_match")}</h3>
        <label>{t("ui.seats")} <select bind:value={seatCount}><option value={2}>2</option><option value={3}>3</option><option value={4}>4</option></select></label>
        <label>{t("ui.computer_players")} <input type="number" min="0" max={seatCount - 1} bind:value={aiCount} /></label>
        {#if aiCount > 0}
          <label>{t("ui.difficulty")} <select bind:value={aiLevel}><option value="easy">{t("ui.easy")}</option><option value="normal">{t("ui.normal")}</option><option value="hard">{t("ui.hard")}</option></select></label>
        {/if}
        <label>{t("ui.rules")}
          <select bind:value={rules}>
            <option value="standard">{t("ui.standard_live")}</option>
            <option value="async">{t("ui.asynchronous_no_reactions")}</option>
            <option value="mvp">{t("ui.core")}</option>
          </select>
        </label>
        <label>{t("ui.renown_to_win")}
          <select bind:value={() => goal.value, (target) => (pickedGoal = target)} aria-describedby="lobby-goal-hint">
            {#each goal.choices as n (n)}<option value={n}>{n === goal.usual ? t("ui.renown_goal_usual", { target: n }) : n}</option>{/each}
          </select>
        </label>
        <p class="hint" id="lobby-goal-hint">{renownGoalHint(rules, seatCount, goal.value)}</p>
        {#if levy}<p class="hint">{t("ui.levy_hint", { round: levy.proclaimByRound + 1, renown: levy.renown, price: levy.price })}</p>{/if}
        <label class="option">
          <input type="checkbox" bind:checked={sealedCharges} />
          {t("ui.sealed_charges_option")}
          <small class="muted">{t("ui.sealed_charges_hint", { renown: BALANCE.sealedCharges.renown })}</small>
        </label>
        <button class="primary" disabled={busy}>{t("ui.create_get_invite_link")}</button>
      </form>
      <form class="wh-controls" onsubmit={(e) => (e.preventDefault(), join())}>
        <h3>{t("ui.join_with_a_code")}</h3>
        <label>{t("ui.invite_code")} <input bind:value={joinCode} maxlength="12" required /></label>
        <button class="primary" disabled={busy}>{t("ui.join")}</button>
      </form>
    </div>
    {#if noticeSetting.state !== "unsupported"}
      <label class="push">
        <!-- A browser that blocked the site never asks again; Android can be changed in its settings and retried. -->
        <input
          type="checkbox"
          checked={noticeSetting.state === "on"}
          disabled={busy || (noticeSetting.state === "denied" && noticeSetting.channel === "push")}
          onchange={(e) => toggleNotices(e.target as HTMLInputElement)}
        />
        {t("ui.turn_notifications")}
        <small class="muted">{noticeHint(noticeSetting)}</small>
      </label>
      {#if noticeSetting.batteryRestricted}
        <p class="battery">
          {t("ui.turn_notifications_battery")}
          <button type="button" disabled={busy} onclick={allowBackground}>{t("ui.turn_notifications_allow_background")}</button>
        </p>
      {/if}
    {/if}
    {#key guestKey}<TurnEmails {client} {guard} {busy} />{/key}
    <h3>{t("ui.your_matches")} <button class="ghost" onclick={refresh} aria-label={t("ui.refresh")}><ToolIcon name="refresh" size={20} /></button></h3>
    {#if matches.length === 0}<p class="muted">{t("ui.no_matches_yet")}</p>{/if}
    <ul class="matches">
      {#each matches as m (m.matchId)}
        {@const yourTurn = m.state && m.state.status === "playing" && m.state.activePlayerId === m.youAre}
        <li>
          <button onclick={() => openMatch(m.matchId)}>
            {m.seats.map((s) => s.displayName).join(" · ")}
            <small>{m.status}{yourTurn ? t("ui.your_turn_suffix") : ""} · {t("ui.match_code", { code: m.inviteCode })}</small>
          </button>
        </li>
      {/each}
    </ul>
    {#key guestKey}<FriendInvites {client} {guard} {busy} />{/key}
    <button onclick={onback}>{t("ui.back")}</button>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .panel {
    background: var(--paper);
    border: 3px solid #8a7650;
    border-radius: 16px;
    padding: 1.2rem 1.4rem;
    width: min(44rem, 100%);
  }
  h2 {
    margin-top: 0;
    font: 700 1.6rem/1 var(--font-display);
  }
  form {
    display: grid;
    gap: 0.5rem;
    align-content: start;
  }
  label {
    display: grid;
    gap: 0.2rem;
  }
  .cols {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
    gap: 1rem;
  }
  .row {
    display: flex;
    justify-content: space-between;
  }
  .code {
    font: 700 2rem/1 ui-monospace, monospace;
    letter-spacing: 0.2em;
  }
  .link {
    width: 100%;
  }
  .matches {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 0.3rem;
  }
  .matches button {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
  }
  .error {
    color: #a3190c;
  }
  .notice {
    margin: 0 0 0.8rem;
    padding: 0.5rem 0.8rem;
    border-left: 4px solid #8a7650;
    border-radius: 6px;
    background: rgba(138, 118, 80, 0.14);
  }
  .muted {
    opacity: 0.7;
  }
  .hint {
    margin: 0;
    font-size: 0.85rem;
  }
  .push {
    display: grid;
    grid-template-columns: auto 1fr;
    align-items: center;
    column-gap: 0.4rem;
    margin-top: 1rem;
  }
  .push small {
    grid-column: 2;
  }
  .option {
    grid-template-columns: auto 1fr;
    align-items: center;
    column-gap: 0.4rem;
  }
  .option small {
    grid-column: 2;
  }
  .battery {
    margin: 0.4rem 0 0;
    font-size: 0.9rem;
  }
</style>
