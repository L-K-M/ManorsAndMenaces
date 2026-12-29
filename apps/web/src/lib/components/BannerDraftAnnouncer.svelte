<script lang="ts">
  // Banner draft preview announcements (spec §52, §54). The main Announcer
  // speaks harvest *results* and other players' actions; it says nothing
  // about the preview. A player who cannot see the screen moves a Banner and
  // would hear nothing about what that choice brings — the central decision
  // of the game. This component speaks only what changed, once, after the
  // choice has settled (debounced), so three quick moves produce one line.
  import { untrack } from "svelte";
  import { getHarvestPreview } from "@manors-menaces/rules";
  import { t } from "../i18n.js";
  import { regionName } from "../game/log.js";
  import { gainsText } from "../game/feed.js";
  import type { GameSession } from "../game/session.svelte.js";
  import { ui } from "../stores/ui.svelte.js";

  let { session }: { session: GameSession } = $props();

  /** How long the draft must be still before the change is spoken. */
  const SETTLE_MS = 800;
  /** Lines kept in the DOM; only additions are announced. */
  const KEPT_LINES = 3;

  let lines: { id: number; text: string }[] = $state([]);
  let nextLineId = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let prevDraft: Record<string, string | null> = untrack(() => ({ ...ui.bannerDraft }));

  const playerId = $derived(session.localActor ?? session.viewerId);

  $effect(() => {
    const pid = playerId;
    if (!pid) return;
    const draft = { ...ui.bannerDraft };
    if (JSON.stringify(draft) === JSON.stringify(prevDraft)) return;

    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      // Detect both changed/added keys and removed keys (Reset clears the
      // whole draft; a key present in prevDraft but absent from draft is a
      // removal that must be announced).
      const changed = Object.keys(draft).filter((b) => prevDraft[b] !== draft[b]);
      const removed = Object.keys(prevDraft).filter((b) => !(b in draft));
      prevDraft = draft;
      if (!changed.length && !removed.length) return;

      const preview = getHarvestPreview(session.ctx, session.draft, pid, draft);
      const parts: string[] = [];

      // When the entire draft was cleared (Reset), say so once instead of
      // listing every removed Banner individually. The preview is computed
      // from the empty draft, which falls back to the game-state Banner
      // positions — so the restored harvest totals are the real ones, not
      // hardcoded "nothing".
      if (removed.length > 0 && changed.length === 0 && Object.keys(draft).length === 0) {
        parts.push(t("sr.banner_draft_cleared"));
        const totalsText = gainsText(preview.totals);
        parts.push(totalsText ? t("sr.next_harvest", { totals: totalsText }) : t("sr.next_harvest_none"));
        const text = parts.join(" ");
        lines = [...untrack(() => lines), { id: nextLineId++, text }].slice(-KEPT_LINES);
        return;
      }

      for (const bannerId of changed) {
        const regionId = draft[bannerId];
        if (!regionId) {
          parts.push(t("sr.banner_home"));
          continue;
        }
        const harvest = preview.banners.find((b) => b.bannerId === bannerId);
        const region = regionName(session.map, regionId);
        if (harvest && harvest.notes.length > 0) {
          parts.push(t("sr.banner_placed_noted", { region, note: t(`harvest.${harvest.notes[0]}`) }));
        } else if (harvest && harvest.produced) {
          parts.push(t("sr.banner_placed", { region, amount: harvest.amount, resource: t(`resource.${harvest.produced}`) }));
        } else {
          parts.push(region);
        }
      }

      const totalsText = gainsText(preview.totals);
      parts.push(totalsText ? t("sr.next_harvest", { totals: totalsText }) : t("sr.next_harvest_none"));

      const text = parts.join(" ");
      lines = [...untrack(() => lines), { id: nextLineId++, text }].slice(-KEPT_LINES);
    }, SETTLE_MS);

    return () => {
      if (timer) clearTimeout(timer);
    };
  });
</script>

<div class="sr-only" role="status" aria-live="polite" aria-relevant="additions" aria-label={t("ui.announcements")}>
  {#each lines as line (line.id)}<p>{line.text}</p>{/each}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
</style>
