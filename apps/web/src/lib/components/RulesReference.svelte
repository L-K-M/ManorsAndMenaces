<script lang="ts">
  // The rules in brief (spec §52), as "How to play" shows them on the title
  // screen and from the game menu. Given the open game it speaks of that
  // game: the Menaces in play, its hand limit and whether it has cards.
  import { MENACES } from "@manors-menaces/content";
  import { BALANCE, menaceOfType } from "@manors-menaces/rules";
  import { t } from "../i18n.js";
  import type { GameSession } from "../game/session.svelte.js";
  import { settings } from "../stores/settings.svelte.js";
  import MenaceFigure from "./board/MenaceFigure.svelte";

  let { session = null }: { session?: GameSession | null } = $props();

  const PHASES = ["harvest", "main", "banner_assignment", "end"] as const;
  const COSTS = [
    ["action.build_route", "cost.route"],
    ["action.build_manor", "cost.manor"],
    ["action.upgrade", "cost.stronghold"],
    ["action.buy_card", "cost.card"],
    ["action.royal_writ", "cost.writ"],
    ["action.warden", "cost.warden"],
    ["action.trade", "help.market"],
  ] as const;

  const gs = $derived(session?.draft ?? null);
  /** The Menaces to describe: those of the open game, or all five. */
  const menaces = $derived(gs ? MENACES.filter((m) => menaceOfType(gs, m.type)) : MENACES);
  const handLimit = $derived(gs?.ruleset.handLimit ?? BALANCE.handLimit);
  const withCards = $derived(gs?.ruleset.enableCards ?? true);
  const market = $derived(gs?.ruleset.market ?? BALANCE.market);
</script>

<!-- The basics first, then what a player looks up mid-game. A wide dialog
     sets the two side by side, so neither has to be scrolled to. -->
<div class="reference">
  <section class="basics">
    <ol class="rules">
      {#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as n}<li>{t(`tutorial.${n}`)}</li>{/each}
    </ol>
    {#if withCards}<p>{t("ui.card_income_hint", { count: BALANCE.initialCards, rounds: BALANCE.cardDrawEveryRounds })}</p>{/if}
    <p>{t("ui.levy_rules", { round: BALANCE.crownLevy.proclaimByRound + 1, price: BALANCE.crownLevy.price, renown: BALANCE.crownLevy.renown, more: BALANCE.crownLevy.highGoalRenown, goal: BALANCE.crownLevy.highGoal })}</p>
  </section>

  <section class="details">
    <h3>{t("rules.turn_title")}</h3>
    <ol class="phases">
      {#each PHASES as p (p)}
        <li><b>{t(`phase.${p}`)}</b>{t(`rules.phase.${p}`, { limit: handLimit })}</li>
      {/each}
    </ol>

    <h3>{t("rules.menaces_title")}</h3>
    <ul class="menaces">
      {#each menaces as m (m.type)}
        <li>
          <svg viewBox="-30 -36 60 60" aria-hidden="true"><MenaceFigure type={m.type} animate={false} highContrast={settings.highContrast} /></svg>
          <p><b>{t(m.nameKey)}</b>: {t(m.rulesTextKey)}</p>
        </li>
      {/each}
    </ul>

    <h3>{t("ui.costs")}</h3>
    <ul class="costs">
      {#each COSTS.filter(([action]) => withCards || action !== "action.buy_card") as [action, cost] (action)}
        <li>{t(action)}: {t(cost, { give: market.give, receive: market.receive, limit: market.maxTradesPerTurn })}</li>
      {/each}
    </ul>
    <p class="limits">{t("rules.once_a_turn")}</p>
  </section>
</div>

<style>
  .reference {
    display: grid;
    gap: 0.6rem;
  }
  /* The dialog is 46 rem wide from about 50 rem viewports. */
  @media (min-width: 50rem) {
    .reference {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      align-items: start;
      column-gap: 1.8rem;
    }
  }
  h3 {
    margin: 0 0 0.35rem;
    font: 700 1.05rem/1.2 var(--font-display);
    color: #5a3e22;
  }
  h3:not(:first-child) {
    margin-top: 1rem;
  }
  p {
    margin: 0.6rem 0 0;
  }
  .rules li,
  .phases li {
    margin-bottom: 0.4rem;
  }
  .phases b {
    margin-right: 0.3rem;
  }
  .menaces {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    /* A figure beside each rule; two per row where there is room. */
    grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
    gap: 0.3rem 1.2rem;
  }
  .menaces li {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr);
    align-items: center;
    gap: 0.6rem;
  }
  .menaces svg {
    width: 44px;
    height: 44px;
    overflow: visible;
  }
  .menaces p {
    margin: 0;
    font-size: 0.92rem;
  }
  .costs {
    padding-left: 1.2rem;
    margin: 0;
  }
  .costs li {
    margin-bottom: 0.2rem;
  }
  .limits {
    font-size: 0.92rem;
  }
</style>
