<script lang="ts">
  // In-game layout (spec §53): board first, side panel for players/quests/log,
  // a dock for actions, harvest preview and hand. See layout.ts for the three
  // arrangements. The dock never changes size while you play, so the board
  // never rescales between phases or as the hand grows.
  import { onDestroy, tick, untrack } from "svelte";
  import { innerHeight, innerWidth } from "svelte/reactivity/window";
  import type { SaveFile } from "@manors-menaces/protocol";
  import { getHarvestPreview } from "@manors-menaces/rules";
  import { t } from "../i18n.js";
  import { FeedbackController } from "../game/feedback.svelte.js";
  import { computeHighlights, legalFor } from "../game/interaction.js";
  import { hasSlideOverPanel, layoutFor } from "../layout.js";
  import { PlayQueue } from "../game/plays.svelte.js";
  import type { GameSession } from "../game/session.svelte.js";
  import { settings } from "../stores/settings.svelte.js";
  import { resetTool, ui } from "../stores/ui.svelte.js";
  import { nudge, resetView, zoomBy, zoomTo } from "../stores/viewport.svelte.js";
  import ActionBar from "./ActionBar.svelte";
  import Announcer from "./Announcer.svelte";
  import BannerDraftAnnouncer from "./BannerDraftAnnouncer.svelte";
  import BannerWarningDialog from "./BannerWarningDialog.svelte";
  import BlockedDialog from "./BlockedDialog.svelte";
  import Board from "./Board.svelte";
  import CardMagic from "./CardMagic.svelte";
  import BoardHud from "./BoardHud.svelte";
  import DebugPanel from "./DebugPanel.svelte";
  import Dialogs from "./Dialogs.svelte";
  import GameMenu from "./GameMenu.svelte";
  import HandPanel from "./HandPanel.svelte";
  import HarvestPreview from "./HarvestPreview.svelte";
  import ChargePanel from "./ChargePanel.svelte";
  import LogPanel from "./LogPanel.svelte";
  import Modal from "./Modal.svelte";
  import Overlays from "./Overlays.svelte";
  import PlayedCardDialog from "./PlayedCardDialog.svelte";
  import PlayersPanel from "./PlayersPanel.svelte";
  import PrivacyCurtain from "./PrivacyCurtain.svelte";
  import QuestPanel from "./QuestPanel.svelte";
  import ResourcePurse from "./ResourcePurse.svelte";
  import RivalQuips from "./RivalQuips.svelte";
  import RulesReference from "./RulesReference.svelte";
  import ScoreStrip from "./ScoreStrip.svelte";
  import CrownsVoiceChip from "./CrownsVoiceChip.svelte";
  import CrownsVoiceDialog from "./CrownsVoiceDialog.svelte";
  import RenownDialog from "./RenownDialog.svelte";
  import ResourceIcon from "./ResourceIcon.svelte";
  import ToolIcon from "./ToolIcon.svelte";
  import SettingsDialog from "./SettingsDialog.svelte";
  import TutorialCoach from "./TutorialCoach.svelte";

  let {
    session,
    tutorial = false,
    onexit,
    onrematch,
    onreplay,
  }: { session: GameSession; tutorial?: boolean; onexit: () => void; onrematch: () => void; onreplay?: (save: SaveFile) => void } = $props();

  // "What just happened": shown over the board (BoardHud) and, for a
  // swapped hand, on the hand itself.
  const feedback = untrack(() => new FeedbackController(session));
  onDestroy(() => feedback.destroy());

  const gs = $derived(session.draft);
  const viewer = $derived(session.viewerId);
  // Derived once per change and shared with the board, action bar and
  // preview, which used to recompute them each.
  const legal = $derived(legalFor(session));
  const hl = $derived(computeHighlights(session, legal));
  const previewFor = $derived(session.localActor ?? viewer);
  const preview = $derived(previewFor ? getHarvestPreview(session.ctx, gs, previewFor, ui.bannerDraft) : null);
  const me = $derived(viewer ? gs.players[viewer] : undefined);
  // The round chip counts toward the last round (§7) and takes the omen's
  // look from the round before it. Games created without one just count.
  const lastRound = $derived(gs.ruleset.lastRound ?? 0);
  const round = $derived(Math.max(1, gs.round));
  const reignEnding = $derived(lastRound > 0 && round >= lastRound - 1);
  const roundLabel = $derived(lastRound <= 0 ? t("ui.round_n", { n: round }) : round >= lastRound ? t("ui.last_round") : t("ui.round_n_of", { n: round, last: lastRound }));
  // "29/30", where a narrow top bar has no room for the whole label.
  const roundShort = $derived(t("ui.round_short", { n: round, last: lastRound }));
  const roundEndings = $derived(lastRound > 0 ? t("ui.round_endings", { target: gs.ruleset.targetRenown, last: lastRound }) : null);
  let panelOpen = $state(false);
  let savedNote: string | null = $state(null);
  /** Settings or the rules opened from the game menu return to it when closed. */
  let settingsFromMenu = false;
  let rulesFromMenu = false;

  // Cards other players played wait for the viewer's OK (plays.svelte.ts).
  const plays = untrack(() => new PlayQueue(session));
  onDestroy(() => plays.destroy());
  // Switching the pause off lets everything waiting go at once.
  $effect(() => {
    if (!settings.pauseOnCardPlay) untrack(() => plays.release());
  });
  // A played card is read before any decision (a Counterspell, a Prophecy)
  // and waits behind a dialog the viewer opened (the menu, settings).
  const playWaiting = $derived(plays.current !== null && gs.status !== "finished");
  const playShown = $derived(playWaiting && !ui.dialog && !ui.renownOf && !ui.showDebug);

  const layout = $derived(layoutFor(innerWidth.current ?? 0, innerHeight.current ?? 0));
  const slideOver = $derived(hasSlideOverPanel(layout));
  const cardsEnabled = $derived(gs.ruleset.enableCards);
  const bannerPhase = $derived(legal?.mode === "banner_assignment" || legal?.mode === "setup_banners");
  let panelToggle: HTMLButtonElement | undefined = $state();
  let sidePanel: HTMLElement | undefined = $state();

  // Phone action sheet: the tray (harvest preview and hand) opens over the
  // board on demand. A discard needs the hand, so it opens by itself then;
  // arming a tool needs the board, so it closes.
  let trayOpen = $state(false);
  let trayToggle: HTMLButtonElement | undefined = $state();
  // How far the sheet currently reaches over the board (a long status line,
  // the open tray), so the board's own controls can stay clear of it.
  let slotHeight = $state(0);
  let dockHeight = $state(0);
  const sheetOverlap = $derived(layout === "sheet" ? Math.max(0, dockHeight - slotHeight) : 0);
  $effect(() => {
    if (ui.tool !== "none") trayOpen = false;
  });
  // A Renown breakdown belongs to this game; leaving or a rematch closes it.
  $effect(() => () => (ui.renownOf = null));

  // Reset transient UI gs when the acting mode changes.
  let lastMode = "";
  $effect(() => {
    const mode = `${legal?.mode ?? "none"}:${legal?.playerId ?? ""}`;
    if (mode !== lastMode) {
      lastMode = mode;
      resetTool();
      ui.bannerDraft = {};
      trayOpen = legal?.mode === "end" && legal.mustDiscard > 0;
    }
  });

  const PANEL_TABS = ["players", "quests", "log"] as const;
  type PanelTab = (typeof PANEL_TABS)[number];

  async function openPanel() {
    panelOpen = true;
    await tick();
    sidePanel?.querySelector<HTMLElement>("[role='tab'][aria-selected='true']")?.focus();
  }

  /** Arrow keys move between tabs (WAI-ARIA tabs pattern); Home/End jump. */
  function tabKeydown(e: KeyboardEvent) {
    const idx = PANEL_TABS.indexOf(ui.panel as PanelTab);
    let next: PanelTab | undefined;
    if (e.key === "ArrowLeft") next = PANEL_TABS[(idx - 1 + PANEL_TABS.length) % PANEL_TABS.length];
    else if (e.key === "ArrowRight") next = PANEL_TABS[(idx + 1) % PANEL_TABS.length];
    else if (e.key === "Home") next = PANEL_TABS[0];
    else if (e.key === "End") next = PANEL_TABS[PANEL_TABS.length - 1];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    ui.panel = next;
    tick().then(() => {
      sidePanel?.querySelector<HTMLElement>(`[role='tab'][data-panel='${next}']`)?.focus();
    });
  }
  function closePanel() {
    panelOpen = false;
    panelToggle?.focus();
  }
  /** The Levy chip shows the Quest panel, where the Levy is answered (§27.3). */
  function showLevy() {
    ui.panel = "quests";
    if (slideOver && !panelOpen) void openPanel();
  }
  function closeTray() {
    const hadFocus = !!document.activeElement?.closest("#dock-tray");
    trayOpen = false;
    if (hadFocus) trayToggle?.focus();
  }

  function zoomToMine() {
    const pid = session.localActor ?? viewer;
    if (!pid) return;
    const pts = Object.values(gs.holdings)
      .filter((h) => h.ownerId === pid)
      .map((h) => session.map.sites.find((s) => s.id === h.siteId))
      .filter((s): s is NonNullable<typeof s> => !!s);
    zoomTo(pts);
  }
  async function save() {
    try {
      await session.save();
      savedNote = t("ui.saved");
    } catch {
      savedNote = t("ui.not_saved");
    }
    setTimeout(() => (savedNote = null), 1800);
  }
  // The tab may be closed or frozen once hidden: write the autosave now.
  function onhidden() {
    if (document.visibilityState === "hidden") void session.flushAutosave();
  }
  // Arrow keys pan the board by a tenth of the view.
  const PAN_KEYS: Record<string, [number, number]> = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, -0.1], ArrowDown: [0, 0.1] };
  // With nothing focused, the browser scrolls the box around whatever was
  // last clicked, so remember it.
  let lastPressed: Element | null = null;
  /** Whether the browser would scroll a box around `from` along this axis. */
  function scrollsNatively(from: Element | null, vertical: boolean): boolean {
    for (let el = from; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el);
      const overflow = vertical ? style.overflowY : style.overflowX;
      const room = vertical ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth;
      if (room && /auto|scroll|overlay/.test(overflow)) return true;
    }
    return false;
  }
  function keydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.closest("input, select, textarea, [contenteditable]")) return;
    const pan = PAN_KEYS[e.key];
    if (pan) {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // Leave the key to a dialog, a tablist or a scrollable panel (Chronicle,
      // side panel, hand), including one clicked without taking focus. A
      // pressed element that has since closed (the curtain's button) is gone.
      const focus = document.activeElement && document.activeElement !== document.body ? document.activeElement : lastPressed?.isConnected ? lastPressed : null;
      if (focus?.closest("[role=dialog], [role=tablist]") || scrollsNatively(focus, pan[1] !== 0)) return;
      e.preventDefault();
      nudge(...pan);
      return;
    }
    if (e.key === "Escape" && slideOver && panelOpen) closePanel();
    else if (e.key === "Escape" && layout === "sheet" && trayOpen) closeTray();
    else if (e.key === "Escape") {
      resetTool();
      ui.inspect = null;
    } else if ((e.key === "z" || e.key === "Z") && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      // canUndo also covers a submit in flight, which undo() refuses meanwhile.
      if (session.canUndo) session.undo();
    } else if (e.key === "+" || e.key === "=") zoomBy(1.2);
    else if (e.key === "-") zoomBy(1 / 1.2);
    else if (e.key === "0") resetView();
  }
</script>

<svelte:window onkeydown={keydown} onpagehide={() => void session.flushAutosave()} onpointerdowncapture={(e) => (lastPressed = e.target as Element | null)} />
<svelte:document onvisibilitychange={onhidden} />

<!-- Keep resources off the map. Wide screens have space on the turn line,
     rail and sheet give the counters their own row at the head of the dock. -->
{#snippet mine()}
  {#if me}
    <div class="mine" role="group" data-viewer-resources aria-label={t("ui.your_resources")}>
      <ResourcePurse {session} playerId={viewer ?? ""} size={layout === "wide" ? 22 : 18} />
    </div>
  {/if}
{/snippet}

<div class={["game", { "no-cards": !cardsEnabled, "tray-open": trayOpen }]} inert={!!session.curtainFor} data-layout={layout} style="--sheet-overlap: {sheetOverlap}px">
  <!-- Skip link: the board has 111+ tab stops before the action bar. Keyboard
       users jump straight to the actions. Visible on focus only. The click
       handler explicitly focuses the target because browser anchor navigation
       does not move focus reliably across browsers. -->
  <a href="#actions" class="skip-link" onclick={(e) => { e.preventDefault(); document.getElementById("actions")?.focus(); }}>{t("ui.skip_to_actions")}</a>
  <header class={["topbar", { "with-voice": !!gs.crownsVoice }]}>
    <button class="ghost icon" onclick={() => (ui.dialog = "menu")} aria-label={t("ui.main_menu")} aria-haspopup="dialog"><ToolIcon name="menu" /></button>
    <img class="brand-mark" src={`${import.meta.env.BASE_URL}art/manor-troll.png`} alt="" width="40" height="40" />
    <h1>{t("app.title")}</h1>
    {#if roundEndings}
      <!-- Tells how the game ends: a tooltip alone would keep it from touch
           and keyboard. The aria-label keeps the whole label where only the
           short one shows. -->
      <button class={["round", { ending: reignEnding }]} aria-label={roundLabel} aria-haspopup="dialog" title={roundEndings} onclick={() => (ui.dialog = "round_endings")}>
        <span class="pill" data-short={roundShort}><span class="full">{roundLabel}</span></span>
      </button>
    {:else}
      <span class="round">{roundLabel}</span>
    {/if}
    {#if gs.crownLevy}
      {const levy = $derived(gs.crownLevy)}
      {const shown = $derived(levy.current ?? levy.next)}
      <!-- The Crown's Levy (§27.3): opens the Quest panel, where it can be answered. -->
      <button
        class="ghost levy-chip"
        onclick={showLevy}
        aria-label={levy.current
          ? t("levy.chip_label", { resource: t(`resource.${levy.current}`), next: t(`resource.${levy.next}`) })
          : t("levy.chip_label_first", { resource: t(`resource.${levy.next}`) })}
      >
        <ResourceIcon resource={shown} size={16} label={false} />
        <span class="levy-chip-text">{levy.current ? t("levy.chip", { resource: t(`resource.${shown}`) }) : t("levy.chip_next", { resource: t(`resource.${shown}`) })}</span>
      </button>
    {/if}
    <CrownsVoiceChip {session} />
    <div class="score"><ScoreStrip {session} /></div>
    <span class="spacer"></span>
    {#if session.transport.kind === "local" && !tutorial}<button class="ghost save" onclick={save}>{savedNote ?? t("ui.save")}</button>{/if}
    <button class="ghost icon" onclick={() => (ui.dialog = "settings")} aria-label={t("ui.settings")}><ToolIcon name="gear" /></button>
    {#if import.meta.env.DEV}<button class="ghost" onclick={() => (ui.showDebug = true)}>{t("ui.debug")}</button>{/if}
    {#if slideOver}
      <button
        class="ghost panel-toggle"
        bind:this={panelToggle}
        onclick={() => (panelOpen ? closePanel() : openPanel())}
        aria-expanded={panelOpen}
        aria-controls="side-panel"
        title={t("ui.panels")}
      >
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
          <rect x="2" y="3" width="18" height="16" rx="2.5" fill="none" stroke="currentColor" stroke-width="2" />
          <path d="M13 4v14" stroke="currentColor" stroke-width="2" />
          <path d="M15.5 8h2.5M15.5 11h2.5M15.5 14h2.5" stroke="currentColor" stroke-width="1.6" />
        </svg>
        <span class="panels-label">{t("ui.panels")}</span>
      </button>
    {/if}
  </header>

  <main class="board-wrap">
    <Board {session} {legal} {hl} preview={session.localActor ? preview : null} />
    <div class="camera" role="group" aria-label={t("ui.board_camera")}>
      <button onclick={() => zoomBy(1.25)} aria-label={t("ui.zoom_in")}><ToolIcon name="plus" /></button>
      <button onclick={() => zoomBy(0.8)} aria-label={t("ui.zoom_out")}><ToolIcon name="minus" /></button>
      <button onclick={() => resetView()} aria-label={t("ui.reset_view")}><ToolIcon name="fit" /></button>
      <button onclick={zoomToMine} aria-label={t("ui.zoom_to_my_holdings")}><ToolIcon name="locate" /></button>
    </div>
    <BoardHud {session} {feedback} />
    <CardMagic {session} />
    <RivalQuips {session} />
    <Overlays {session} {tutorial} {onexit} {onrematch} {onreplay} />
    {#if tutorial}<TutorialCoach {session} onfinish={onexit} onplay={onrematch} />{/if}
  </main>

  <aside id="side-panel" class={["side", { open: panelOpen }]} inert={slideOver && !panelOpen} bind:this={sidePanel}>
    <!-- svelte-ignore a11y_interactive_supports_focus (the tablist container is not focusable; the tabs inside it are) -->
    <div class="tabs" role="tablist" aria-label={t("ui.panels")} onkeydown={tabKeydown}>
      <button
        role="tab"
        id="tab-players"
        data-panel="players"
        aria-selected={ui.panel === "players"}
        aria-controls={ui.panel === "players" ? "panel-players" : undefined}
        tabindex={ui.panel === "players" ? 0 : -1}
        onclick={() => (ui.panel = "players")}
      >{t("ui.players")}</button>
      <button
        role="tab"
        id="tab-quests"
        data-panel="quests"
        aria-selected={ui.panel === "quests"}
        aria-controls={ui.panel === "quests" ? "panel-quests" : undefined}
        tabindex={ui.panel === "quests" ? 0 : -1}
        onclick={() => (ui.panel = "quests")}
      >
        {t("ui.quests")}{#if legal?.claimableQuests.length}<span class="badge" title={t(legal.claimableQuests.length === 1 ? "status.claimable_quests.one" : "status.claimable_quests", { count: legal.claimableQuests.length })}>{legal.claimableQuests.length}</span>{/if}
      </button>
      <button
        role="tab"
        id="tab-log"
        data-panel="log"
        aria-selected={ui.panel === "log"}
        aria-controls={ui.panel === "log" ? "panel-log" : undefined}
        tabindex={ui.panel === "log" ? 0 : -1}
        onclick={() => (ui.panel = "log")}
      >{t("ui.chronicle")}</button>
    </div>
    <div
      class="tabpanel"
      role="tabpanel"
      id="panel-{ui.panel}"
      aria-labelledby="tab-{ui.panel}"
    >
      {#if ui.panel === "players"}
        <PlayersPanel {session} />
      {:else if ui.panel === "quests"}
        <ChargePanel {session} {legal} />
        <QuestPanel {session} {legal} />
      {:else}
        <LogPanel {session} />
      {/if}
    </div>
  </aside>
  {#if slideOver && panelOpen}
    <button class="scrim" tabindex="-1" aria-label={t("ui.close_panels")} onclick={closePanel}></button>
  {/if}

  <footer class="bottom" bind:clientHeight={slotHeight}>
    <div class="dock" bind:clientHeight={dockHeight}>
      {#if layout !== "wide"}
        <div class="dock-head">
          {@render mine()}
          {#if layout === "sheet"}
            <button class="ghost tray-toggle" bind:this={trayToggle} aria-expanded={trayOpen} aria-controls={trayOpen ? "dock-tray" : undefined} onclick={() => (trayOpen = !trayOpen)}>
              {cardsEnabled && me ? t("ui.hand_tray", { count: me.hand.length, limit: gs.ruleset.handLimit }) : t("ui.harvest_tray")}
              <span class="chevron" aria-hidden="true">▴</span>
            </button>
          {/if}
        </div>
      {/if}
      {#if layout === "sheet" && !trayOpen && bannerPhase && previewFor && preview}
        <!-- While you place Banners the harvest they will bring stays in view. -->
        <div class="preview glance"><HarvestPreview {session} playerId={previewFor} {preview} /></div>
      {/if}
      <div class="actions"><ActionBar {session} {legal} hints={hl} resources={layout === "wide" ? mine : undefined} /></div>
      {#if layout !== "sheet" || trayOpen}
        <div class="tray" id="dock-tray">
          {#if previewFor && preview}
            <div class="preview"><HarvestPreview {session} playerId={previewFor} {preview} /></div>
          {/if}
          {#if cardsEnabled}<div class="hand"><HandPanel {session} {legal} {feedback} {layout} /></div>{/if}
        </div>
      {/if}
    </div>
  </footer>
</div>

<PrivacyCurtain {session} />
<Announcer {session} />
<BannerDraftAnnouncer {session} />
<Dialogs {session} {legal} holdDecisions={playWaiting} />
{#if playShown && plays.current}
  {#key plays.current}<PlayedCardDialog {session} {plays} notice={plays.current} />{/key}
{/if}
{#if ui.dialog === "menu"}<GameMenu {session} {tutorial} {onexit} onsettings={() => ((settingsFromMenu = true), (ui.dialog = "settings"))} onrules={() => ((rulesFromMenu = true), (ui.dialog = "rules"))} onclose={() => (ui.dialog = null)} />{/if}
{#if ui.dialog === "banner_warning"}<BannerWarningDialog {session} {legal} />{/if}
{#if ui.dialog === "round_endings" && roundEndings}
  <Modal title={t("ui.round_endings_title")} onclose={() => (ui.dialog = null)}><p class="endings">{roundEndings}</p></Modal>
{/if}
{#if ui.dialog === "settings"}<SettingsDialog onclose={() => ((ui.dialog = settingsFromMenu ? "menu" : null), (settingsFromMenu = false))} />{/if}
{#if ui.dialog === "rules"}<Modal title={t("ui.how_to_play")} onclose={() => ((ui.dialog = rulesFromMenu ? "menu" : null), (rulesFromMenu = false))} wide><RulesReference {session} /></Modal>{/if}
{#if ui.renownOf}<RenownDialog {session} playerId={ui.renownOf} onclose={() => (ui.renownOf = null)} />{/if}
{#if ui.dialog === "crowns_voice"}<CrownsVoiceDialog {session} onclose={() => (ui.dialog = null)} />{/if}
<BlockedDialog />
{#if ui.showDebug}<DebugPanel {session} onclose={() => (ui.showDebug = false)} />{/if}

<style>
  /* Skip link: hidden until focused, then visible at the top-left. */
  .skip-link {
    position: absolute;
    left: -9999px;
    top: 0;
    z-index: 100;
    padding: 0.5rem 1rem;
    background: var(--paper);
    color: var(--ink);
    border: 2px solid var(--accent);
    border-radius: var(--radius-m);
    font: 600 0.9rem var(--font-body);
  }
  .skip-link:focus {
    left: 0.5rem;
    top: 0.5rem;
  }

  /* Sizes of the dock. They depend only on the layout and on whether the game
     uses cards, never on the phase or the hand, so the board keeps its size.
     They are in rem, so the Text size setting scales them; the dock is still
     capped so large text cannot starve the board. */
  .game {
    /* The action bar's two rows: the turn status (#11) and the tools. */
    --bar-h: 5.1rem;
    --tray-h: 14rem;
    --peek-h: 12rem;
    --dock-rule: 3px solid var(--edge);
    position: relative;
    height: 100dvh;
    /* clip, not hidden: a hidden overflow box can still be scrolled by focus. */
    overflow: clip;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(17rem, 22rem);
    grid-template-rows: auto minmax(0, 1fr) min(calc(var(--bar-h) + var(--tray-h) + 1.4rem + 3px + env(safe-area-inset-bottom)), 37dvh);
    grid-template-areas:
      "top top"
      "board side"
      "bottom bottom";
  }
  .game.no-cards {
    --tray-h: 4.75rem;
  }
  .topbar {
    grid-area: top;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.6rem;
    padding: max(0.3rem, env(safe-area-inset-top)) max(0.6rem, env(safe-area-inset-right)) 0.3rem max(0.6rem, env(safe-area-inset-left));
    background: var(--forest-panel);
    color: #fffaf0;
    box-shadow: inset 0 -2px 0 #c79a4b, 0 2px 8px #182a2340;
  }
  .topbar h1 {
    margin: 0;
    font: 700 1.2rem/1 var(--font-display);
    white-space: nowrap;
  }
  .brand-mark {
    flex: none;
    object-fit: contain;
  }
  @media (max-width: 700px) {
    .brand-mark {
      display: none;
    }
  }
  .topbar .ghost {
    color: #fffaf0;
    border-color: #fff5;
  }
  .topbar .ghost:hover:not(:disabled),
  .topbar .ghost[aria-expanded="true"] {
    background: #fff2;
  }
  .topbar .icon {
    width: 44px;
    padding: 0;
    font-size: 1.15rem;
  }
  .round {
    opacity: 0.85;
    font-size: 0.9rem;
    white-space: nowrap;
  }
  /* It opens how the game ends: flat in the bar, and as tall as the bar's
     other buttons for touch. */
  button.round {
    padding: 0 0.3rem;
    border: 0;
    background: none;
    box-shadow: none;
    font-weight: inherit;
  }
  button.round:hover:not(:disabled) {
    background: #fff2;
  }
  .round .pill {
    display: inline-block;
  }
  .endings {
    margin: 0;
  }
  /* The last two rounds: embers on ash, like the endgame omen. */
  .round.ending {
    opacity: 1;
  }
  .round.ending .pill {
    padding: 0.15rem 0.55rem;
    border: 1px solid #d9541e;
    border-radius: 999px;
    background: linear-gradient(100deg, #2a1d17, #52271a);
    color: #ffe9cf;
    font-weight: 700;
  }
  /* A full-height touch target around a smaller pill, like the Voice and
     score chips. */
  .topbar .levy-chip {
    position: relative;
    isolation: isolate;
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-height: 44px;
    padding: 0 0.55rem;
    border: none;
    border-radius: 999px;
    background: none;
    box-shadow: none;
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .topbar .levy-chip:hover:not(:disabled) {
    background: none;
  }
  .topbar .levy-chip::before {
    content: "";
    position: absolute;
    inset: 50% 0 auto;
    z-index: -1;
    height: 32px;
    translate: 0 -50%;
    border: 1px solid #fff5;
    border-radius: 999px;
    transition: background 0.2s;
  }
  .topbar .levy-chip:hover::before {
    background: #fff2;
  }
  /* The scoreboard takes the free space in the bar and shrinks (names
     first) rather than wrapping the bar onto a second row. */
  .score {
    container: score / inline-size;
    flex: 1 1 0;
    min-width: 0;
  }
  .mine {
    display: flex;
    gap: 0.5rem;
    font-variant-numeric: tabular-nums;
  }
  .spacer {
    display: none;
    flex: 1;
  }
  .board-wrap {
    grid-area: board;
    position: relative;
    min-height: 0;
    overflow: hidden;
  }
  .camera {
    position: absolute;
    left: max(0.75rem, env(safe-area-inset-left));
    bottom: 0.75rem;
    display: grid;
    gap: 0.3rem;
  }
  .camera button {
    width: 44px;
    height: 44px;
    padding: 0;
    font-size: 1.2rem;
  }
  .side {
    grid-area: side;
    background: var(--panel-face);
    border-left: var(--dock-rule);
    overflow-y: auto;
    padding: 0.65rem;
    box-shadow: inset 4px 0 12px #59432c15;
  }
  .tabs {
    display: flex;
    gap: 0.25rem;
    margin-bottom: 0.5rem;
  }
  .tabs button {
    flex: 1;
    min-height: 44px;
  }
  .tabs button[aria-selected="true"] {
    background: var(--primary-face);
    color: #fff;
  }
  .badge {
    display: inline-grid;
    place-items: center;
    min-width: 1.3em;
    height: 1.3em;
    margin-left: 0.35em;
    padding: 0 0.3em;
    border-radius: 999px;
    background: #d19a12;
    color: #2b1f00;
    font-size: 0.75em;
    font-weight: 700;
    vertical-align: 0.1em;
  }

  /* ------------------------------------------------------------ dock */
  .bottom {
    grid-area: bottom;
    position: relative;
    min-width: 0;
    min-height: 0;
  }
  /* The dock never scrolls itself: toasts from the action bar float outside
     it, so only its inner parts (tray, hand, preview) scroll. */
  .dock {
    position: relative;
    height: 100%;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 0.4rem;
    padding: 0.5rem max(0.75rem, env(safe-area-inset-right)) calc(0.5rem + env(safe-area-inset-bottom)) max(0.75rem, env(safe-area-inset-left));
    background: var(--panel-face);
    border-top: var(--dock-rule);
    box-shadow: inset 0 2px 0 #fff7df, 0 -3px 12px #3b30231a;
  }
  .actions {
    container: actionbar / inline-size;
    min-height: var(--bar-h);
    display: grid;
    align-items: center;
  }
  .tray {
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 17rem;
    grid-template-areas: "hand preview";
    gap: 1rem;
  }
  .no-cards .tray {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "preview";
  }
  .tray .preview {
    grid-area: preview;
    min-width: 0;
    overflow-y: auto;
  }
  .game[data-layout="wide"]:not(.no-cards) .tray .preview {
    border-left: 1px solid #8a765066;
    padding-left: 0.9rem;
  }
  .hand {
    grid-area: hand;
    min-width: 0;
    min-height: 0;
  }
  [data-layout="wide"] .mine {
    flex: none;
    align-items: center;
    margin-left: auto;
    gap: 0.9rem;
    font-size: 1.1rem;
    font-weight: 700;
  }
  @container actionbar (max-width: 48rem) {
    [data-layout="wide"] .mine {
      gap: 0.45rem;
      font-size: 1rem;
    }
  }
  /* Large text on a small phone moves the tray toggle onto its own row
     rather than pushing it off screen. */
  .dock-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .dock-head .mine {
    flex: 1;
    max-width: 26rem;
    justify-content: space-around;
  }
  .tray-toggle {
    flex: none;
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-weight: 600;
  }
  .chevron {
    display: inline-block;
    transition: transform 0.2s;
  }
  .tray-open .chevron {
    transform: rotate(180deg);
  }
  .glance :global(section) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.7rem;
  }
  .glance :global(h3) {
    margin: 0;
  }
  .glance :global(.name) {
    display: none;
  }
  .glance :global(.warnings) {
    flex-basis: 100%;
    margin: 0;
  }

  /* ------------------------------------------------------------ slide-over
     In rail and sheet the panels slide over the board from the right, below
     the top bar. Closed, they are hidden (and inert) so neither focus nor
     their shadow leaks into view. */
  .scrim {
    grid-row: 2 / -1;
    grid-column: 1 / -1;
    z-index: 19;
    min-height: 0;
    padding: 0;
    border: none;
    border-radius: 0;
    background: #1c160d55;
    cursor: default;
  }
  .scrim:hover:not(:disabled) {
    background: #1c160d55;
  }
  .game:not([data-layout="wide"]) .side {
    grid-area: auto;
    grid-row: 2 / -1;
    grid-column: 1 / -1;
    justify-self: end;
    z-index: 20;
    width: min(22rem, 90vw);
    padding-right: max(0.5rem, env(safe-area-inset-right));
    padding-bottom: calc(0.5rem + env(safe-area-inset-bottom));
    transform: translateX(100%);
    visibility: hidden;
    transition:
      transform 0.2s,
      visibility 0s 0.2s;
  }
  .game:not([data-layout="wide"]) .side.open {
    transform: none;
    visibility: visible;
    box-shadow: -8px 0 24px #0003;
    transition: transform 0.2s;
  }
  /* An icon tile, so the top bar stays on one row. */
  .panel-toggle {
    display: grid;
    place-items: center;
    width: 44px;
    padding: 0;
  }
  .panels-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  /* ------------------------------------------------------------ rail
     Short landscape screens (phones on their side, the smallest desktop
     window): the dock becomes a column on the right, full height. */
  .game[data-layout="rail"] {
    grid-template-columns: minmax(0, 1fr) calc(min(20rem, 40vw) + env(safe-area-inset-right));
    grid-template-rows: auto minmax(0, 1fr);
    grid-template-areas:
      "top top"
      "board bottom";
  }
  [data-layout="rail"] .topbar h1 {
    display: none;
  }
  [data-layout="rail"] .topbar {
    padding-top: max(0.25rem, env(safe-area-inset-top));
    padding-bottom: 0.25rem;
  }
  [data-layout="rail"] .dock {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.5rem max(0.6rem, env(safe-area-inset-right)) calc(0.5rem + env(safe-area-inset-bottom)) 0.6rem;
    border-top: none;
    border-left: var(--dock-rule);
    /* Instructions float over the board, next to the rail and clear of the
       camera. */
    --toast-inset: auto calc(100% + 0.75rem) 0.75rem auto;
    --toast-shift: 0 0;
    --toast-max: calc(100vw - min(20rem, 40vw) - 6rem);
  }
  [data-layout="rail"] .actions {
    min-height: 0;
  }
  [data-layout="rail"] .tray {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* The tray scrolls, so there is room to read whole cards: as wide as
       the rail allows, less its padding and a scrollbar. */
    --hand-card-width: min(16rem, 40vw - 2.6rem);
  }
  [data-layout="rail"] .tray .preview {
    flex: none;
    overflow: visible;
    border-left: none;
    padding-left: 0;
  }
  [data-layout="rail"] .hand {
    flex: none;
  }

  /* ------------------------------------------------------------ sheet
     Portrait phones and tablets: a fixed peek row (resources, status and the
     turn's actions). The tray grows upward over the board instead of
     pushing it, so the board never rescales. */
  .game[data-layout="sheet"] {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr) calc(var(--peek-h) + env(safe-area-inset-bottom));
    grid-template-areas:
      "top"
      "board"
      "bottom";
  }
  /* Tablets fit the action bar on one row, so the peek can be lower. */
  @media (min-width: 600px) {
    .game[data-layout="sheet"] {
      --peek-h: 9.25rem;
    }
  }
  /* Top bar: buttons on the first row, the scoreboard on its own row. */
  [data-layout="sheet"] .topbar {
    container: topbar / inline-size;
    gap: 0.35rem;
    padding-bottom: 0.2rem;
  }
  [data-layout="sheet"] .topbar h1 {
    display: none;
  }
  /* On a phone the Levy chip keeps only its resource, so the bar stays one row. */
  @container topbar (max-width: 30rem) {
    .levy-chip-text {
      display: none;
    }
  }
  /* On a phone the buttons keep to one row beside the Levy and Voice chips:
     Save, which the game menu also offers, leaves the bar, and so does its
     longer "Saved." note. */
  @container topbar (max-width: 28rem) {
    .topbar .save {
      display: none;
    }
  }
  /* The Crown's Voice chip needs the room: beside it the round chip takes
     its short form on any phone, so the buttons keep to one row. */
  @container topbar (max-width: 28rem) {
    .with-voice .round .full {
      display: none;
    }
    .with-voice .round .pill::after {
      content: attr(data-short);
    }
  }
  @container topbar (max-width: 24rem) {
    .round:not(.ending) {
      display: none;
    }
    button.round {
      padding-inline: 0;
    }
    .round.ending .pill {
      padding-inline: 0.4rem;
    }
    .round .full {
      display: none;
    }
    .round .pill::after {
      content: attr(data-short);
    }
  }
  [data-layout="sheet"] .spacer {
    display: block;
  }
  [data-layout="sheet"] .score {
    order: 10;
    flex-basis: 100%;
    /* The chips are full-height touch targets around a smaller pill; let
       them reach into the row gap and the bar's padding, which hold nothing
       else, so the board keeps its height. */
    margin-block: -0.35rem -0.2rem;
  }
  [data-layout="sheet"] .score :global(.scoreboard) {
    justify-content: safe center;
  }
  /* The board's controls sit just above the sheet, wherever its top is:
     the camera in a row, instructions from the action bar above it. */
  [data-layout="sheet"] .board-wrap {
    --overlay-bottom: calc(var(--sheet-overlap) + 3.6rem);
  }
  [data-layout="sheet"] .camera {
    bottom: calc(0.6rem + var(--sheet-overlap));
    grid-auto-flow: column;
  }
  [data-layout="sheet"] .dock {
    position: absolute;
    inset: auto 0 0;
    z-index: 12;
    height: auto;
    min-height: 100%;
    max-height: 85dvh;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding-top: 0.25rem;
    border-radius: 14px 14px 0 0;
    --toast-inset: auto auto calc(100% + 3.9rem) 50%;
  }
  .game[data-layout="sheet"].tray-open .dock {
    box-shadow: 0 -10px 30px #0004;
  }
  [data-layout="sheet"] .actions {
    min-height: 0;
  }
  [data-layout="sheet"] .tray {
    flex: 1 1 auto;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    border-top: 1px solid #8a765066;
    padding-top: 0.5rem;
    /* Room to read whole cards here, most of the screen's width. */
    --hand-card-width: clamp(12rem, 68vw, 16rem);
  }
  [data-layout="sheet"] .tray .preview {
    flex: none;
    overflow: visible;
    border-left: none;
    padding-left: 0;
  }
  [data-layout="sheet"] .hand {
    flex: none;
  }
</style>
