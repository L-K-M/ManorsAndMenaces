<script lang="ts">
  // Temporary feedback layered over the board. Permanent counters live in the dock.
  import type { FeedbackController } from "../game/feedback.svelte.js";
  import type { GameSession } from "../game/session.svelte.js";
  import ActionFeed from "./ActionFeed.svelte";
  import BoardFx from "./BoardFx.svelte";
  import HarvestFlights from "./HarvestFlights.svelte";

  let { session, feedback }: { session: GameSession; feedback: FeedbackController } = $props();

  $effect(() => {
    feedback.controlChanged(session.localActor);
  });
  let curtainWasUp = false;
  $effect(() => {
    const up = session.curtainFor !== null;
    if (curtainWasUp && !up) feedback.revealed();
    curtainWasUp = up;
  });
</script>

<BoardFx {session} {feedback} />
<ActionFeed {session} {feedback} />
<HarvestFlights {feedback} />
