<script lang="ts">
  import { RESOURCE_TYPES, getPlayerBanners, type ActionAvailability, type LegalActionSummary, type PlayerAction } from "@manors-menaces/rules";
  import { tick, type Snippet } from "svelte";
  import { t } from "../i18n.js";
  import {
    ACTION_LABEL,
    availabilityFor,
    bannerWarningFor,
    confirmBanners,
    confirmBannersAndEndTurn,
    costText,
    showBlocked,
    startAction,
    tradeToAfford,
    undoBlockedNotice,
    unavailableToolNotice,
    whyUnavailable,
    type Highlights,
  } from "../game/interaction.js";
  import { currentActor, type GameSession } from "../game/session.svelte.js";
  import { animationScale, settings } from "../stores/settings.svelte.js";
  import { resetTool, ui } from "../stores/ui.svelte.js";
  import { PLAYER_THEMES, emblemPath } from "../theme.js";
  import ResourceIcon from "./ResourceIcon.svelte";
  import ToolIcon from "./ToolIcon.svelte";

  let { session, legal, hints, resources }: {
    session: GameSession;
    legal: LegalActionSummary | null;
    hints: Highlights;
    resources?: Snippet | undefined;
  } = $props();

  const gs = $derived(session.draft);
  const actor = $derived(currentActor(gs));
  const avail = $derived(availabilityFor(session, legal));
  const me = $derived(legal ? gs.players[legal.playerId] : undefined);

  // ------------------------------------------------------------ safe clicks
  // A phase change swaps the buttons under the pointer, so the follow-up
  // clicks of a double or triple click would land on the next phase's button
  // (and could end the turn). Phase buttons stay inert for a moment after
  // every change and ignore the 2nd+ click of a multi-click.
  const ARM_MS = 350;
  const phaseKey = $derived(`${legal?.mode ?? "none"}:${legal?.playerId ?? ""}`);
  let arming = $state(true);
  let bar: HTMLDivElement | undefined = $state();
  // Keyboard activation removes the focused button with the phase, dropping
  // focus to <body>, where a repeated Enter would reach the End Turn shortcut.
  // Focus lands on the button that takes the old one's place instead.
  let refocus = false;
  $effect(() => {
    void phaseKey;
    arming = true;
    const timer = setTimeout(async () => {
      arming = false;
      if (!refocus) return;
      await tick();
      const lost = !document.activeElement || document.activeElement === document.body;
      // Only consume the flag when it is actually used. A timer that fires
      // while the focused button is still on screen (focus not lost) must
      // leave refocus set for the phase change that does remove the button.
      if (lost) {
        refocus = false;
        // Prefer the phase's designated refocus target; fall back to the
        // first enabled button in the bar, then to any focusable control on
        // the page (setup phases highlight board picks, not bar buttons).
        const target =
          bar?.querySelector<HTMLElement>("[data-refocus]:not(:disabled)") ??
          bar?.querySelector<HTMLElement>("button:not(:disabled)") ??
          document.querySelector<HTMLElement>('button:not(:disabled), [role="button"][tabindex="0"]');
        target?.focus();
      }
    }, ARM_MS);
    return () => clearTimeout(timer);
  });
  const once = (fn: () => unknown) => (e: MouseEvent) => {
    if (e.detail > 1 || arming) return;
    // detail 0: activated by Enter or Space rather than a pointer.
    refocus = e.detail === 0;
    void fn();
  };

  // ------------------------------------------------------------ turn status
  const PHASES = ["harvest", "main", "banner_assignment", "end"] as const;
  const activeTheme = $derived(PLAYER_THEMES[session.seat(gs.activePlayerId)?.color ?? 0] ?? PLAYER_THEMES[0]!);
  const isMyTurn = $derived(gs.activePlayerId === (session.localActor ?? session.viewerId) && !session.curtainFor);
  const phaseIndex = $derived(PHASES.indexOf(gs.phase));

  // ------------------------------------------------------------ fast-forward
  // "Skip to my turn" fast-forwards the computers' pacing beats. With one
  // human seat the label names that player's turn; with several people at
  // one device "my turn" would be somebody else's, so it names the computer
  // turns instead. All-computer games keep the button out: there is no human
  // turn to skip to, and the flag would never clear on its own.
  const humanSeats = $derived(session.seats.filter((s) => s.kind === "human").length);
  const skipVisible = $derived(
    session.transport.kind === "local" && gs.status !== "finished" && humanSeats > 0 && !!actor && !session.isHuman(actor),
  );
  const skipLabel = $derived(humanSeats === 1 ? t("status.skip_to_my_turn") : t("status.skip_computer_turns"));
  let skipBtn: HTMLButtonElement | undefined = $state();

  // ------------------------------------------------------------ main phase tools
  // `short` names the compact label the dock shows on narrow bars (the full
  // label stays the accessible name).
  const TOOLS: {
    action: PlayerAction;
    icon: "route" | "manor" | "stronghold" | "market" | "writ" | "warden" | "card";
    help: string;
    short: string;
  }[] = [
    { action: "route", icon: "route", help: "help.route", short: "action.short.route" },
    { action: "manor", icon: "manor", help: "help.manor", short: "action.short.manor" },
    { action: "upgrade", icon: "stronghold", help: "help.stronghold", short: "action.short.upgrade" },
    { action: "market", icon: "market", help: "help.market", short: "action.short.trade" },
    { action: "writ", icon: "writ", help: "help.writ", short: "action.short.writ" },
    { action: "warden", icon: "warden", help: "help.warden", short: "action.short.warden" },
    { action: "card", icon: "card", help: "help.card", short: "action.short.card" },
  ];
  const shownTools = $derived(TOOLS.filter((x) => avail?.[x.action].reason !== "FEATURE_DISABLED"));
  const market = $derived(gs.ruleset.market);
  const helpText = (key: string): string => t(key, { give: market.give, receive: market.receive, limit: market.maxTradesPerTurn });

  const costList = costText;
  const why = (action: PlayerAction, a: ActionAvailability): string => whyUnavailable(action, a, market.give);
  const toolDetail = (action: PlayerAction, a: ActionAvailability): string =>
    a.ok ? (action === "market" ? t("status.market_trades_left", { count: a.tradesLeft ?? 0 }) : costList(a.cost, a.extraAny)) : why(action, a);

  // An unavailable tool stays aria-disabled and performs nothing; a tap or
  // Enter opens the blocked dialog with the reason (and the way there when a
  // trade would afford it), so touch and narrow screens are not left guessing.
  function toolClick(action: PlayerAction, a: ActionAvailability) {
    if (a.ok) void startAction(session, action);
    else showBlocked(unavailableToolNotice(session, action, a));
  }
  function undoOrExplain() {
    if (session.canUndo) session.undo();
    else {
      const reason = session.undoBlockedReason;
      if (reason) showBlocked(undoBlockedNotice(reason));
    }
  }
  function endTurnOrExplain() {
    if (legal?.mustDiscard) {
      showBlocked({ title: t("blocked.title.end_turn"), text: t("error.HAND_OVER_LIMIT", { limit: gs.ruleset.handLimit }) });
      return;
    }
    void endTurn();
  }

  // ------------------------------------------------------------ quests
  const claimable = $derived(legal?.mode === "main" ? legal.claimableQuests : []);
  /** Quests that were claimable when the player left Main (non-blocking reminder). */
  let questReminder: string[] = $state([]);
  $effect(() => {
    if (legal?.mode !== "banner_assignment") questReminder = [];
  });
  async function claim(questId: string) {
    await session.perform({ type: "claim_quest", questId });
  }
  async function backAndClaim(questId: string) {
    questReminder = [];
    session.undo();
    await claim(questId);
  }

  // ------------------------------------------------------------ phase actions
  function sendHome() {
    if (!ui.selectedBannerId) return;
    ui.bannerDraft = { ...ui.bannerDraft, [ui.selectedBannerId]: null };
    ui.selectedBannerId = null;
  }
  function resetBanners() {
    ui.bannerDraft = {};
    ui.selectedBannerId = null;
  }
  async function endMain() {
    const reminder = [...claimable];
    resetTool();
    if (await session.perform({ type: "end_main_phase" })) questReminder = reminder;
  }
  async function endTurn() {
    await session.perform({ type: "end_turn" });
  }
  function finishBanners() {
    if (legal?.mode !== "banner_assignment") return;
    // Nothing is sent before the player has seen the warning (§16.3).
    if (settings.bannerWarning && bannerWarningFor(session, legal)) {
      ui.dialog = "banner_warning";
      return;
    }
    return confirmBannersAndEndTurn(session, legal);
  }
  const draftChanges = $derived(
    Object.entries(ui.bannerDraft).filter(([b, r]) => gs.banners[b]?.regionId !== r).length,
  );
  const waitingName = $derived(actor ? (gs.players[actor]?.displayName ?? "") : "");

  // Enter runs the button marked ⏎ (Banner Assignment and End phase only, so
  // it can never skip the Main phase), unless focus is on another control or
  // a board entity, which handle Enter themselves.
  function keydown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.repeat || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (arming || session.busy || ui.dialog || ui.showDebug || document.querySelector("[role=dialog]")) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest?.("button, a, input, select, textarea, [role=button], [role=tab], [contenteditable]")) return;
    if (legal?.mode === "banner_assignment") {
      e.preventDefault();
      void finishBanners();
    } else if (legal?.mode === "end" && legal.mustDiscard === 0) {
      e.preventDefault();
      void endTurn();
    }
  }
</script>

<svelte:window onkeydown={keydown} />

<!-- Two fixed rows: the turn status, then the phase's controls on one row
     that never wraps on laptops and tablets (GameScreen budgets --bar-h for
     both), so the board keeps its size in every phase. -->
<div class="actions" role="toolbar" aria-label={t("ui.actions")} id="actions" bind:this={bar} style="--arm-ms: {ARM_MS}ms" tabindex="-1">
  {#if gs.status !== "finished"}
    <div class={["turnline", { "with-resources": !!resources }]} data-testid="turn-status" style="--pc: {activeTheme.color}; --pd: {activeTheme.dark}; --pl: {activeTheme.light}">
      <span class={["who", { mine: isMyTurn }]}>
        <svg width="16" height="16" viewBox="-9 -9 18 18" aria-hidden="true"><path d={emblemPath(activeTheme.shape, 7)} fill={activeTheme.color} stroke={activeTheme.dark} stroke-width="1.5" /></svg>
        <span>{isMyTurn ? t("status.your_turn") : t("status.turn_of", { name: gs.players[gs.activePlayerId]?.displayName ?? "" })}</span>
      </span>
      {#if gs.status === "setup"}
        <span class="setup-tag">{t("status.setup")}</span>
      {:else}
        <ol class="stepper" aria-label={t("status.turn_phases")}>
          {#each PHASES as p, i}
            <li class={{ done: i < phaseIndex, now: i === phaseIndex }} aria-current={i === phaseIndex ? "step" : undefined} title={t(`phase.${p}`)}>
              {#if i < phaseIndex}<span class="tick"><ToolIcon name="check" size={11} /></span>{/if}{t(`phase_short.${p}`)}
            </li>
          {/each}
        </ol>
      {/if}
      {#if skipVisible}
        <button
          class={["ghost skip-ai", { on: session.fastForwardAi }]}
          bind:this={skipBtn}
          aria-pressed={session.fastForwardAi}
          onclick={(e) => {
            // Keyboard activation (detail 0) sets refocus so the phase-change
            // mechanism moves focus to the new phase's first action when this
            // button disappears on the human turn, instead of dropping it to
            // <body>. A pointer activation leaves focus where the pointer is.
            if (e.detail === 0) refocus = true;
            session.setFastForwardAi(!session.fastForwardAi);
          }}
        >
          <ToolIcon name="fast-forward" size={14} /> {skipLabel}
        </button>
      {/if}
      {@render resources?.()}
    </div>
  {:else}
    {@render resources?.()}
  {/if}

  <div class="row">
    {#if !legal || legal.mode === "none"}
      <p class="status">
        {#if gs.status === "finished"}
          {t("status.game_over")}
        {:else if session.curtainFor}
          {t("status.waiting_device", { name: gs.players[session.curtainFor]?.displayName ?? "" })}
        {:else if session.isHuman(actor)}
          <span class="spinner" aria-hidden="true"></span> {t("status.waiting_remote", { name: waitingName })}
        {:else}
          <span class="spinner" aria-hidden="true"></span> {t("status.thinking", { name: waitingName })}
        {/if}
      </p>
    {:else if legal.mode === "setup_manor" || legal.mode === "setup_route"}
      <p class="status">{t(legal.mode === "setup_manor" ? "setup.place_manor" : "setup.place_route", { name: gs.players[legal.playerId]?.displayName ?? "" })}</p>
      <div class="end">
        <button class={["ghost", { unavailable: !session.canUndo }]} aria-disabled={!session.canUndo} onclick={undoOrExplain}><ToolIcon name="undo" size={18} /> {t("action.undo")}</button>
      </div>
    {:else if legal.mode === "setup_banners"}
      <p class="status">
        {t("setup.assign_banners", { name: gs.players[legal.playerId]?.displayName ?? "" })}
        — {hints.hint ? t(hints.hint) : ""}
      </p>
      <div class="end">
        <button class="ghost" disabled={!ui.selectedBannerId} onclick={sendHome}><ToolIcon name="home" size={18} /> {t("action.send_home")}</button>
        <button class="ghost" disabled={draftChanges === 0} onclick={resetBanners}>{t("action.reset")}</button>
        <button class={["primary", { arming }]} disabled={arming} onclick={once(() => legal && confirmBanners(session, legal))}>
          <ToolIcon name="check" size={18} /> {t("action.confirm_banners")}{draftChanges ? ` (${draftChanges})` : ""}
        </button>
      </div>
    {:else if legal.mode === "banner_assignment"}
      <p class="status">
        {t("phase.banner_assignment")} — {hints.hint ? t(hints.hint) : ""}
        <small class="sub">{draftChanges ? t(draftChanges === 1 ? "status.banners_changed.one" : "status.banners_changed", { count: draftChanges }) : t("status.banners_unchanged")}</small>
      </p>
      <!-- "Back to actions" takes the spot of "Assign Banners →" and End Turn
           sits apart from it, so re-clicking that spot can never end the turn. -->
      <div class="end">
        <button class="ghost" disabled={!ui.selectedBannerId} onclick={sendHome}><ToolIcon name="home" size={18} /> {t("action.send_home")}</button>
        <button class="ghost" disabled={draftChanges === 0} onclick={resetBanners}>{t("action.reset")}</button>
        <button class={["primary", { arming }]} disabled={arming} onclick={once(finishBanners)}>
          {#if draftChanges}<ToolIcon name="check" size={18} /> {t("action.confirm_end_turn")}{:else}{t("action.end_turn_keep")}{/if}<kbd aria-hidden="true">⏎</kbd>
        </button>
        <button class={["ghost", { arming, unavailable: !session.canUndo }]} disabled={arming} aria-disabled={!session.canUndo} onclick={once(undoOrExplain)} data-refocus>← {t("action.back_to_main")}</button>
      </div>
    {:else if legal.mode === "main" && avail}
      <div class="tools">
        {#each shownTools as tool (tool.action)}
          {const a = $derived(avail[tool.action])}
          {const detail = $derived(toolDetail(tool.action, a))}
          {const description = $derived(tool.action !== "market" && !a.ok ? `${costList(a.cost, a.extraAny)}; ${detail}` : detail)}
          <div class={["tool", { fixable: !!a.fixByTrade }]}>
            <button
              class={{ on: ui.tool === tool.action, unavailable: !a.ok }}
              aria-disabled={!a.ok}
              onclick={() => toolClick(tool.action, a)}
              title={`${description} — ${helpText(tool.help)}`}
            >
              <span class="i"><ToolIcon name={tool.icon} /></span>
              <span class="label">{t(ACTION_LABEL[tool.action])}</span>
              <span class="short" aria-hidden="true">{t(tool.short)}</span>
              {#if tool.action !== "market"}
                <span class="chips" aria-hidden="true">
                  {#each RESOURCE_TYPES.filter((r) => (a.cost[r] ?? 0) > 0) as r}
                    {const have = $derived(me?.resources[r] ?? 0)}
                    {const need = $derived(a.cost[r] ?? 0)}
                    <span class={["chip", { lack: have < need }]}><ResourceIcon resource={r} size={16} label={false} />{need}</span>
                  {/each}
                  {#if a.extraAny}<span class={["chip any", { lack: (a.missingAny ?? 0) > 0 }]}>+{a.extraAny} {t("ui.any_resource")}</span>{/if}
                </span>
                <span class="sr">{description}</span>
              {:else}
                <small class="why">{detail}</small>
              {/if}
            </button>
            {#if a.fixByTrade}
              <button class="fix" onclick={() => tradeToAfford(tool.action)} title={t("action.trade_to_afford_help", { action: t(ACTION_LABEL[tool.action]) })} aria-label={t("action.trade_to_afford_help", { action: t(ACTION_LABEL[tool.action]) })}>
                <span aria-hidden="true">⇄</span><small aria-hidden="true">{t("action.trade_short")}</small>
              </button>
            {/if}
          </div>
        {/each}
      </div>
      <div class="end">
        {#each claimable as q (q)}
          <button class={["claim", { glow: animationScale() > 0 }]} onclick={() => claim(q)}>
            <span aria-hidden="true">★</span>
            <span class="label">{t("action.claim_quest", { quest: t(`quest.${q}.name`) })}</span><span class="short" aria-hidden="true">{t("action.claim")}</span>
            <small>+{session.ctx.quest(q).renown} <ToolIcon name="crown" size={14} /></small>
          </button>
        {/each}
        <button class={["ghost", { unavailable: !session.canUndo }]} aria-disabled={!session.canUndo} onclick={undoOrExplain} aria-label={t("action.undo")}><ToolIcon name="undo" size={18} /> {t("action.undo")}</button>
        <button class={["primary", { arming }]} disabled={arming} onclick={once(endMain)} data-refocus>{t("action.end_main")} →</button>
      </div>
    {:else if legal.mode === "end"}
      <p class="status">
        {#if legal.mustDiscard > 0}{t("error.HAND_OVER_LIMIT", { limit: gs.ruleset.handLimit })}{:else}{t("phase.end")}{/if}
      </p>
      <div class="end">
        <button class={["ghost", { arming, unavailable: !session.canUndo }]} disabled={arming} aria-disabled={!session.canUndo} onclick={once(undoOrExplain)}><ToolIcon name="undo" size={18} /> {t("action.undo")}</button>
        <button class={["primary", { arming }]} disabled={arming} aria-disabled={legal.mustDiscard > 0 || undefined} onclick={once(endTurnOrExplain)}>{t("action.end_turn")}<kbd aria-hidden="true">⏎</kbd></button>
      </div>
    {:else if legal.mode === "reaction" || legal.mode === "prophecy" || legal.mode === "charge"}
      <p class="status">{t("status.decision")}</p>
    {/if}
  </div>

  <!-- Instructions, reminders and errors float above the bar so they never
       change its height (and with it the size of the board). Only their
       buttons take clicks, so a toast never blocks a board target under it. -->
  <div class="toasts">
    {#if legal?.mode === "main" && hints.hint && ui.tool !== "none"}
      <p class="hint">{t(hints.hint)} <button class="ghost cancel" onclick={resetTool}><ToolIcon name="close" size={16} /> {t("action.cancel")}</button></p>
    {/if}
    {#if legal?.mode === "banner_assignment" && questReminder.length}
      <p class="notice" role="status">
        <span aria-hidden="true">★</span>
        {t("status.quest_still_claimable", { quest: questReminder.map((q) => t(`quest.${q}.name`)).join(", ") })}
        {#if session.canUndo}<button class="link" onclick={() => backAndClaim(questReminder[0] as string)}>{t("status.back_and_claim")}</button>{/if}
        <button class="link dismiss" aria-label={t("status.dismiss")} onclick={() => (questReminder = [])}><ToolIcon name="close" size={18} /></button>
      </p>
    {/if}
    {#if legal?.mode === "banner_assignment" && getPlayerBanners(gs, legal.playerId).length === 0}
      <p class="hint">{t("status.no_banners")}</p>
    {/if}
    {#if session.reconnecting}<p class="notice" role="status">{t("ui.reconnecting")}</p>{/if}
    {#if session.sending}<p class="notice" role="status"><span class="spinner" aria-hidden="true"></span> {t("status.sending")}</p>{/if}
    {#if session.error}<p class="error" role="alert">{session.error}</p>{/if}
  </div>
</div>

<style>
  /* GameScreen names the surrounding box `actionbar`; the container queries
     below shorten the tools to fit it and, on phones, give them a row of
     their own. */
  .actions {
    /* A grid item of that box: never wider than it, whatever the content. */
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.3rem;
  }
  /* On laptops and tablets one row that never wraps, so the bar keeps its
     height in every phase. */
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }

  /* ---------------------------------------------------------- turn status */
  .turnline {
    display: flex;
    align-items: center;
    gap: 0.3rem 0.6rem;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    font-size: 0.78rem;
    line-height: 1.2;
  }
  .who {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.12rem 0.55rem 0.12rem 0.3rem;
    border-radius: 999px;
    border: 1.5px solid var(--pc);
    background: #fffdf6;
    font-weight: 700;
    color: var(--pd);
  }
  .with-resources .who {
    flex-shrink: 1;
    min-width: 0;
  }
  .with-resources .who span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .who.mine {
    background: var(--pl);
  }
  .setup-tag {
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    opacity: 0.75;
  }
  .skip-ai {
    flex: none;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 44px;
    padding: 0.2rem 0.6rem;
    font-size: 0.75rem;
    font-weight: 600;
  }
  .skip-ai.on {
    background: var(--accent);
    border-color: var(--accent-dark);
    color: #fff;
  }
  .stepper {
    display: flex;
    align-items: center;
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .stepper li {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.15rem;
    padding: 0.1rem 0.4rem;
    border-radius: 999px;
    color: #6b5a3e;
  }
  .stepper li + li {
    margin-left: 0.8rem;
  }
  .stepper li + li::before {
    content: "›" / "";
    position: absolute;
    left: -0.6rem;
    width: 0.4rem;
    text-align: center;
    color: #a8987a;
    font-weight: 400;
  }
  .stepper li.done {
    color: #5c7a52;
  }
  .stepper li.now {
    /* The dark shade keeps white text readable for every player colour. */
    background: var(--pd);
    color: #fff;
    font-weight: 700;
  }
  .tick {
    font-size: 0.7rem;
  }

  /* ---------------------------------------------------------- tools */
  .tools {
    display: flex;
    gap: 0.4rem;
    min-width: 0;
    overflow-x: auto;
    scrollbar-width: thin;
  }
  .tool {
    flex: none;
    display: flex;
    align-items: stretch;
  }
  .tools button:not(.fix) {
    position: relative;
    display: grid;
    grid-template-columns: auto 1fr;
    grid-template-rows: auto auto;
    column-gap: 0.35rem;
    row-gap: 0.1rem;
    align-items: center;
    text-align: left;
    white-space: nowrap;
    min-height: 44px;
    padding: 0.3rem 0.6rem;
  }
  .tool.fixable button:not(.fix) {
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }
  .tools .i {
    grid-row: 1;
    display: grid;
    align-self: center;
  }
  .tools .short {
    display: none;
  }
  .tools button:disabled,
  .tools button.unavailable {
    opacity: 1;
    background: #f6eedb;
    border-color: #c9b995;
    color: #8a7a5c;
  }
  .tools button:disabled .i,
  .tools button.unavailable .i {
    opacity: 0.5;
  }
  .tools button.on {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent-dark);
  }
  /* An armed tool that became unaffordable (its last Route built) must not
     keep looking selectable. */
  .tools button.on:disabled,
  .tools button.on.unavailable {
    background: #f6eedb;
    border-color: #c9b995;
    color: #8a7a5c;
  }
  .why {
    font-size: 0.7rem;
    font-style: italic;
    color: #7a5a2e;
  }
  .chips {
    grid-column: 1 / -1;
    display: flex;
    gap: 0.2rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.15rem;
    padding: 0.05rem 0.25rem 0.05rem 0.1rem;
    border-radius: 999px;
    font-size: 0.7rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    background: #e3f0dc;
    color: #1f5a2a;
  }
  .chip.any {
    padding-left: 0.3rem;
    font-weight: 600;
  }
  .chip.lack {
    background: #fbe0dc;
    color: #a3190c;
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 2px;
  }
  .tools button.on .chip {
    background: #ffffff2e;
    color: #fff;
  }
  .fix {
    display: grid;
    place-content: center;
    justify-items: center;
    line-height: 1;
    min-height: 44px;
    min-width: 44px;
    padding: 0 0.4rem;
    margin-left: -2px;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
    border-color: var(--accent);
    background: #eaf3e6;
    color: var(--accent-dark);
    font-size: 1.1rem;
    font-weight: 700;
  }
  .fix small {
    margin-top: 0.15rem;
    font-size: 0.6rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .fix:hover {
    background: #d6ead0 !important;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* ---------------------------------------------------------- phase controls */
  .end {
    margin-left: auto;
    display: flex;
    gap: 0.4rem;
    align-items: center;
    flex: none;
  }
  .status {
    margin: 0;
    font-weight: 600;
    flex: 1 1 14rem;
    min-width: 0;
  }
  .sub {
    display: block;
    font-weight: 400;
    font-size: 0.8rem;
    opacity: 0.8;
  }
  .claim {
    border-color: #b8860b;
    background: linear-gradient(#fff6d8, #f7e3a2);
    color: #5a4200;
    font-weight: 700;
    white-space: nowrap;
  }
  .claim .short {
    display: none;
  }
  /* Off with reduced motion or animations disabled (see animationScale). */
  .claim.glow {
    animation: glow 1.8s ease-in-out infinite;
  }
  .claim:hover:not(:disabled) {
    background: #ffeeb8;
  }
  .claim small {
    color: #8a6400;
  }
  @keyframes glow {
    50% {
      box-shadow: 0 0 0 4px #f2c94c66;
    }
  }
  button.arming {
    animation: arm var(--arm-ms) ease-out;
  }
  button.arming:disabled {
    cursor: default;
  }
  button.primary.arming:disabled {
    opacity: 1;
  }
  @keyframes arm {
    from {
      opacity: 0.35;
    }
    to {
      opacity: 1;
    }
  }
  kbd {
    margin-left: 0.45rem;
    padding: 0 0.3rem;
    border: 1px solid #ffffff80;
    border-radius: 4px;
    font: inherit;
    font-size: 0.8em;
    opacity: 0.85;
  }
  @media (hover: none) {
    kbd {
      display: none;
    }
  }

  /* ---------------------------------------------------------- toasts */
  .toasts {
    position: absolute;
    inset: var(--toast-inset, auto auto calc(100% + 0.6rem) 50%);
    translate: var(--toast-shift, -50% 0);
    z-index: 15;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.4rem;
    width: max-content;
    max-width: var(--toast-max, min(36rem, calc(100vw - 1.5rem)));
    pointer-events: none;
  }
  .toasts > p {
    margin: 0;
    padding: 0.4rem 0.9rem;
    background: var(--paper);
    border: 2px solid #8a7650;
    border-radius: 12px;
    box-shadow: 0 6px 18px #0003;
  }
  .toasts button {
    pointer-events: auto;
  }
  .hint {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 0.9rem;
    font-style: italic;
  }
  .toasts > .hint:has(.cancel) {
    padding-block: 0.2rem;
    padding-right: 0.25rem;
  }
  .cancel {
    flex: none;
    font-style: normal;
  }
  .toasts > .notice {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.5rem;
    padding: 0.3rem 0.4rem 0.3rem 0.6rem;
    background: #fff3c4;
    border-color: #d19a12;
    font-size: 0.85rem;
    font-weight: 600;
    color: #5a4200;
  }
  .notice .dismiss {
    margin-left: auto;
    text-decoration: none;
    min-width: 32px;
    min-height: 32px;
  }
  .error {
    color: #a3190c;
    font-weight: 600;
  }
  .link {
    background: none;
    border: none;
    text-decoration: underline;
    padding: 0;
    min-height: 0;
    color: inherit;
  }

  /* Laptop widths: reasons move to the tooltip, and stay in the DOM
     (visually hidden) as part of the accessible name. */
  @container actionbar (max-width: 105rem) {
    .tools .why {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  /* Tablets and small laptops: short tool and claim labels. The full label
     stays in the DOM (visually hidden) as the accessible name. */
  @container actionbar (max-width: 90rem) {
    .tools .label,
    .claim .label {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
    .tools .short,
    .claim .short {
      display: inline;
    }
  }
  /* Compact tools retain their price row. The strip scrolls when necessary
     instead of hiding costs or shrinking the board to fit more rows. */
  @container actionbar (max-width: 68rem) {
    .tools {
      gap: 0.25rem;
    }
    .tools button:not(.fix) {
      column-gap: 0.2rem;
      padding: 0.3rem 0.35rem;
    }
    .tools .short {
      font-size: 0.78rem;
      line-height: 1.1;
    }
  }
  /* With large type, keep the current phase, Skip and all five counts
     visible before spending space on the other phases. */
  @container actionbar (max-width: 48rem) {
    .with-resources .stepper li:not(.now),
    .with-resources .stepper li::before {
      display: none;
    }
    .with-resources .stepper li {
      margin-left: 0;
    }
  }
  /* Phones and the side rail: the tiles get a row of their own, above the
     status line and the turn buttons. The scoreboard already marks whose
     turn it is, so the turn line keeps just the phases. */
  @container actionbar (max-width: 34rem) {
    .who {
      display: none;
    }
    .turnline {
      flex-wrap: wrap;
      white-space: normal;
    }
    .row {
      flex-wrap: wrap;
      gap: 0.4rem;
    }
    .end {
      flex: 1 1 auto;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .status {
      flex-basis: 100%;
      font-size: 0.95rem;
    }
    .tools {
      flex: 1 1 100%;
      padding-bottom: 0.15rem;
    }
    .tool > button:first-child {
      flex: 1;
      min-width: 0;
    }
  }
  .spinner {
    display: inline-block;
    width: 0.8em;
    height: 0.8em;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
    vertical-align: -0.1em;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
