<script lang="ts">
  // Watching a finished local match again (spec §62): a read-only replay of the
  // save's command history on the game's own board and Chronicle. The bar
  // scrubs through it; the session behind it is in readonlyMode, so nothing
  // is written, no computer player is scheduled, no statistics are recorded.
  import { onDestroy, untrack } from "svelte";
  import { innerHeight, innerWidth } from "svelte/reactivity/window";
  import type { SaveFile } from "@manors-menaces/protocol";
  import { t } from "../i18n.js";
  import { FeedbackController } from "../game/feedback.svelte.js";
  import type { Highlights } from "../game/interaction.js";
  import { hasSlideOverPanel, layoutFor } from "../layout.js";
  import { REPLAY_SPEEDS, ReplayController } from "../game/replay.svelte.js";
  import ActionFeed from "./ActionFeed.svelte";
  import Board from "./Board.svelte";
  import BoardFx from "./BoardFx.svelte";
  import LogPanel from "./LogPanel.svelte";
  import ToolIcon from "./ToolIcon.svelte";

  let { save, onexit }: { save: SaveFile; onexit: () => void } = $props();

  const replay = untrack(() => new ReplayController(save));
  onDestroy(() => replay.destroy());
  // Board pulses/badges and the action toasts, as in a live game.
  const feedback = untrack(() => new FeedbackController(replay.session));
  onDestroy(() => feedback.destroy());

  // Nothing is actionable in a replay: no highlights, no legal actions.
  const noHl: Highlights = { sites: new Set(), routes: new Set(), regions: new Set(), banners: new Set(), menaces: new Set(), locations: new Set(), hint: null };

  const layout = $derived(layoutFor(innerWidth.current ?? 0, innerHeight.current ?? 0));
  const slideOver = $derived(hasSlideOverPanel(layout));
  let panelOpen = $state(false);
  let playButton: HTMLButtonElement | undefined = $state();
  $effect(() => {
    playButton?.focus();
  });

  function keydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement | null)?.closest("input, select, textarea, [contenteditable]")) return;
    switch (e.key) {
      case " ":
        if ((e.target as HTMLElement | null)?.closest("button")) return;
        e.preventDefault();
        replay.toggle();
        break;
      case "ArrowLeft":
        e.preventDefault();
        replay.step(-1);
        break;
      case "ArrowRight":
        e.preventDefault();
        replay.step(1);
        break;
      case "ArrowUp":
      case "PageUp":
        e.preventDefault();
        replay.roundBy(-1);
        break;
      case "ArrowDown":
      case "PageDown":
        e.preventDefault();
        replay.roundBy(1);
        break;
      case "Home":
        e.preventDefault();
        replay.seek(-1);
        break;
      case "End":
        e.preventDefault();
        replay.seek(replay.lastIndex);
        break;
      case "Escape":
        if (slideOver && panelOpen) panelOpen = false;
        else onexit();
        break;
    }
  }
</script>

<svelte:window onkeydown={keydown} />

<div class="replay" data-layout={layout}>
  <header class="topbar">
    <button class="ghost icon" onclick={onexit} aria-label={t("replay.leave")} title={t("replay.leave")}><ToolIcon name="close" /></button>
    <h1>{t("ui.replay_title")}</h1>
    <span class="round">{t("replay.round_of", { n: replay.round, last: replay.player.lastRound })}</span>
    <span class="spacer"></span>
    {#if !replay.complete}<span class="note" role="status">{t("replay.incomplete")}</span>{/if}
    {#if slideOver}
      <button class="ghost" aria-expanded={panelOpen} onclick={() => (panelOpen = !panelOpen)}>{t("ui.chronicle")}</button>
    {/if}
  </header>

  <main class="board-wrap">
    <Board session={replay.session} legal={null} hl={noHl} preview={null} />
    <BoardFx session={replay.session} {feedback} />
    <ActionFeed session={replay.session} {feedback} />
    <aside class={["side", { open: panelOpen || !slideOver }]} inert={slideOver && !panelOpen} aria-label={t("ui.chronicle")}>
      <LogPanel session={replay.session} />
    </aside>
    {#if slideOver && panelOpen}<button class="scrim" tabindex="-1" aria-label={t("ui.close_panels")} onclick={() => (panelOpen = false)}></button>{/if}
  </main>

  <footer class="bar">
    <div class="controls" role="group" aria-label={t("replay.controls")}>
      <button bind:this={playButton} class="primary icon" onclick={() => replay.toggle()} aria-label={replay.playing ? t("replay.pause") : t("replay.play")} title={replay.playing ? t("replay.pause") : t("replay.play")}>
        {#if replay.playing}
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 5 H10 V19 H7 Z M14 5 H17 V19 H14 Z" fill="currentColor" /></svg>
        {:else}
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5 L19 12 L8 19 Z" fill="currentColor" /></svg>
        {/if}
      </button>
      <button class="ghost icon" onclick={() => replay.step(-1)} disabled={replay.index < 0} aria-label={t("replay.step_back")} title={t("replay.step_back")}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 5 H8.5 V19 H6 Z M18.5 5 L9.5 12 L18.5 19 Z" fill="currentColor" /></svg>
      </button>
      <button class="ghost icon" onclick={() => replay.step(1)} disabled={replay.index >= replay.lastIndex} aria-label={t("replay.step_forward")} title={t("replay.step_forward")}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15.5 5 H18 V19 H15.5 Z M5.5 5 L14.5 12 L5.5 19 Z" fill="currentColor" /></svg>
      </button>
      <button class="ghost icon" onclick={() => replay.roundBy(-1)} disabled={replay.round <= replay.player.firstRound} aria-label={t("replay.round_back")} title={t("replay.round_back")}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 L4 12 L11 19 M20 5 L13 12 L20 19" /></svg>
      </button>
      <button class="ghost icon" onclick={() => replay.roundBy(1)} disabled={replay.round >= replay.player.lastRound} aria-label={t("replay.round_forward")} title={t("replay.round_forward")}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5 L11 12 L4 19 M13 5 L20 12 L13 19" /></svg>
      </button>
      <label class="slider">
        <span class="sr">{t("replay.slider")}</span>
        <input
          type="range"
          min={replay.player.firstRound}
          max={replay.player.lastRound}
          step="1"
          value={replay.round}
          aria-label={t("replay.slider")}
          oninput={(e) => replay.seekRound(Number(e.currentTarget.value))}
        />
        <span class="round-label">{t("replay.round_of", { n: replay.round, last: replay.player.lastRound })}</span>
      </label>
      <div class="speeds" role="group" aria-label={t("replay.speed")}>
        {#each REPLAY_SPEEDS as s (s)}
          <button class={["ghost", { on: replay.speed === s }]} aria-pressed={replay.speed === s} onclick={() => (replay.speed = s)}>{s}×</button>
        {/each}
      </div>
    </div>
  </footer>
</div>

<style>
  .replay {
    height: 100dvh;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    overflow: clip;
  }
  .topbar {
    display: flex;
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
  .topbar .round {
    opacity: 0.85;
    font-size: 0.9rem;
    white-space: nowrap;
  }
  .topbar .spacer {
    flex: 1;
  }
  .topbar .note {
    font-size: 0.8rem;
    background: #fff3c4;
    color: #5a4200;
    border-radius: 8px;
    padding: 0.2rem 0.5rem;
  }
  .topbar .ghost {
    color: #fffaf0;
    border-color: #fff5;
  }
  .topbar .icon {
    width: 44px;
    padding: 0;
    font-size: 1.15rem;
  }
  .board-wrap {
    position: relative;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .replay[data-layout="wide"] .board-wrap {
    grid-template-columns: minmax(0, 1fr) minmax(17rem, 22rem);
  }
  .side {
    min-height: 0;
    overflow: hidden;
    border-left: 3px solid var(--edge);
    background: var(--paper-sheet);
  }
  .replay:not([data-layout="wide"]) .side {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(22rem, 92vw);
    z-index: 6;
    box-shadow: -8px 0 24px #0004;
    transform: translateX(105%);
    transition: transform 0.22s ease-out;
  }
  .replay:not([data-layout="wide"]) .side.open {
    transform: none;
  }
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 5;
    background: #0006;
    border: 0;
    padding: 0;
  }
  .bar {
    background: var(--forest-panel);
    color: #fffaf0;
    box-shadow: inset 0 2px 0 #c79a4b;
    padding: 0.35rem max(0.6rem, env(safe-area-inset-right)) max(0.45rem, env(safe-area-inset-bottom)) max(0.6rem, env(safe-area-inset-left));
  }
  .controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.35rem 0.5rem;
  }
  .controls .icon {
    width: 44px;
    height: 40px;
    padding: 0;
    display: grid;
    place-items: center;
  }
  .controls .primary {
    background: var(--wax);
    border-color: #6a1d16;
    color: #fff;
  }
  .controls .ghost {
    color: #fffaf0;
    border-color: #fff5;
    min-width: 44px;
    min-height: 40px;
    padding: 0 0.5rem;
  }
  .controls .ghost:hover:not(:disabled) {
    background: #fff2;
  }
  .controls .ghost.on {
    background: #fff3;
    border-color: #fff;
  }
  .slider {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex: 1 1 12rem;
    min-width: 0;
  }
  .slider input[type="range"] {
    flex: 1;
    min-width: 6rem;
    accent-color: #e8c872;
  }
  .slider .round-label {
    font-size: 0.85rem;
    white-space: nowrap;
    opacity: 0.9;
  }
  .speeds {
    display: flex;
    gap: 0.2rem;
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  @media (max-width: 560px) {
    .slider .round-label {
      display: none;
    }
  }
</style>
