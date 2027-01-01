<script lang="ts">
  // Why a tap did nothing (interaction.ts showBlocked): a Banner with nowhere
  // to go, a card that can't be played now, a build where none may stand, an
  // unavailable tool or Undo. `fix` offers the way there (the Market).
  import { t } from "../i18n.js";
  import { ACTION_LABEL, tradeToAfford } from "../game/interaction.js";
  import { ui } from "../stores/ui.svelte.js";
  import Modal from "./Modal.svelte";

  function close() {
    ui.dialog = null;
    ui.blocked = null;
  }

  function takeFix() {
    const fix = ui.blocked?.fix;
    close();
    if (fix) tradeToAfford(fix);
  }
</script>

{#if ui.dialog === "blocked" && ui.blocked}
  <Modal title={ui.blocked.title} onclose={close}>
    <p>{ui.blocked.text}</p>
    <div class="end">
      {#if ui.blocked.fix}
        {const fix = $derived(ui.blocked.fix)}
        <button onclick={(e) => e.detail <= 1 && takeFix()}>{t("action.trade_to_afford_help", { action: t(ACTION_LABEL[fix]) })}</button>
      {/if}
      <button class="primary" data-autofocus onclick={(e) => e.detail <= 1 && close()}>{t("blocked.ok")}</button>
    </div>
  </Modal>
{/if}

<style>
  p {
    margin: 0 0 0.9rem;
  }
  .end {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .end button {
    min-width: 6rem;
  }
</style>
