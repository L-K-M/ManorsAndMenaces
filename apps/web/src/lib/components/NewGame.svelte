<script lang="ts">
  import { untrack } from "svelte";
  import { innerWidth } from "svelte/reactivity/window";
  import { t } from "../i18n.js";
  import type { AiLevel, SeatConfig } from "@manors-menaces/protocol";
  import { BALANCE, CROWNS_VIRTUES, crownsVoiceRules, mvpRuleset, standardRuleset, type RulesetConfig } from "@manors-menaces/rules";
  import { PLAYER_THEMES, emblemPath } from "../theme.js";
  import { ISLANDS, RIVALS, rivalById } from "@manors-menaces/content";
  import { assignRivals, distinctRivals, freeRival, rivalName, rivalsTakenBy } from "../game/rivals.js";
  import RivalPicker from "./RivalPicker.svelte";
  import RivalPortrait from "./RivalPortrait.svelte";
  import type { BoardChoice, NewGameOptions } from "../game/session.svelte.js";
  import { rememberName, rememberedName } from "../game/playerName.js";
  import { rememberRenownGoal, rememberedRenownGoal, renownGoal, renownGoalHint } from "../game/renownGoal.js";
  import { rememberedSetup, rememberSetup } from "../game/newGameSetup.js";
  import { settings } from "../stores/settings.svelte.js";
  import { listText } from "../game/feed.js";
  import { virtueName } from "../game/log.js";

  let { onstart, onback }: { onstart: (opts: NewGameOptions) => void; onback: () => void } = $props();

  const NAMES = ["Alice", "Bertram", "Cordelia", "Dunstan"];
  // Your seat starts with the name you last played under.
  const yourName = rememberedName().slice(0, 20);
  const defaultName = (i: number): string => (i === 0 && yourName) || (NAMES[i] ?? "");
  // The last setup comes back: player count and island. The rules mode always
  // starts at Standard — it is a per-game choice, not a remembered one.
  const lastSetup = rememberedSetup();
  let count = $state(lastSetup.count);
  let mode: "standard" | "mvp" = $state("standard");
  let seed = $state("");
  /** An island id, or "" for any island. */
  let island = $state(lastSetup.island);
  // Quest expiry (§27.2) is part of the Standard rules; unchecking it keeps
  // every Quest on offer until claimed.
  let questExpiry = $state(true);
  let cardIncome = $state(true);
  // Sealed Charges (§27A): a secret goal for each player, off unless chosen.
  let sealedCharges = $state(false);
  // The Crown's Voice (§129.10): an experimental rule, offered in local games only.
  let crownsVoice = $state(false);
  // Core games have no Quests, so there the Voice speaks from the first round.
  const voiceHint = $derived.by(() =>
    t("ui.crowns_voice_hint", {
      start: t(`ui.crowns_voice_from.${mode === "mvp" ? "first_round" : BALANCE.crownsVoice.from}`),
      virtues: listText(CROWNS_VIRTUES.map(virtueName)),
      purse: BALANCE.crownsVoice.purse,
      max: BALANCE.crownsVoice.maxGainPerRound,
    }),
  );
  // The Renown to win (§7) follows the rules and player count until you pick
  // one; the goal you last picked comes back.
  let pickedGoal: number | null = $state(rememberedRenownGoal());
  const goal = $derived(renownGoal(mode, count, pickedGoal));
  // The Crown's Levy (§27.3) comes with the Standard rules; its Renown follows the goal.
  const levy = $derived(mode === "standard" ? standardRuleset(count, { targetRenown: goal.value }).crownLevy : undefined);
  // First-player compensation (§129.12): later seats get supplies with three
  // players, and a two-player Standard game plays its last round out.
  const seatRules = $derived.by(() => (mode === "mvp" ? mvpRuleset(count) : standardRuleset(count)));
  const KINDS = NAMES.map((_, i) => (i === 0 ? "human" : "ai") as "human" | "ai");
  // Start the line-up at a random rival so new games meet different faces.
  // Rivals whose name matches yours are skipped: the duplicate-name check
  // would otherwise disable Begin for a clash you never typed.
  const initialRivals = assignRivals(KINDS, Math.floor(Math.random() * RIVALS.length), yourName);
  let seats = $state(
    NAMES.map((_, i) => {
      const rival = rivalById(initialRivals[i]);
      return { name: rival ? rivalName(rival) : defaultName(i), kind: KINDS[i] ?? "ai", level: "normal" as AiLevel, rivalId: rival?.id };
    }),
  );

  // On a phone each computer seat collapses to one line (rival, level, a way
  // to change it) so the Begin button stays in reach. Tap to expand.
  let expandedSeats = $state<ReadonlySet<number>>(new Set());
  function toggleSeat(i: number) {
    const next = new Set(expandedSeats);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    expandedSeats = next;
  }

  // Narrow screens fold computer seats to one line. The expanded controls are
  // not rendered at all while folded (not just display:none) so their portrait
  // and inputs stay out of the DOM — duplicate portraits broke locator
  // strictness and hidden inputs made fill() wait for visibility.
  let isNarrow = $state(false);
  $effect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia("(max-width: 480px)");
    isNarrow = mq.matches;
    const onChange = (e: MediaQueryListEvent) => (isNarrow = e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  });
  /** Whether the full seat controls are rendered for seat i. */
  const seatExpanded = (i: number, kind: string) => kind !== "ai" || !isNarrow || expandedSeats.has(i);

  /** Rivals seated at the other AI seats in play; seats left out do not hold theirs. */
  function rivalsOtherThan(i: number): (string | undefined)[] {
    return rivalsTakenBy(seats, i, count);
  }
  // A seat brought back by raising the count may hold a rival picked since.
  $effect(() => {
    const ids = distinctRivals(seats, count);
    untrack(() => ids.forEach((id, i) => id !== seats[i]?.rivalId && setRival(i, id)));
  });
  /** A name nobody typed: blank, the seat's default, or its rival's name. */
  function isAutoName(i: number): boolean {
    const s = seats[i];
    const rival = rivalById(s?.rivalId);
    return !!s && (!s.name.trim() || s.name === defaultName(i) || (!!rival && s.name === rivalName(rival)));
  }
  function setRival(i: number, id: string | undefined) {
    const s = seats[i];
    if (!s) return;
    const auto = isAutoName(i);
    s.rivalId = id;
    const rival = rivalById(id);
    if (auto && rival) s.name = rivalName(rival);
  }
  function kindChanged(i: number) {
    const s = seats[i];
    if (!s) return;
    if (s.kind === "ai") {
      const others = rivalsOtherThan(i);
      setRival(i, s.rivalId && !others.includes(s.rivalId) ? s.rivalId : freeRival(others, i));
    } else if (isAutoName(i)) s.name = defaultName(i) || s.name;
  }

  function start() {
    const you = seats.slice(0, count).findIndex((s) => s.kind === "human");
    if (you >= 0 && !isAutoName(you)) rememberName(seats[you]?.name ?? "");
    if (pickedGoal !== null && goal.value === pickedGoal) rememberRenownGoal(pickedGoal);
    rememberSetup({ count, island });
    const chosen: SeatConfig[] = seats.slice(0, count).map((s, i) => ({
      playerId: `P${i + 1}`,
      displayName: s.name.trim() || `Player ${i + 1}`,
      kind: s.kind,
      ...(s.kind === "ai" ? { aiLevel: s.level, ...(s.rivalId ? { rivalId: s.rivalId } : {}) } : {}),
      color: i,
    }));
    const options = { targetRenown: goal.value, sealedCharges };
    const rules: RulesetConfig =
      mode === "mvp" ? mvpRuleset(count, options) : { ...standardRuleset(count, options), questExpiryRounds: questExpiry ? BALANCE.questExpiryRounds : 0, initialCards: cardIncome ? BALANCE.initialCards : 0, cardDrawEveryRounds: cardIncome ? BALANCE.cardDrawEveryRounds : 0 };
    const ruleset: RulesetConfig = crownsVoice ? { ...rules, crownsVoice: crownsVoiceRules() } : rules;
    const board: BoardChoice = island ? { kind: "drawn", islandId: island } : { kind: "drawn" };
    onstart({ seats: chosen, ruleset, board, ...(seed.trim() ? { seed: seed.trim() } : {}) });
  }

  // With no human seat the computers play the whole game; say so, but allow it
  // (a watchable demo, and the harness for the all-computer e2e tests).
  const humanCount = $derived(seats.slice(0, count).filter((s) => s.kind === "human").length);

  // Duplicate names make saves, the score strip and the Chronicle ambiguous:
  // mark them and block Begin until they differ. Names compare as they will
  // be shown — an empty field displays as "Player N" (start()), so an empty
  // first seat and a typed "Player 1" are duplicates too.
  const duplicateNames = $derived.by(() => {
    const seen = new Map<string, number[]>();
    seats.slice(0, count).forEach((s, i) => {
      const key = (s.name.trim() || `Player ${i + 1}`).toLowerCase();
      const list = seen.get(key) ?? [];
      list.push(i);
      seen.set(key, list);
    });
    return new Set([...seen.values()].filter((list) => list.length > 1).flat());
  });

  // The wide layout (see the styles) wants 72 rem of window at the normal
  // text size. A media query cannot know the Text size setting, which scales
  // every rem, so the window is measured here instead: at 150% the layout
  // waits for a window half as wide again, and a smaller one keeps the column.
  const WIDE_MIN_REM = 72;
  const BASE_FONT_PX = 16;
  const wide = $derived((innerWidth.current ?? 0) >= WIDE_MIN_REM * BASE_FONT_PX * settings.textScale);
</script>

<section class={["panel", { wide }]} style:--seats={count}>
  <h2>{t("ui.new_game")}</h2>
  <form onsubmit={(e) => (e.preventDefault(), start())}>
    <fieldset class="players">
      <legend>{t("ui.players")}</legend>
      <div class="count" role="radiogroup" aria-label={t("ui.number_of_players")}>
        {#each [2, 3, 4] as n}
          <label class={{ on: count === n }}><input type="radio" name="count" value={n} bind:group={count} /> {n}</label>
        {/each}
      </div>
      {#each seats.slice(0, count) as seat, i}
        {const theme = $derived(PLAYER_THEMES[i] ?? PLAYER_THEMES[0]!)}
        {const rival = $derived(seat.kind === "ai" ? rivalById(seat.rivalId) : undefined)}
        <fieldset class={["player-seat", { ai: seat.kind === "ai", expanded: expandedSeats.has(i) }]} style:--seat-color={theme.color}>
          <legend>
            <span class="seat-heading">
              <span aria-hidden="true">
                {#if rival}<RivalPortrait portrait={rival.portrait} {theme} size={34} />
                {:else}<svg width="34" height="26" viewBox="-17 -13 34 26"><path d={emblemPath(theme.shape, 9)} fill={theme.color} stroke={theme.dark} stroke-width="2" /></svg>{/if}
              </span>
              {t("ui.player_number", { n: i + 1 })}
            </span>
          </legend>
          {#if seat.kind === "ai" && isNarrow}
            <!-- On a phone the computer seat collapses to this one line; tap
                 to reach the name, difficulty and rival picker. The seat's
                 portrait stays in the legend above, so this row carries only
                 the name, level and chevron — never a second face, in the
                 picture or in the DOM. -->
            <button type="button" class="seat-toggle" onclick={() => toggleSeat(i)} aria-expanded={expandedSeats.has(i)} aria-label={t("ui.seat_details", { name: seat.name || t("ui.computer") })}>
              <span class="compact">
                <span class="compact-name">{seat.name || t("ui.computer")}</span>
                <span class="compact-level">{t(`ui.${seat.level}`)}</span>
                <span class="chevron" aria-hidden="true">{expandedSeats.has(i) ? "▾" : "▸"}</span>
              </span>
            </button>
          {/if}
          {#if seatExpanded(i, seat.kind)}
            <div class="seat">
              <input aria-label="Name of player {i + 1}" bind:value={seat.name} maxlength="20" aria-invalid={duplicateNames.has(i) || undefined} />
              <select aria-label="Player {i + 1} type" bind:value={seat.kind} onchange={() => kindChanged(i)}>
                <option value="human">{t("ui.human")}</option>
                <option value="ai">{t("ui.computer")}</option>
              </select>
              {#if seat.kind === "ai"}
                <select aria-label="Player {i + 1} difficulty" bind:value={seat.level}>
                  <option value="easy">{t("ui.easy")}</option>
                  <option value="normal">{t("ui.normal")}</option>
                  <option value="hard">{t("ui.hard")}</option>
                </select>
              {/if}
            </div>
            {#if seat.kind === "ai"}
              <RivalPicker rivalId={seat.rivalId} taken={rivalsOtherThan(i)} label={t("ui.rival_of_player", { n: i + 1 })} onpick={(id) => setRival(i, id)} />
            {/if}
          {/if}
        </fieldset>
      {/each}
    </fieldset>
    <fieldset class="island">
      <legend>{t("ui.island")}</legend>
      <select aria-label={t("ui.island")} bind:value={island}>
        <option value="">{t("ui.any_island")}</option>
        {#each ISLANDS as i (i.id)}<option value={i.id}>{i.name}</option>{/each}
      </select>
      <p class="hint">{t("ui.island_hint")}</p>
    </fieldset>
    <fieldset class="rules">
      <legend>{t("ui.rules")}</legend>
      <label class="rule"><input type="radio" name="mode" value="standard" bind:group={mode} /> <b>{t("ui.standard")}</b> {t("ui.cards_royal_quests_renown", { target: renownGoal("standard", count, pickedGoal).value })}</label>
      <label class="rule"><input type="radio" name="mode" value="mvp" bind:group={mode} /> <b>{t("ui.core")}</b> {t("ui.banners_building_and_the_toll", { target: renownGoal("mvp", count, pickedGoal).value })}</label>
      <label class="goal">
        {t("ui.renown_to_win")}
        <select bind:value={() => goal.value, (target) => (pickedGoal = target)} aria-describedby="goal-hint">
          {#each goal.choices as n (n)}<option value={n}>{n === goal.usual ? t("ui.renown_goal_usual", { target: n }) : n}</option>{/each}
        </select>
      </label>
      <p class="hint" id="goal-hint">{renownGoalHint(mode, count, goal.value)}</p>
      {#if levy}<p class="hint">{t("ui.levy_hint", { round: levy.proclaimByRound + 1, renown: levy.renown, price: levy.price })}</p>{/if}
      {#if seatRules.seatBonus}<p class="hint">{t("ui.seat_bonus_hint")}</p>{/if}
      {#if seatRules.equalTurns}<p class="hint">{t("ui.equal_turns_hint")}</p>{/if}
      {#if seatRules.setupDraftRotation}<p class="hint">{t("ui.draft_rotation_hint")}</p>{/if}
    </fieldset>
    <div class="footer">
      <details class="advanced">
        <summary>{t("ui.advanced")}</summary>
        <div class="advanced-body">
          <label>{t("ui.seed_for_reproducible_games")} <input bind:value={seed} placeholder={t("ui.random")} /></label>
          {#if mode === "standard"}
            <div class="option">
              <label class="check"><input type="checkbox" bind:checked={cardIncome} /> {t("ui.card_income_option")}</label>
              <p>{t("ui.card_income_hint", { count: BALANCE.initialCards, rounds: BALANCE.cardDrawEveryRounds })}</p>
            </div>
            <div class="option">
              <label class="check"><input type="checkbox" bind:checked={questExpiry} /> {t("ui.quest_expiry_option", { rounds: BALANCE.questExpiryRounds })}</label>
            </div>
          {/if}
          <div class="option">
            <label class="check"><input type="checkbox" bind:checked={sealedCharges} /> {t("ui.sealed_charges_option")}</label>
            <p>{t("ui.sealed_charges_hint", { renown: BALANCE.sealedCharges.renown })}</p>
          </div>
          <div class="option">
            <label class="check"><input type="checkbox" bind:checked={crownsVoice} /> {t("ui.crowns_voice_option")}</label>
            <p>{voiceHint}</p>
          </div>
        </div>
      </details>
      <div class="row">
        <button type="button" onclick={onback}>{t("ui.back")}</button>
        <button type="submit" class="primary" disabled={duplicateNames.size > 0} aria-describedby={[duplicateNames.size > 0 ? "duplicate-names-note" : null, humanCount === 0 ? "no-humans-note" : null].filter(Boolean).join(" ") || undefined}>{t("ui.begin")}</button>
      </div>
      {#if duplicateNames.size > 0}<p class="hint error" id="duplicate-names-note" role="alert">{t("ui.names_must_differ")}</p>{/if}
      {#if humanCount === 0}<p class="hint" id="no-humans-note">{t("ui.no_human_seats")}</p>{/if}
    </div>
  </form>
</section>

<style>
  .panel {
    background: var(--paper);
    border: 3px solid #8a7650;
    border-radius: 16px;
    padding: 1.2rem 1.4rem;
    width: min(34rem, 100%);
  }
  h2 {
    margin-top: 0;
    font: 700 1.6rem/1 var(--font-display);
  }
  fieldset {
    border: 1px solid #0002;
    border-radius: 10px;
    margin: 0 0 0.8rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.45rem;
    /* Fieldsets default to min-width: min-content, which pushed the form
       past the edge of small phones. */
    min-width: 0;
  }
  .count {
    display: flex;
    gap: 0.4rem;
  }
  .count label {
    display: grid;
    place-items: center;
    min-width: 44px;
    min-height: 44px;
    border: 2px solid #8a7650;
    border-radius: 8px;
    padding: 0.3rem 0.9rem;
    cursor: pointer;
  }
  .count label.on {
    background: var(--accent);
    color: #fff;
  }
  .count input {
    position: absolute;
    opacity: 0;
  }
  .players {
    gap: 0.85rem;
  }
  .player-seat {
    margin: 0;
    padding: 0.4rem 0.7rem 0.7rem;
    border: 1px solid var(--edge);
    border-inline-start: 4px solid var(--seat-color);
    background: var(--paper-sheet);
    gap: 0.55rem;
  }
  .player-seat legend {
    color: var(--ink);
    font-size: 0.95rem;
  }
  .seat-heading {
    display: flex;
    align-items: center;
    gap: 0.45rem;
  }
  .seat-heading > span {
    display: flex;
  }
  .seat {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    align-items: center;
  }
  .seat input {
    flex: 1 1 9rem;
    min-width: 0;
  }
  .seat select {
    flex: 1 1 6.5rem;
    min-width: 0;
  }
  @media (max-width: 480px) {
    .seat input {
      flex-basis: 100%;
    }
  }
  .rule {
    display: flex;
    gap: 0.4rem;
    align-items: baseline;
  }
  .goal {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    align-items: center;
    margin-top: 0.3rem;
  }
  .check {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    margin-top: 0.5rem;
  }
  .check input {
    min-height: 0;
    width: 1.1rem;
    height: 1.1rem;
    margin: 0;
    accent-color: var(--accent);
  }
  .row {
    display: flex;
    justify-content: space-between;
    margin-top: 0.8rem;
  }
  .hint {
    margin: 0.5rem 0 0;
    font-size: 0.85rem;
  }

  /* The collapse toggle is for phones only; wider screens always show the
     full seat controls. */
  .seat-toggle {
    display: none;
  }

  @media (max-width: 480px) {
    /* Computer seats collapse to one line: portrait, rival, level, chevron.
       Tap to expand the full controls. */
    .player-seat.ai .seat-toggle {
      display: block;
      width: 100%;
      margin: 0;
      padding: 0.35rem 0.5rem;
      border: 1px solid #0002;
      border-radius: 8px;
      background: #0001;
      box-shadow: none;
      text-align: left;
      cursor: pointer;
    }
    .player-seat.ai .seat-toggle .compact {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.1rem 0.45rem;
      min-width: 0;
    }
    /* The name matters most: it must not shrink while the level keeps its
       place, and it wraps to a second line rather than being cut off, so
       even the longest rival ("Emperor Mumble") stays readable in full at
       150% text on a 360px phone, where the row itself is only ~140px.
       The ellipsis remains only as a guard for one word wider than the row. */
    .player-seat.ai .seat-toggle .compact-name {
      flex: 0 0 auto;
      max-width: 100%;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: normal;
      font-weight: 600;
    }
    .player-seat.ai .seat-toggle .compact-level {
      flex: 0 0 auto;
      font-size: 0.78rem;
      opacity: 0.75;
    }
    .player-seat.ai .seat-toggle .chevron {
      flex: 0 0 auto;
      font-size: 0.9rem;
      opacity: 0.6;
    }
    /* Collapsed seats render only the toggle (the full controls are not in
       the DOM — see seatExpanded); expanded seats show them below. */
    .player-seat.ai:not(.expanded) .seat,
    .player-seat.ai:not(.expanded) :global(.picker) {
      display: none;
    }

    /* Keep Begin in reach: pin the button row to the bottom of the scroll
       container so it stays visible however long the form grows. */
    .row {
      position: sticky;
      bottom: 0;
      margin: 0.8rem -1.4rem -1.2rem;
      padding: 0.6rem 1.4rem;
      background: var(--paper);
      border-top: 1px solid #0002;
      z-index: 1;
    }
    /* The sticky row overlays the scrollport bottom; without extra space
       after it, the last content (the Advanced disclosure) can never scroll
       clear of the buttons. This spacer provides that room. */
    form::after {
      content: "";
      display: block;
      height: 3.5rem;
    }
  }
  .hint.error {
    color: #a3190c;
    font-weight: 600;
  }
  .seat input[aria-invalid="true"] {
    border-color: #a3190c;
    box-shadow: 0 0 0 2px #a3190c33;
  }

  .hint.error {
    color: #a3190c;
    font-weight: 600;
  }
  .seat input[aria-invalid="true"] {
    border-color: #a3190c;
    box-shadow: 0 0 0 2px #a3190c33;
  }

  /* Wide screens: everything on one panel that fits the screen. The players
       sit in a row, the Island beside the Rules, and Advanced shares a sticky
       footer with Back and Begin. Should the form still outgrow the screen
       (Advanced open on a short one), the panel scrolls inside the viewport and
       the footer stays put, so Begin is always in sight. Narrow screens keep
       the single column above. The script sets `wide` once the window has room
       for it at the current Text size. */
  .panel.wide {
    width: min(70rem, 100%);
    max-height: calc(100dvh - 2rem);
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
    /* The footer carries the bottom padding, so that it covers the panel to
       its edge when form content scrolls beneath it. */
    padding-bottom: 0;
  }
  .wide form {
    flex: 1 0 auto;
    display: grid;
    grid-template-columns: 16rem minmax(0, 1fr);
    gap: 0.8rem;
    align-items: start;
  }
  .wide form > * {
    margin: 0;
  }
  .wide .players {
    grid-column: 1 / -1;
    /* A track for every seat, so that none falls into an implicit column
       beyond the fieldset; each track is at most 22 rem wide. */
    grid-template-columns: repeat(var(--seats), minmax(0, 22rem));
    justify-content: start;
  }
  /* The player count takes a row of its own, above the seats. */
  .wide .count {
    grid-row: 1;
    grid-column: 1;
  }
  .wide .player-seat {
    grid-row: 2;
    align-content: start;
  }
  /* A seat's controls stack for its narrow card: the name, then its kind
       and difficulty side by side. */
  .wide .seat {
    display: grid;
    /* "Computer" is the longer of the two; it gets the roomier cell. */
    grid-template-columns: 1.15fr 1fr;
  }
  .wide .seat input,
  .wide .seat > select:last-child:nth-child(2) {
    grid-column: 1 / -1;
  }
  .wide .seat select {
    width: 100%;
  }
  /* A rival's full title need not fit the card: end it with an ellipsis.
       (Only that select: on a narrower one an ellipsis would cut short a
       word that otherwise runs up to its arrow, whole.) */
  .wide .player-seat :global(.picker select) {
    text-overflow: ellipsis;
  }
  .wide .island {
    grid-column: 1;
  }
  .wide .rules {
    grid-column: 2;
    grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
    column-gap: 0.6rem;
  }
  /* The two rule sets sit side by side; the goal and its notes span both. */
  .wide .rules > :not(.rule) {
    grid-column: 1 / -1;
  }
  .wide .rules > .hint + .hint {
    margin-top: 0.2rem;
  }
  .wide .footer {
    grid-column: 1 / -1;
    position: sticky;
    bottom: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.3rem 0.8rem;
    /* Over the panel's side padding, so scrolled form content passes
       beneath it and out of sight. */
    margin: 0.2rem -1.4rem 0;
    padding: 0.3rem 1.4rem 1.2rem;
    background: var(--paper);
    box-shadow: 0 -10px 10px -8px #3b30235c;
  }
  .wide .advanced {
    grid-column: 1;
    min-width: 0;
  }
  /* Opened, the options take the whole footer width above the buttons. */
  .wide .advanced[open] {
    grid-column: 1 / -1;
  }
  .wide .row {
    grid-column: 2;
    margin: 0;
    /* Side by side here rather than at the two ends of the form: a gap
       between Back and Begin, as between the footer's other cells. */
    gap: 0.8rem;
  }
  .wide .advanced-body {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(17rem, 1fr));
    gap: 0.3rem 1.4rem;
    margin: 0.6rem 0 0.4rem;
  }
  /* Notes under the buttons (no human seat, and any a later change adds
     inside the footer) span both cells. */
  .wide .footer > :not(.advanced):not(.row) {
    grid-column: 1 / -1;
  }
</style>
