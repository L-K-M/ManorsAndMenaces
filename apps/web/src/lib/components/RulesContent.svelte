<script lang="ts">
  // The body of "How to play" (the title screen's rules dialog). Loaded as its
  // own chunk only when the dialog is opened (App.svelte), together with the
  // tutorial texts (i18n ensureLazyTexts), so the first view carries neither.
  import { BALANCE } from "@manors-menaces/rules";
  import { t } from "../i18n.js";
</script>

<ol class="rules">
  {#each [1, 2, 3, 4, 5, 6, 7, 8, 9] as n}<li>{t(`tutorial.${n}`)}</li>{/each}
</ol>
<p>{t("ui.card_income_hint", { count: BALANCE.initialCards, rounds: BALANCE.cardDrawEveryRounds })}</p>
<p>{t("ui.levy_rules", { round: BALANCE.crownLevy.proclaimByRound + 1, price: BALANCE.crownLevy.price, renown: BALANCE.crownLevy.renown, more: BALANCE.crownLevy.highGoalRenown, goal: BALANCE.crownLevy.highGoal })}</p>
<h3>{t("ui.costs")}</h3>
<ul>
  <li>{t("action.build_route")}: {t("cost.route")}</li>
  <li>{t("action.build_manor")}: {t("cost.manor")}</li>
  <li>{t("action.upgrade")}: {t("cost.stronghold")}</li>
  <li>{t("action.buy_card")}: {t("cost.card")}</li>
  <li>{t("action.royal_writ")}: {t("cost.writ")}</li>
  <li>{t("action.warden")}: {t("cost.warden")}</li>
  <li>{t("action.trade")}: {t("help.market", { give: BALANCE.market.give, receive: BALANCE.market.receive, limit: BALANCE.market.maxTradesPerTurn })}</li>
</ul>

<style>
  .rules li {
    margin-bottom: 0.4rem;
  }
</style>
