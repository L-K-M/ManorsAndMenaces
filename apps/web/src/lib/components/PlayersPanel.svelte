<script lang="ts">
  import {
    BALANCE,
    RESOURCE_TYPES,
    cardDefIdOf,
    getHarvestPreview,
    getPlayerHoldings,
    getRenown,
    isCardUsableInRuleset,
    type CardDefId,
    type HarvestNote,
  } from "@manors-menaces/rules";
  import { t } from "../i18n.js";
  import { chargeDescription, chargeName } from "../game/charges.js";
  import { gainsText } from "../game/feed.js";
  import type { GameSession } from "../game/session.svelte.js";
  import { currentActor } from "../game/session.svelte.js";
  import { PLAYER_THEMES, emblemPath } from "../theme.js";
  import ResourceIcon from "./ResourceIcon.svelte";
  import ToolIcon from "./ToolIcon.svelte";
  import ResourcePurse from "./ResourcePurse.svelte";
  import { quipFor } from "../game/chatter.svelte.js";
  import { seatRival } from "../game/rivals.js";
  import QuipBubble from "./QuipBubble.svelte";
  import RivalPortrait from "./RivalPortrait.svelte";
  import CardViewer from "./CardViewer.svelte";
  import { ui } from "../stores/ui.svelte.js";
  import { animationScale } from "../stores/settings.svelte.js";

  let { session }: { session: GameSession } = $props();
  const gs = $derived(session.draft);
  const actor = $derived(currentActor(gs));
  const dur = $derived(animationScale());

  // Pin the viewer's card first only when one person watches this screen:
  // online play (each client has its own viewer) or a single human against
  // computers. In hot-seat the viewer changes at every hand-over and is null
  // behind the curtain, so pinning would shuffle the cards each turn and
  // "You" would mean somebody else.
  const singleViewer = $derived(
    session.transport.kind === "online" ||
    session.seats.filter((s) => s.kind === "human").length === 1
  );

  // Turn-order position per player, shown as a small number when the list is
  // pinned (the list order no longer shows turn order).
  const turnPosition = $derived.by(() => {
    const map = new Map<string, number>();
    gs.turnOrder.forEach((pid, i) => map.set(pid, i + 1));
    return map;
  });

  /** Notes that cost a rival part of their Harvest; a Druid's Blessing is a bonus, not a warning. */
  const LOSS_NOTES: ReadonlySet<HarvestNote> = new Set(["blocked_by_troll", "sick", "converted_by_witch", "taken_by_dragon"]);

  // The endgame omen (§19.13): once set-aside cards are shuffled into the
  // deck, everyone knows they are out there (in the deck or a hand) until
  // they reach the discard pile. Saves from before set-aside cards have no
  // `setAsideCardIds` and show nothing.
  const foretold = $derived.by(() => {
    if (!gs.ruleset.enableCards || gs.setAsideCardIds?.length !== 0) return [];
    return session.ctx.content.cards
      .filter((c) => c.setAside && isCardUsableInRuleset(c, gs.ruleset))
      .filter((c) => !gs.discardPile.some((id) => cardDefIdOf(id) === c.id))
      .map((c) => c.id);
  });

  // Before the omen, set-aside cards lie face up beside the deck (§19.13).
  const setAside = $derived(gs.ruleset.enableCards ? [...new Set((gs.setAsideCardIds ?? []).map(cardDefIdOf))] : []);

  // Cards on the table are public: any of them opens in the card viewer,
  // which touch screens can reach where a tooltip cannot.
  let viewing: CardDefId | null = $state(null);

  // The viewer's own card first, so "you" is always at the top of the panel.
  // Only when a single person watches; in hot-seat the list stays in turn order.
  const orderedPlayers = $derived.by(() => {
    const order = [...gs.turnOrder];
    const viewer = session.viewerId;
    if (singleViewer && viewer && order.includes(viewer)) {
      order.splice(order.indexOf(viewer), 1);
      order.unshift(viewer);
    }
    return order;
  });
</script>

<section class="players" aria-label={t("ui.players")} style="--dur: {dur}">
  {#each orderedPlayers as pid (pid)}
    {const p = $derived(gs.players[pid])}
    {const seat = $derived(session.seat(pid))}
    {const theme = $derived(PLAYER_THEMES[seat?.color ?? 0] ?? PLAYER_THEMES[0]!)}
    {const rival = $derived(seatRival(seat))}
    {const quip = $derived(quipFor(pid))}
    {const renown = $derived(getRenown(session.ctx, gs, pid))}
    {const isYou = $derived(singleViewer && pid === session.viewerId)}
    {const youLabel = $derived(t("ui.you"))}
    {const showYouTag = $derived(isYou && p?.displayName !== youLabel)}
    {#if p}
      {const manors = $derived(getPlayerHoldings(gs, pid).filter((h) => h.type === "manor").length)}
      {const strongholds = $derived(getPlayerHoldings(gs, pid).filter((h) => h.type === "stronghold").length)}
      <article class={["player", { active: actor === pid, you: isYou }]} aria-current={actor === pid ? "true" : undefined} data-player-target={pid} style="--pc: {theme.color}; --pl: {theme.light}">
        <header>
          {#if rival}<RivalPortrait portrait={rival.portrait} {theme} size={46} title={t("ui.rival_portrait", { name: t(rival.nameKey), title: t(rival.titleKey), motto: t(rival.mottoKey) })} />
          {:else}<svg width="22" height="22" viewBox="-11 -11 22 22" aria-hidden="true"><path d={emblemPath(theme.shape, 8)} fill={theme.color} stroke={theme.dark} stroke-width="1.5" /></svg>{/if}
          <div class="name-row">
            <strong>{p.displayName}</strong>
            {#if singleViewer}
              {const pos = $derived(turnPosition.get(pid) ?? 0)}
              <span class="turn-pos" role="img" aria-label={t("ui.turn_position", { n: pos })} title={t("ui.turn_position", { n: pos })}>{pos}</span>
            {/if}
          </div>
          {#if showYouTag}<span class="tag you-tag">{youLabel}</span>{/if}
          {#if seat?.kind === "ai"}<span class="tag">{t("ui.ai_seat", { level: t(`ui.${seat.aiLevel ?? "normal"}`) })}</span>{/if}
          {#if session.transport.kind === "online" && seat?.kind === "human"}
            <span class={["presence", { on: session.presence[pid] }]} title={session.presence[pid] ? t("ui.online") : t("ui.offline")}>
              {session.presence[pid] ? t("ui.online") : t("ui.offline")}
            </span>
          {/if}
          <button
            class="ghost renown"
            aria-haspopup="dialog"
            title={t("ui.renown_of_details", { name: p.displayName, renown, target: gs.ruleset.targetRenown })}
            aria-label={t("ui.renown_of_details", { name: p.displayName, renown, target: gs.ruleset.targetRenown })}
            onclick={() => (ui.renownOf = pid)}
          >
            <span class="crown" aria-hidden="true"><ToolIcon name="crown" size={15} /></span>{renown}<small>/{gs.ruleset.targetRenown}</small>
          </button>
        </header>
        <!-- Visual duplicate of the renown button above, which already announces
             "{name}: {renown} of {target} Renown" plus the details action. An
             accessible bar would read the Renown value twice. -->
        <div class="renown-bar" aria-hidden="true">
          <span style="width: {Math.min(100, (100 * renown) / gs.ruleset.targetRenown)}%"></span>
        </div>
        {#if quip}<div class="quip"><QuipBubble text={quip.text} {theme} /></div>{/if}
        <div class="res" aria-label={t("ui.resources")}>
          <ResourcePurse {session} playerId={pid} />
        </div>
        {#if pid !== session.viewerId}
          <!-- A rival's committed Banners are public: what their next Harvest brings. -->
          {const next = $derived(getHarvestPreview(session.ctx, gs, pid))}
          {const warnings = $derived(next.banners.flatMap((b) => b.notes.filter((n) => LOSS_NOTES.has(n)).map((n) => t(`harvest.${n}`))).join("; "))}
          {const items = $derived(next.total ? gainsText(next.totals) : t("ui.next_harvest_nothing"))}
          <div
            class="next"
            role="note"
            aria-label={warnings
              ? t("ui.next_harvest_warned", { name: p.displayName, items, warnings })
              : t("ui.next_harvest_of", { name: p.displayName, items })}
          >
            <span class="label" aria-hidden="true">{t("ui.next_harvest_short")}</span>
            {#each RESOURCE_TYPES.filter((r) => next.totals[r] > 0) as r}
              <span class="r" aria-hidden="true">+{next.totals[r]}<ResourceIcon resource={r} size={15} label={false} /></span>
            {:else}
              <span class="none" aria-hidden="true">—</span>
            {/each}
            {#if warnings}
              <span class="warn" title={warnings} aria-hidden="true">!</span>
            {/if}
          </div>
        {/if}
        <div class="meta">
          <span>{t(manors === 1 ? "ui.manors_count.one" : "ui.manors_count", { count: manors })}</span>
          <span>{t(strongholds === 1 ? "ui.strongholds_count.one" : "ui.strongholds_count", { count: strongholds })}</span>
          <span>{t(p.routeIds.length === 1 ? "ui.routes_count.one" : "ui.routes_count", { count: p.routeIds.length })}</span>
          {#if gs.ruleset.enableCards}<span>{t(p.hand.length === 1 ? "ui.cards_count.one" : "ui.cards_count", { count: p.hand.length })}</span>{/if}
        </div>
        {#if p.sealedCharge || p.revealedChargeIds?.length}
          <!-- Sealed Charges (§27A): that a Charge is held is public, not which; revealed ones are public. -->
          <div class="charges">
            {#if p.sealedCharge}
              {const title = $derived(t("players.sealed_title", { name: p.displayName, renown: BALANCE.sealedCharges.renown }))}
              <span class="sealed" {title} aria-label={title}><ToolIcon name="seal" size={13} />{t("players.sealed")} +{BALANCE.sealedCharges.renown}</span>
            {/if}
            {#each p.revealedChargeIds ?? [] as id (id)}
              {const text = $derived(t("players.charge", { name: p.displayName, charge: chargeName(id), description: chargeDescription(id) }))}
              <span class="revealed" title={text} aria-label={text}><ToolIcon name="seal" size={13} />{chargeName(id)}</span>
            {/each}
          </div>
        {/if}
        {#if p.charters?.length}
          <!-- Charters lie face up in front of their player (§18.1). -->
          <div class="charters">
            {#each p.charters as c (c)}
              {const id = $derived(cardDefIdOf(c))}
              <button
                class="charter"
                aria-haspopup="dialog"
                aria-label={t("players.charter", { name: p.displayName, card: t(`card.${id}.name`), rules: t(`card.${id}.rules`) })}
                onclick={() => (viewing = id)}
              >
                <ToolIcon name="writ" size={14} />
                {t(`card.${id}.name`)}
              </button>
            {/each}
          </div>
        {/if}
      </article>
    {/if}
  {/each}
  <!-- The set-aside card and the omen (§19.13) follow the cards: the wide
       side panel has barely room for a table, and the omen is news the feed
       and the Chronicle carry as well. The other layouts list them first. -->
  {#each setAside as id (id)}
    {const text = $derived(t("players.set_aside", { card: t(`card.${id}.name`) }))}
    <button class="aside" aria-haspopup="dialog" aria-label="{text} {t(`card.${id}.rules`)}" onclick={() => (viewing = id)}>
      <ToolIcon name="sparkle" size={12} />
      {text}
    </button>
  {/each}
  {#each foretold as id (id)}
    {const text = $derived(t("players.foretold", { card: t(`card.${id}.name`) }))}
    <button class="omen" aria-haspopup="dialog" aria-label="{text} {t(`card.${id}.rules`)}" onclick={() => (viewing = id)}>
      <ToolIcon name="sparkle" size={14} />
      {text}
    </button>
  {/each}
  {#if viewing}<CardViewer def={session.ctx.cardOf(viewing)} onclose={() => (viewing = null)} />{/if}
</section>

<style>
  .players {
    display: grid;
    gap: 0.7rem;
  }
  .player {
    border: 2px solid color-mix(in srgb, var(--pc) 40%, transparent);
    border-left: 6px solid var(--pc);
    border-radius: 13px;
    padding: 0.65rem 0.7rem;
    background: var(--paper-sheet);
    box-shadow: inset 0 1px 0 #fffdf3, 0 3px 7px #5a3e221c;
  }
  /* In the flow, so the rival's counts stay readable while it speaks. */
  .quip {
    display: grid;
    margin: 0.5rem 0 0.35rem;
  }
  .player.active {
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--pc) 55%, transparent);
    background: linear-gradient(110deg, color-mix(in srgb, var(--pl) 25%, var(--paper)), var(--paper));
  }
  header {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.1rem 0.55rem;
  }
  header :global(.portrait),
  header > svg {
    grid-column: 1;
    grid-row: 1 / span 2;
  }
  .name-row {
    grid-column: 2;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  .name-row strong {
    font-family: var(--font-display);
    font-size: 1.1rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .turn-pos {
    flex-shrink: 0;
    display: inline-grid;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 50%;
    background: #0001;
    border: 1px solid #8a765044;
    font-size: 0.68rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft, #5a4a32);
  }
  .tag {
    grid-column: 2;
    justify-self: start;
    font-size: 0.7rem;
    background: #0001;
    border-radius: 4px;
    padding: 0 0.3rem;
  }
  .you-tag {
    background: var(--accent);
    color: #fff;
    font-weight: 700;
  }
  .renown-bar {
    height: 6px;
    margin-top: 0.35rem;
    background: #0001;
    border-radius: 3px;
    overflow: hidden;
    border: 1px solid #8a765044;
  }
  .renown-bar span {
    display: block;
    height: 100%;
    background: var(--pc);
    border-radius: 3px;
    transition: width calc(var(--dur, 1) * 300ms);
  }
  .presence {
    grid-column: 2;
    font-size: 0.7rem;
    border-radius: 4px;
    padding: 0 0.3rem;
    background: #0001;
    opacity: 0.7;
  }
  .presence.on {
    background: #d8f0d2;
    opacity: 1;
  }
  .renown {
    grid-column: 3;
    grid-row: 1 / span 2;
    margin-left: auto;
    padding: 0.2rem 0.45rem;
    font-weight: 700;
    font-size: 1.1rem;
    white-space: nowrap;
  }
  .renown small {
    font-weight: 400;
    opacity: 0.6;
  }
  .crown {
    color: #b08500;
    margin-right: 0.15rem;
  }
  .res {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 0.7rem;
    margin-top: 0.5rem;
    padding: 0.35rem 0;
    border-top: 1px solid #b48e4930;
    font-variant-numeric: tabular-nums;
  }
  .next {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.5rem;
    margin-top: 0.25rem;
    font-size: 0.8rem;
    font-variant-numeric: tabular-nums;
  }
  .next .label {
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    opacity: 0.65;
  }
  .next .r {
    display: inline-flex;
    align-items: center;
    gap: 0.1rem;
    font-weight: 600;
  }
  .next .none {
    opacity: 0.5;
  }
  .warn {
    display: inline-grid;
    place-items: center;
    width: 1.05rem;
    height: 1.05rem;
    border-radius: 50%;
    background: #b6402e;
    color: #fff;
    font-weight: 800;
    font-size: 0.72rem;
    cursor: help;
  }
  /* The omen and the set-aside note are whole-line buttons that keep their
     note look; the dotted underline says they open. */
  .omen,
  .aside {
    display: flex;
    align-items: center;
    width: 100%;
    margin: 0;
    box-shadow: none;
    text-align: left;
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
  }
  .omen {
    padding: 0.35rem 0.55rem;
    border: none;
    border-left: 4px solid #8a2f1f;
    border-radius: 6px;
    background: color-mix(in srgb, #b6402e 12%, var(--paper));
    gap: 0.35rem;
    font-size: 0.85rem;
    font-weight: 600;
  }
  .omen:hover:not(:disabled) {
    background: color-mix(in srgb, #b6402e 20%, var(--paper));
  }
  .aside {
    padding: 0 0.2rem;
    border: none;
    background: none;
    gap: 0.3rem;
    font-size: 0.75rem;
    font-weight: 400;
    opacity: 0.75;
  }
  .aside:hover:not(:disabled) {
    background: none;
    opacity: 1;
  }
  .charters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-top: 0.3rem;
  }
  .charter {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.05rem 0.5rem;
    border: 1px solid #2d6a8f;
    border-radius: 6px;
    background: color-mix(in srgb, #2d6a8f 12%, var(--paper));
    box-shadow: none;
    color: #1f4c68;
    font-size: 0.8rem;
    font-weight: 600;
  }
  .charter:hover:not(:disabled) {
    background: color-mix(in srgb, #2d6a8f 20%, var(--paper));
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: 0.78rem;
    opacity: 0.75;
    margin-top: 0.2rem;
  }
  .charges {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-top: 0.3rem;
  }
  .sealed,
  .revealed {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.05rem 0.5rem;
    border: 1px solid #7a3b2e;
    border-radius: 6px;
    font-size: 0.8rem;
    font-weight: 600;
    color: #6a2e22;
  }
  .sealed {
    background: color-mix(in srgb, #7a3b2e 14%, var(--paper));
    cursor: help;
  }
  .revealed {
    border-style: dashed;
    background: var(--paper);
    cursor: help;
  }

  /* Rail and sheet panels slide over most of the screen and list the notes
     first, as before. */
  :global(.game:not([data-layout="wide"])) .players > .omen,
  :global(.game:not([data-layout="wide"])) .players > .aside {
    order: -1;
  }

  /* Wide layout: the side panel is only as tall as the board (about 460 px
     below the tabs at 900 px), so the cards are packed for a table to fit
     whole: three players at 900 px, four at 1080 px. Rail and sheet panels
     slide over most of the screen and keep the roomier cards. */
  :global(.game[data-layout="wide"]) .players {
    gap: 0.35rem;
  }
  /* The notes are as low as a line of text; as with the Renown button, the
     hit area of each reaches beyond, to a touch target's size. */
  :global(.game[data-layout="wide"]) .players > .omen,
  :global(.game[data-layout="wide"]) .players > .aside {
    position: relative;
    min-height: 32px;
    margin-top: 0.1rem;
  }
  :global(.game[data-layout="wide"]) .players > .omen::after,
  :global(.game[data-layout="wide"]) .players > .aside::after {
    content: "";
    position: absolute;
    inset: -6px 0;
  }
  :global(.game[data-layout="wide"]) .player {
    /* #163's meta row (manors/strongholds/routes/cards) added height; keep the
       tighter padding so a table still fits without scrolling. */
    padding: 0.35rem 0.7rem;
  }
  :global(.game[data-layout="wide"]) header :global(.portrait) {
    width: 38px;
    height: 38px;
  }
  /* The Renown button is as tall as the portrait rather than the 44 px a
     touch target wants; its hit area reaches past that, so a tablet keeps
     the target while the card loses the height. */
  :global(.game[data-layout="wide"]) .renown {
    position: relative;
    min-height: 38px;
  }
  :global(.game[data-layout="wide"]) .renown::after {
    content: "";
    position: absolute;
    inset: -4px -2px;
  }
  :global(.game[data-layout="wide"]) .quip {
    margin: 0.35rem 0 0.2rem;
  }
  :global(.game[data-layout="wide"]) .res {
    margin-top: 0.3rem;
    padding: 0.1rem 0;
  }
  :global(.game[data-layout="wide"]) .next {
    margin-top: 0.15rem;
  }
  :global(.game[data-layout="wide"]) .meta {
    margin-top: 0.1rem;
  }
</style>
