# Storybook visual refresh

Last updated: 2026-09-29. The Dowager illustration and asset audit complete; local checks pass.

## User request and scope

The user loves the generated manor-and-troll icon and asked for the existing
game artwork and interface to feel similarly fun, warm and polished. They
initially requested local changes without commits or pull requests for this
refresh. They subsequently asked for more varied gender/species roles, including
a woman knight and a goblin emperor, and for this document to stay up to date.

The original icon is saved at
`media-sources/manors-and-menaces-icon-concept.png`. Its earlier storage-only
PR #35 was merged before this refresh. The user later authorized committing
and pushing the first passes to `codex/save-icon-concept`. That work is now
merged into main at `4edc1cb`. The second-wave card pass is on
`codex/second-wave-card-art`, following the replacement AGENTS.md review and
merge workflow. The historical checkpoints below record earlier end states.

## Design goals and decisions

- Match the icon's storybook ink outlines, warm cream stone, terracotta roofs,
  moss greens, brass accents and expressive, mischievous faces.
- Keep the board readable. Retain its geography, label placement, ownership
  colours, heraldic shapes, legal-action highlights and camera behavior.
- Use painted portraits where faces benefit from detail. Keep terrain, pieces,
  resource tokens and card symbols in SVG so they stay crisp when zoomed.
- Make the title screen, header, player cards, resource tokens and hand feel
  like parts of the same game. Keep texture subtle behind text.
- Preserve reduced motion, high contrast, mobile layouts, offline asset loading
  and existing save compatibility. This is a visual refresh, not a rules change.
- Emperor Mumble is a goblin ruler. Dame Brash is a human woman knight with
  dark brown skin and practical armour. Their existing ids (`lord_mumble`,
  `sir_brash`) stay stable for saved games.

## Implemented locally

- Six generated rival portraits, saved as originals in `media-sources/storybook/`.
  Exact built-in image-generation prompts are in `prompts.json` there.
- `tools/generate-game-art.mjs` derives 256px runtime portraits and 640px title
  artwork in `apps/web/public/art/`. App icons use the newer upstream
  `media-sources/icon.png` and `icon.json` pipeline independently.
- Painted portraits with player-colour rings and heraldic badges. High contrast
  retains the vector portraits. Larger portraits on player cards.
- Updated character names, goblin vector fallback and tutorial rival. Legacy
  name lookup keeps older saves without rival ids recognizable.
- Icon artwork on the title screen and game header; responsive title layout.
- Forest-green header, warmer paper panels and raised buttons; softened paper
  grain. Player headers now use a grid so long names do not strand the score.
- Warmer terrain palette, soft region shading, quieter teal water, sunlit
  borders and richer forest highlights.
- Shaded holdings with masonry details and roof seams; more expressive troll
  miniature with larger eyes, ivory horns and a grin.
- Resource coin rims, illustrated card-type emblems and branded card backs.
- The newer upstream PNG favicon, native and PWA icons are retained unchanged.
- New-game form grid constrained to its available width, so the longer emperor
  title does not push controls beyond a small phone's edge.
- Second pass: more expressive dragon, witch and tinkers; a purple hood,
  lantern details and grin for the highwayman; brass gears and clearer eyes.
- Quest cards now share the parchment, ink borders and display typography.
  Their expiry indicator uses a consistent SVG hourglass instead of emoji.
- Victory standings use the same rival portraits as the rest of the game.
  Dame Brash's vector fallback now retains her brown skin and dark hair.

## Validation and current checkpoint

- The dev server runs at `http://127.0.0.1:5173/`.
- Visually inspected the title screen at phone and desktop sizes and a live
  three-player board with Dame Brash and Emperor Mumble.
- Initial typecheck caught the `charter` card type missing from the new card
  art component; fixed by using the rules package's `CardType`.
- Added legacy/current rival-name coverage to the existing rival tests.
- Typecheck and lint passed. All 383 tests across 40 test files passed.
- Asset URLs respect Vite's relative base for installations below a URL subpath.
- All six selected portraits have been inspected. Emperor Mumble's spectacles
  caused duplicated eyes in the generated art; removing them produced the clean
  final portrait. Its correction prompt is in `storybook/emperor-edit.txt`.
- Platform icon generation completed, including Android resource copies.
  Visually inspected the standard and maskable PWA icons.
- Installed the missing Playwright Chromium executable. The first running
  browser suite passed 46/52 cases and exposed a small-phone form overflow.
  Fixed the grid's implicit minimum column width. A new portrait test expected
  a production-style relative URL from the dev server; corrected its assertion.
  A turn-flow test was interrupted by a live reload while editing. All affected
  suites passed on the final rerun of the first pass.
- Regenerated the runtime emperor portrait after its final correction. Inspected
  the player-card grid, softened paper grain and long title-menu save label in
  the live desktop preview. Confirmed the small-phone form no longer overflows.
- First-pass `pnpm check` passed: typecheck with zero warnings, lint, 383 tests in
  40 files, deterministic map validation, production web/server builds and
  the server smoke test. Map validation still reports its existing advisory
  warnings about two coastal trading posts and one single-site region.
- Confirmed built CSS rewrites the card-back image URL relative to its asset
  folder, so it supports subpath installations alongside the portrait URLs.
- Reviewed the code diff and asset sizes. Original portraits total about 15 MB;
  all runtime art totals about 1.8 MB.
- The browser's temporary viewport override has been cleared and the preview
  is open on the refreshed board. `AGENTS.md` now points to this document and
  asks future visual work to keep it current.
- All 52 selected browser cases passed on first-pass code (look, layout, board art,
  rivals, turn flow and offline behavior), including desktop/phone portrait
  loading, high contrast, full hands, touch previews and small-screen layouts.
- `git diff --check` passed. Native desktop/mobile executables have not been
  built or launched in this visual-refresh pass; their icon assets were
  regenerated using the existing pipeline.

## Second-pass checkpoint

- Fetched and fast-forwarded the current branch to `15640a5`. Preserved the
  first pass in stash `6b1af0e8c36e1b70b450cc5a129756a6976da438` before updating.
  All game UI, portrait sources, prompts and runtime assets were restored.
  The old local icon variants were superseded by the newer merged icon work;
  their backup remains in that stash. Do not blindly apply the stash, since it
  would reintroduce obsolete icon files and overwrite later refinements.
- The game-art generator no longer creates an SVG app-icon wrapper. Its job is
  now solely deriving runtime game art. Native/web icon generators stay as
  upstream implemented them.
- Visually inspected all five menace miniatures at 48, 96 and 160px and the
  vector portrait row in a temporary review page. Removed that page afterward.
- The first second-pass check encountered the temporary review page's English
  labels in the localization test. That page is removed; final checks rerun
  without it. No product localization exemption was added.
- Final `pnpm check` passed on the updated project: typecheck, lint, all 395
  tests in 41 files, map validation, production builds and server smoke test.
- All 47 affected browser cases passed: board art, game flow including victory,
  look and responsive layout. The earlier pass additionally covered offline
  behavior and rival/turn-flow suites. No CI run or native build was performed.
- Inspected quest cards in the live narrow-screen panel. Confirmed the revised
  game-art generator renders all seven runtime assets without recreating the
  obsolete SVG icon master. `git diff --check` passed.

## Earlier desktop pass and follow-up guidance

### Desktop screenshot follow-up

The user supplied two screenshots from the installed desktop app, showing the
older vector portraits, brown header and title screen. Inspection confirmed
the running process is `/Applications/Manors & Menaces.app/Contents/MacOS/manors-menaces`
using `tauri://localhost`. It does not consume the browser dev server's updates.

- Added a small illustrated fan of cards to the empty hand, with its existing
  buying-cost guidance. Preserve fixed dock geometry so drawing cards or
  changing phase does not resize the board.
- Building a local release `.app` with `pnpm tauri build --bundles app` to verify
  the refresh in the actual desktop WebView. Do not replace `/Applications`
  as part of this inspection; open the built copy from the project.
- Confirmed the empty-hand treatment visually at 1400x900. All 28 layout/look
  browser tests passed, including large text and full hands; typecheck and lint
  passed.
- Saved the running installed game's Grum/Madame Quill/Alice session through
  its Save button before switching builds; the UI confirmed "Saved."
- The macOS release build succeeded. Opened
  `src-tauri/target/release/bundle/macos/Manors & Menaces.app` through the native
  app controls after closing the older installed copy. The installed
  `/Applications` bundle was not replaced.
- Verified the new native title artwork and loaded the original save: Grum and
  Madame Quill still each have one Manor and Route, Alice is still placing her
  first Manor. Inspected the painted portraits, green header, updated board,
  gold legal-site highlights and illustrated empty-hand panel in WebKit.
- Leave the local built app open for the user. To see this version later,
  reopen that project bundle; the older `/Applications` copy remains older.

At this earlier milestone both visual passes and their relevant checks were
complete, with changes still local. Later passes below record commits and
pushes after the user authorized them. Original preview at
`http://127.0.0.1:5173/`; restart the dev server if the session has ended.

Future work should begin with the user's visual feedback. macOS packaging and
the native screen have now been checked; mobile devices remain unverified.
If changing the artwork again,
keep the original paintings and prompts, regenerate their runtime derivatives,
and rerun the checks affected by those changes. Update this document after each
substantial milestone, especially before pausing or ending a session.

## Resuming and tooling

Read this document, `AGENTS.md`, and the working-tree diff first. Preserve all
local changes. The default shell selects obsolete Node 20; use:

```sh
export PATH=/Users/lmathis/.nvm/versions/node/v22.23.3/bin:$PATH
pnpm dev --host 127.0.0.1
```

Regenerate game artwork with `node tools/generate-game-art.mjs`, native icons
with `pnpm tauri icon media-sources/icon.json -o src-tauri/icons`, and web icons
with `node tools/generate-pwa-icons.mjs`. The current native icon generator
writes Android launchers directly to the Android project's resource directory.

No agents were delegated. No changes from this visual refresh have been
committed or pushed. Keep this document factual: record design rationale,
observable results and next actions, rather than assuming an unfinished check
succeeded.

## Island geography follow-up

The user dislikes the oval, potato-like silhouette. The old generator only
perturbed an ellipse by 7.5%, 4.5% and 2.5% sine waves. Its coastline occupied
98.4% of its convex hull, leaving almost no meaningful bays.

- Keep the original layout envelope and seeded gameplay generation stable;
  apply a separate deterministic geography deformation at emission. Shape
  shared region vertices and sites together, then recalculate label centroids.
- Add broad asymmetric land masses, deep northern and southeastern bays,
  smaller western/eastern inlets and rocky coves. This is illustrated geography,
  not a geological simulation. Preserve one connected, playable island.
- Regression first: the substantial-bays test failed on the original map.
  A fingerprint records all non-geometric map data, including stable identities,
  adjacency, resource assignments, landmarks and menace starts, to protect saves.
- Additional tests check simple polygons, tiled area, labels within regions,
  sites on land and complete routes on land. These pass on the current draft.
- Final tuning moved the southeastern bay eastward to retain a usable
  Cinderholm peninsula. Limited inward deformation to keep the radial mapping
  monotone for other seeds. The fixed published map stays 24 Regions, 36 Sites,
  43 Routes, with exactly the same non-geometric data.
- Small coastal Regions now get a bounded second chance to place two terrain
  motifs outside their random clusters, without reducing any clearance.
- Maximum zoom-out is 15% beyond the home view (previously 30%); the camera's
  existing tests initially caught excessive sea at the extremes after adding
  deeper bays. Home framing and maximum zoom-in are unchanged.
- Browser inspection at 1400x900 confirmed the new silhouette and readable
  region labels. All 44 applicable board-art, camera, layout and gameplay
  browser tests passed, including phone touch tests; two desktop instances of
  phone-only tests were intentionally skipped.
- The first full check hit an unrelated five-second build-script test timeout
  while browser tests ran concurrently (398 other tests passed). A fresh full
  check passed with less contention: all 399 tests in 42 files, typecheck,
  lint, deterministic map validation, production builds and server smoke test.
  The existing three map-balance warnings are unchanged.
- The macOS release rebuild succeeded. Relaunched the local project bundle
  and opened the user's current Grum/Madame Quill/Alice save. Verified the
  indented coastline, terrain, names, holdings and legal-site highlights in
  the native WebView. Each player now has one Manor and one Route in the
  user's saved setup; no game commands were issued during this inspection.
- Both the browser preview and local native app have the new island. The
  native game is left open. The installed `/Applications` copy remains
  untouched; reopen the project bundle to use this local build. All changes
  remain uncommitted, as requested. Island follow-up is complete.
- Logs for this pass: `/tmp/mm-island-check.log`, `/tmp/mm-island-e2e.log`,
  `/tmp/mm-island-desktop.log`. Temporary logs may not survive a later cleanup;
  the verification outcomes above are the durable record.

## Painted board miniatures follow-up

The user's cropped Sheaf Hollow screenshot showed the remaining flat vector
creatures, small buildings and dense field lines. This pass targets those
on-board details rather than changing game rules or map connections.

- Created five transparent painted miniatures using the built-in imagegen tool
  with the original manor/troll icon as style reference. Originals and exact
  prompts are in `media-sources/storybook/menaces/`; the existing art generator
  derives five 256px runtime PNGs in `apps/web/public/art/menaces/` (about 552KB
  total). The full art pipeline now derives 12 runtime images.
- The cast includes a copper dragon, moss-green toll troll, brown-skinned
  highwaywoman, elderly brown-skinned bog witch, and a female/male pair of
  goblin mechanics. Keep existing menace IDs for saves and rules.
- MenaceFigure uses the painted art within its existing board footprint;
  vector figures remain for high contrast or a failed image load. Idle motion
  continues to obey animation settings and the system's reduced-motion setting.
- Identified a real washout cause: targeting a build site faded all unavailable
  creatures and buildings to 50% opacity. Their art now stays fully colored;
  unavailable empty-site dots, routes and banners still dim, and pointer and
  keyboard targeting restrictions remain unchanged. The new regression test
  failed at opacity 0.5 before the fix and now passes at opacity 1.
- Landmarks gained warm stone and roof shading, masonry, lit window accents,
  gate bars, ivy, runes and steps. Grain motifs have fuller tied sheaves and
  softer haystacks; field rows are more widely spaced, thinner and lighter.
- Inspected the actual board at 1400x900 and at two closer zoom steps. All
  22 board-art/look browser cases passed, including transparent alpha for all
  five sprites, high-contrast and network-failure vector fallbacks, highlighted
  routes over busy art and reduced motion. The 16 terrain/island unit tests,
  typecheck and lint also passed before the last test-only additions.
- Updated the visible menace name to Highwaywoman; internal `highwayman`
  identity stays stable. Final typecheck, lint, production web/server builds
  and server smoke test passed. Desktop packaging also succeeded.
- Sources were generated with the built-in image tool, not the API/CLI
  fallback. No external image dependencies were added. Runtime alpha was
  verified by decoding all five sprites and checking transparent corners.
- Saved the native session (the UI confirmed "Saved."), relaunched the local
  built `.app`, and continued the original Grum/Madame Quill/Alice save.
  Confirmed the painted dragon/troll, full-color holdings, shaded landmarks
  and quieter fields in the native WebView. The saved setup still has one
  Manor and one Route for each player; no gameplay commands were issued.
- Native and browser previews are left open; temporary browser viewport/zoom
  overrides were cleared. No installed app replacement, commit, push or PR.
  This miniature pass is complete. Logs are `/tmp/mm-miniature-e2e.log`,
  `/tmp/mm-miniature-unit.log`, `/tmp/mm-miniature-typecheck.log`,
  `/tmp/mm-miniature-lint.log`, `/tmp/mm-miniature-build.log` and
  `/tmp/mm-miniature-desktop.log`.
- Further visual feedback can guide the next pass. The remaining scenery,
  landmarks and holdings intentionally retain editable SVG construction;
  this pass replaces all five menace figures with painted art.

## Title scenery follow-up

The latest screenshot exposed the title composition's remaining mismatch:
flat firs, primary-color cottages, dotted roads and rectangular fields beneath
the painted manor. Replace the entire old vector title vignette with a quiet
storybook coastal painting in the icon's palette and texture. Keep the manor
and parchment menu as the foreground focus. Use natural coves and layered
headlands instead of another oval island. The game board is unchanged here.

The new backdrop must cover wide and portrait screens without distortion,
keep every menu action readable, remain usable if its image fails, and respect
high contrast and reduced motion. Only subtle foreground motes should animate;
the landscape itself stays still. Save the original and exact prompt under
`media-sources/storybook/`, with compressed runtime copies under web `art/`.
- The built-in image tool produced `media-sources/storybook/title-coast.png`;
  the exact prompt is `title-coast-prompt.txt` in the same directory. It uses
  the original icon as style reference. The optional
  `tools/generate-title-scenery.mjs` script uses libwebp's `cwebp` to make 1920px
  and 960px WebP copies (249KB and 100KB). No runtime dependency was added.
- Replaced the old vector vignette entirely, including the flat castle,
  dragon, cottages, firs, fields, dotted path, boat and clouds. The existing
  foreground manor and menu remain. Image failure leaves a quiet gradient;
  high contrast uses plain cream. Motes stop for both the game animation
  setting and the OS reduced-motion setting.
- Visually checked the title with a Continue button at 1400x900 and 390x844.
  The menu fits, text stays readable, and the background crops without
  stretching. Cleared stale dev-server App styles by refreshing the source;
  they had temporarily made the foreground manor render at its intrinsic
  640px size despite the responsive rules on disk.
- All 30 look/layout browser tests passed, including image-failure, high
  contrast, animation, short autosave layouts and phone cases. Typecheck
  reported no warnings/errors, lint passed, and production web/server builds
  plus server smoke test passed. No rules or board behavior changed here.
- Saved the native session and observed the UI's Saved confirmation. Native
  packaging succeeded, then relaunched the project bundle and visually checked
  the complete painted title in its WebView. The Continue button still points
  to the user's Grum/Madame Quill/Alice Round 1 save. No gameplay commands were
  issued. Left the new title screen open in native and browser previews;
  cleared the browser viewport override. This title scenery pass is complete.
  The installed `/Applications` copy is unchanged.
- Logs: `/tmp/mm-title-e2e.log`, `/tmp/mm-title-typecheck.log`,
  `/tmp/mm-title-lint.log`, `/tmp/mm-title-build.log`,
  `/tmp/mm-title-desktop.log`. Everything remains local and uncommitted.

## Custom card illustrations

User asked for custom illustrations on every card. The prototype deck has 24
physical cards and 11 distinct definitions in `packages/content/src/cards.ts`.
Create one individual storybook painting for each definition, matched to its
actual effect and flavor, using the original icon as style reference. Preserve
all card IDs, counts and effects. Include a female knight and diverse fantasy
roles, consistent with the user's earlier casting preference.

Exact prompts live in `media-sources/storybook/cards/prompts.json`; originals
will sit beside them and compressed runtime copies in web `art/cards/`. Cards
need recognizable art in the compact hand and larger illustrations in their
hover/focus/touch-hold previews. Preserve readable rules, reaction timing,
selection, discard controls, privacy, responsive layouts and image-failure /
high-contrast fallbacks.

- Generated and visually inspected all eleven full-bleed paintings with the
  built-in image tool. The saved originals are 1536x1024 PNGs. The optional
  `tools/generate-card-art.mjs` script derives 600px WebP runtime images,
  approximately 712KB combined, using the same libwebp tool as title scenery.
- CardArt now loads individual images by typed effect ID. CardGlyph preserves
  the old editable type emblems for high contrast and image-load failure.
  The compact hand has a framed thumbnail beside the text; hover, keyboard
  focus and touch-hold previews show larger art with full rules and flavor.
  Prophecy's ordering list also uses the individual card images.
- Knight Errant features a Black woman knight; her flavor text now names
  Dame Alda. The illustrations also include a goblin woman druid, male goblin
  alchemist, male dragon whisperer and female bard. No effects or counts changed.
- Measured full preview height to keep enlarged cards within the viewport.
  A new regression test first reproduced the preview extending above a short
  landscape screen, then passed after the fix. Tests also wait for the
  responsive layout to settle before opening a phone tray, and use real
  keyboard modality when checking focus previews.
- Verified all eleven runtime images decode at 600px and resolve to distinct
  URLs, with matching larger previews and full rules. Verified both fallback
  modes, touch holds, discard controls, board sizing and hidden-hand privacy.
  The 20 existing layout/hot-seat cases passed; all 3 new card-art cases passed
  after the fixes. Manually inspected desktop (1400x900), short landscape
  (844x390) and portrait (390x844) layouts in an isolated localhost:5175 game.
  The user's browser/native saves were not used for drawing review cards.
- Final full project check passed: typecheck and lint, all 399 tests,
  deterministic map validation, production builds and server smoke test.
  The three existing map-balance warnings remain unchanged. Native packaging
  succeeded (local project bundle). The Mac was locked when attempting the
  final app inspection, so the running desktop app was not relaunched and the
  new card UI was verified in browser only. Reopen the local project bundle
  after unlocking to use this build; `/Applications` remains unchanged.
  This card-art pass is complete. An isolated card review is available at
  `http://localhost:5175/`; the viewport override has been reset. Logs are
  `/tmp/mm-cards-check.log`, `/tmp/mm-cards-e2e-final.log`,
  `/tmp/mm-cards-art-e2e-final.log`, `/tmp/mm-cards-desktop.log`.
  All work remains local, without commits or PRs.

## Branch synchronization

The user authorized a new end state after the card-art pass: commit and push
the completed refresh, fetch upstream, merge `origin/main` into this branch,
and reconcile any newly added cards or other content. Earlier local-only
checkpoints above describe their state at the time and are superseded by this
instruction. Preserve both upstream gameplay work and the visual refresh.

The pre-sync snapshot passed the full project check (399 tests, typecheck,
lint, deterministic map check, production builds and server smoke test), plus
the card and layout browser checks documented above. After merging, inspect
the card roster against the illustration manifest and rerun the affected
checks before pushing the reconciled result.

Completed: artwork snapshot `5359885` was committed and pushed to
`origin/codex/save-icon-concept`. A fresh fetch found `origin/main` still at
`15640a5`; merging it returned "Already up to date." There were no incoming
code or content changes and no conflicts. All 11 card definitions still have
an original painting, a runtime WebP and a recorded prompt. The checks above
apply to the unchanged implementation; no unnecessary rerun was needed.
This checkpoint is committed and pushed separately. No PR was opened, no
merge into main was performed, and there was no new CI/review round.

## Royal Quest illustrations

Continuing the visual refresh after the user's "continue": a fresh fetch
found no additional main changes. The live preview shows Royal Quests still
as plain text cards beside the illustrated hand. Add distinct paintings for
all 12 quest definitions, matching their conditions and the existing card
art. Keep the panel compact, the full rules readable, expiry and claim actions
intact, and provide a high-contrast/image-failure fallback. Give progress bars
an accessible name and a visible percentage using the existing rules selector.
Originals and exact prompts live in `media-sources/storybook/quests/`; web
copies go in `apps/web/public/art/quests/`. Inspect desktop and phone layouts,
verify every definition has art, and check quest claiming still works.
The Mac remains locked, so use the isolated browser review on localhost:5175.

- Generated and inspected all 12 distinct quest paintings with the built-in
  image tool. Originals and a linked scene index are saved in
  `media-sources/storybook/quests/`. Runtime WebPs are 600 × 400, about 960KB
  combined. The existing `generate-card-art.mjs` now derives both decks;
  regenerating preserved every existing hand-card runtime file unchanged.
- Quest cards show uncropped landscape art next to their title and full
  requirement. Expiry and progress share a compact footer. Progress uses the
  existing rules selector, with visible percentages and localized accessible
  names. The existing parchment emblem handles high contrast and failed loads.
- Checked the panel visually at 1280 × 720 and 360 × 640. All three current
  quests fit the desktop panel; the phone keeps readable rules and rewards.
  Browser resize overrides are reset and the isolated quest preview remains
  open. The user's main browser game and native save were not played.
- All 26 quest/card/layout browser tests passed, including all 12 distinct
  artwork URLs, readable rules, expiry, partial progress, both fallback modes,
  phone and short-landscape panels, and a successful claim awarding Renown.
  Typecheck reported zero errors/warnings, lint passed, and all 19 card/quest
  rules tests passed. No rules code or gameplay content was changed.
- Production web/server builds and the server smoke test passed. Desktop
  packaging also succeeded; the new app is in the project's
  `src-tauri/target/release/bundle/macos/` directory. Native visual inspection
  remains unavailable while the Mac is locked. The installed `/Applications`
  copy remains unchanged. This pass is complete and is being committed and
  pushed to `codex/save-icon-concept`, without a PR or a merge into main.
  Logs: `/tmp/mm-quests-e2e-final.log`, `/tmp/mm-quests-typecheck-final.log`,
  `/tmp/mm-quests-lint-final.log`, `/tmp/mm-quests-unit.log`,
  `/tmp/mm-quests-build.log`, `/tmp/mm-quests-desktop.log`.

## Painted landmarks and board inspector

The user requested another polish pass. Fetched and cleanly merged main at
`f359477`, bringing in online resume and missed-move summaries (#38). There
are no new card definitions. Keep these upstream features intact and verify
the online browser tests along with the visual changes.

- Completed five transparent painted landmarks: Royal Castle, Wizard Tower,
  Adventurers' Inn, Dwarven Hall and Sacred Grove. Originals, exact prompts
  and a linked scene index are in `media-sources/storybook/landmarks/`.
  The five 256px runtime PNGs total about 486KB. The existing
  `tools/generate-game-art.mjs` derives them along with portraits and menaces;
  existing runtime art remained unchanged after regeneration.
- Landmarks preserve the existing site positions, ownership emblems, holding
  overlap and pointer targets. High contrast and image failures retain the
  vector drawings, including the generic keep for unknown landmark IDs.
- The board inspector reuses landmark and menace art at a larger size. A
  parchment frame, display heading, responsive illustration size and bounded
  scrolling keep the rules readable on phones and short landscape windows.
  Gameplay commands, map topology and content definitions are unchanged.
- Visually inspected all five landmark inspectors and the dragon inspector
  in the isolated browser preview. Checked 1280 × 720, 360 × 640 and
  844 × 390 layouts; restored the normal viewport afterward. The preview
  uses `/tmp/mm-landmark-review.json`, a test save with a legal 15-command
  setup history and all five menaces. The user's original game was untouched.
- `pnpm check` passed: typecheck, lint, 411 tests across 45 files, map check,
  production web/server builds and server smoke test. Full log:
  `/tmp/mm-landmarks-check.log`.
- All 39 board/art/online browser tests passed, including five unique alpha
  sprites, building overlap, pointer targeting, inspector details, 150% text
  on phone/short layouts, both vector fallbacks, online resume and missed
  moves. Log: `/tmp/mm-landmarks-e2e.log`.
- Mac release packaging succeeded. The refreshed app is in
  `src-tauri/target/release/bundle/macos/Manors & Menaces.app`; log:
  `/tmp/mm-landmarks-desktop.log`. Native visual inspection of this pass
  remains unavailable while the Mac is locked. `/Applications` is unchanged.
- This pass is complete and is being committed and pushed with the upstream
  merge to `codex/save-icon-concept`. No PR or merge into main is part of the
  authorized end state. Next work should start with new visual feedback and
  preserve these tested assets, their source prompts and vector fallbacks.

## Second-wave cards and empty-hand polish

Started from current main `4edc1cb` on `codex/second-wave-card-art`. Main now
contains the prior artwork and ten new card definitions (#40), plus turn
notifications. There are 21 distinct card types. The new cards currently fall
back to type emblems because their paintings are missing.

Plan: paint all ten new cards in the established gouache style, retaining
playful and varied casting. Save originals and exact prompts beside the first
eleven card paintings. Replace the screenshot's flat empty-hand card fan with
a painted stack, retain a high-contrast fallback, and give the buying cost a
clearer visual hierarchy. Keep gameplay, hidden hands and dock geometry intact.
Check full-deck coverage, large text, narrow layouts and fallback rendering.

- All ten new card paintings are complete: Changeling, Ragnarök, Fire Bolt,
  Dragon's Landing, Transmutation Magic, The Plague, Royal Insurance Policy,
  Robin of the Glade, The Unreliable Bard and Treasure Hunter. The bard received
  one anatomy correction; its exact correction prompt is recorded. All new
  PNG originals are in `media-sources/storybook/cards/`; the 600 × 400 WebPs
  total about 765KiB. Earlier card and quest images regenerated unchanged.
- Added a transparent painted card fan in `media-sources/storybook/ui/`, with
  its prompt and a 256px runtime PNG (105KiB). The empty-hand panel has a clear
  heading and resource-cost badges sourced from the rules balance constants.
  Existing vector art remains for high contrast and failed loads. Harvest
  totals now use readable individual badges, including zero values.
- The existing whole-deck browser test failed before adding the missing
  paintings and passes with all 21 unique designs. All 36 card-art/layout/look
  tests passed, plus two stronger large-text checks requiring the whole empty
  heading and each cost badge to be visible. Responsive tests wait for the
  layout transition before inspecting the tray. Logs:
  `/tmp/mm-wave2-before.log`, `/tmp/mm-wave2-e2e.log`,
  `/tmp/mm-wave2-empty-final.log`.
- `pnpm check` passed: typecheck, lint, 579 tests across 55 files, deterministic
  map check, web/server production builds and server smoke test. Log:
  `/tmp/mm-wave2-check.log`. Visually checked the empty hand and harvest on
  desktop and a 360px phone, plus Ragnarök, Royal Insurance Policy and the
  corrected bard previews. Browser viewport overrides are reset; the isolated
  preview is on localhost:5175 with a deliberately oversized debug test hand.
  Saved games made before the deck expansion do not contain the new cards;
  use a fresh test game when reviewing their artwork.
- Mac release packaging passed; the updated app is in
  `src-tauri/target/release/bundle/macos/Manors & Menaces.app`. The installed
  application was not replaced. Opened the packaged app and loaded the current
  Grum/Madame Quill/Alice save: the painted empty hand and resource badges render
  correctly in WebKit, with the save still at the same setup step. Log:
  `/tmp/mm-wave2-desktop.log`.
- PR #43 is open. The first automated review completed without a confirmed
  blocker; missing-file and alpha warnings were checked against the tracked
  assets and actual rendering. Unused legacy copy cleanup is deferred.
- Browser CI timed out. A full local run reproduced Banners intercepting Route
  clicks in both setup and the Chronicle test. The board exempted owned Banners
  from its inactive-target hit-area rule even though assignment already marks
  every selectable Banner as highlighted. Removed that exemption. The stronger
  Chronicle regression failed before the fix and now passes in 9.4 seconds;
  the companion Banner-switching check also passes. Typecheck and lint pass.
  Rechecking the full browser suite alongside the next CI run. Logs:
  `/tmp/mm-banner-before.log`,
  `/tmp/mm-wave2-full-e2e-fixed.log`. CI and latest-revision review must pass
  before merging.
- Full local browser run: 142 passed, two desktop-only skips, one harvest-note
  fixture failure because it selects `.banner.mine`. Preserved that ownership
  marker while retaining the hit-area fix. All 33 board, Chronicle and turn-flow
  checks now pass, including the harvest-note test; typecheck and lint pass again.
  Log: `/tmp/mm-wave2-board-final.log`. Review round two had only an optional
  nonempty-selector assertion, deferred under the minor-feedback stopping rule.
  Await final CI and review for the ownership-marker restoration before merging.


## New Game player grouping

The second-wave art pass merged through PR #43 as `1d27d63`. Final CI passed
143 browser tests (two intentional skips); three review rounds had no unresolved
blockers. The final Mac app bundle also rebuilt successfully.

The next screenshot showed that names, AI controls and rival pickers visually
ran together. On `codex/new-game-player-panels`, each player now has a numbered
fieldset with their portrait/emblem, a player-colour left edge and a paper
background. All their controls and their rival motto live inside that boundary.
The rival picker uses the panel width instead of the old portrait indentation.
Phone layouts give the name its own row. High contrast retains numbered groups
and ink borders, so ownership does not depend on colour.

The new accessibility/containment regression failed before the change. All 20
look and rival browser checks now pass, including four-player forms at 150% text
on desktop and phone, high contrast, changing a player to human, and reaching
Begin. Visually reviewed desktop and 360px phone layouts; reset the preview
viewport afterward. Typecheck and lint passed. Logs:
`/tmp/mm-player-groups-before.log`, `/tmp/mm-player-groups-e2e.log`.
Merged through PR #44 as `89445f1`. All CI checks passed, including 145 browser
tests with two intentional skips. One review round completed without important
findings; optional test diagnostics were deferred. The Mac app bundle rebuilt.

## Larger board pieces and shared map junctions

The next screenshots showed undersized gameplay pieces and short region edges
with a Site sitting between two corners. On
`codex/board-piece-scale-and-junctions`, Holdings, Menaces and landmarks are 30%
larger on the board. Target rings, holding hit areas, hover bounds, Banner
offsets and harvest-note exclusions follow the larger figures. Region Menaces
sit farther right and slightly lower to leave labels and resource discs clear.
Terrain clearance grows with the pieces while preserving decoration density.

The generator already collapsed Voronoi edges shorter than 38 board units in
the gameplay graph, but left the region polygons at their original vertices.
It now remaps those vertices through the same merge chain and removes duplicate
corners. Regions, roads and Sites therefore meet at a single shared point.
Original cells still drive resource and identity decisions: published Site and
Route IDs, adjacency, resources and capacity remain unchanged, verified by the
existing gameplay fingerprint regression. Only display paths and label centres
change in the generated map.

Both geometry regressions failed before the fix and pass afterward: every Site
is a corner of all its adjacent Regions, and every shared-border Route matches
both polygon segments. The larger-piece browser regression also failed before
the scale change and now passes on desktop and phone, including placing a Route
beside the Manor. The 43 affected board/camera checks passed (two intentional
desktop skips). After the final terrain-spacing adjustment, all 18 terrain and
island geometry checks pass. Visually reviewed the normal and zoomed board and
a Manor at the Royal Castle; restored the isolated preview's test position and
camera afterward.

The final `pnpm check` passed: typecheck, lint, all 581 tests in 55 files,
deterministic map generation, production builds and the server smoke test.
All 12 final artwork browser checks passed. The first sandboxed full check
could not complete local server tests; the successful run used local networking.
Logs: `/tmp/mm-junction-check-final.log`,
`/tmp/mm-piece-art-final.log`, `/tmp/mm-board-size-e2e.log`.
Merged through PR #45 as `649780b`. All CI jobs passed, including 147 browser
tests with two intentional skips. One review round completed with no confirmed
important findings. The speculative degenerate-outline concern did not reproduce
in the published map or a sweep of 200 seeds; reverting individual polygons
would restore the junction bug. Minor assertion diagnostics and landmark-only
hit/harvest-note refinements were deferred. The Mac app bundle rebuilt.

## Always-visible action prices

The next screenshot showed costs disappearing from unaffordable action buttons.
The toolbar deliberately hid its price chips when the row got crowded, and
removed them entirely on small screens or for actions blocked by a non-resource
reason. On `codex/always-visible-action-costs`, every purchase action keeps its
resource price below its label, including disabled actions. Chips show the
required amount instead of inventory/price fractions, with larger resource
icons. Shortages retain their red treatment. Accessible names and tooltips
include both the price and the reason an action is unavailable.

Removed the measuring/ResizeObserver logic and cost-hiding breakpoints. On
narrow screens the action strip scrolls horizontally, keeping each price with
its button and leaving the turn controls visible. The board retains its fixed
phase-independent size. Costs still come from the rules availability selector;
no gameplay prices or legality changed.

Both new price-visibility regressions failed before the change and passed
afterward. All 26 responsive-layout and turn-flow checks passed, including
large text, phone/landscape layouts, trade-to-afford and phase controls.
Typecheck and lint passed. Visually reviewed desktop and 390px phone layouts,
including scrolling to the later purchase actions; reset viewport afterward.
The isolated localhost:5175 preview is now an Alice/Lady Fennick test game in
Main with some unaffordable actions, suitable for reviewing the price chips.
Logs: `/tmp/mm-costs-before.log`, `/tmp/mm-costs-after.log`,
`/tmp/mm-costs-layout.log`.

PR #46 is open. The first review had only minor findings. Added underlining to
missing-resource amounts so shortages do not rely on colour alone. The proposed
missing-cost guard is unnecessary: ActionAvailability requires a cost and the
selector initializes it for every action before checking blocked states.
The base button rule already retains a 44px minimum height, and the phone
touch-target audit passed. Initial Mac packaging succeeded; rebuild after the
final CSS change and wait for latest-commit CI/review before merging.

## Complete coastal building network (in progress)

PR #46 merged as `413e925`, with all CI passing (147 browser tests, two
intentional skips) and two review rounds without important findings. The final
Mac bundle rebuilt. Optional containment-test refinements were deferred; the
no-scroll suggestion conflicted with the intended narrow-screen action strip.

The beach screenshot exposes topology omitted by the generator, not a build
legality issue. It prunes coastal junctions to reach 36 Sites and explicitly
excludes coastline Routes. The current map has seven missing beach junctions;
16 junctions in total should form the coastal network. The fix will restore
those Sites and their inland links, and add roads following the shoreline
between consecutive coastal junctions. Ordinary manor spacing, network and
resource rules still apply. Decorative coastline bends are not building Sites.

Because adding adjacency changes gameplay, keep the published `greenvale` map
for existing saves and introduce a new default map ID for new local/online
games. Preserve existing region names, resource placement and interior artwork.
Coastal roads need explicit drawing points so they follow bays rather than
crossing water. Use the same geometry for rendering, hit areas, highlights,
Menace positions, camera targets and terrain/note clearance. Add regressions
for complete coastal connectivity, coastal setup/build legality, old-save
compatibility and curved route rendering before merging.

Implemented on `codex/coastal-building-network`: new games use
`greenvale-coastal-v2` with 43 Sites and 66 Routes. Restored seven junctions and
seven inland links; added 16 shoreline roads. The exact boundary segments drive
road drawing, stroke-only hit areas, highlights, Menace/effect positions,
hover anchors, camera targets and scenery/note clearance. Sparse terrain gets
more bounded placement attempts to retain its minimum illustration density.
The published `greenvale` remains registered and its gameplay fingerprint is
unchanged. The server now selects an engine using each match's stored map ID,
including old lobbies, AI turns, submitted commands and history replay.

The coastal-network and invalid-polyline regressions failed before their fixes.
All 589 unit/integration/server tests, typecheck, lint, deterministic map check
and production build/smoke test pass. New coverage verifies every shoreline
segment exactly once, coastal Manor/Route setup, route marker geometry and old
versus new online match legality. Existing save fixtures explicitly use the
legacy engine. Browser preview reopened the old 36-Site save successfully,
then created and resumed a new coastal game and built a shoreline road.
A focused browser run verified the actual curved-road click; its assertion
initially assumed Alice started, corrected to accept either shuffled player.
Two other checks were interrupted by Vite reloads during edits; a full browser
run is now in progress. Also recheck the harvest-note zoom scenario, which
failed to keep a note visible with the denser road network.
Logs: `/tmp/mm-coast-check.log`, `/tmp/mm-coast-e2e.log`,
`/tmp/mm-coast-regressions.log`. The localhost:5175 preview contains a fresh
Alice/Madame Quill/Dame Brash game with a coastal Manor and road.

Browser follow-up: the full run had 143 passes, two intentional skips and five
failures. Three were stale fixtures/expectations: finished saves now use the
legacy engine matching their map ID; the price-layout test no longer assumes a
quest happens to be claimable after setup; crowded harvest notes may correctly
remain badges when no slot is clear. A real camera regression came from putting
`pointer-events: stroke` directly on road hit paths, overriding the disabled
Route group's `none`. Put it on the Route group instead so children inherit the
correct interaction state. Its existing double-click test failed consistently
before the fix, then passed; the coastal browser test additionally checks that
disabled roads inherit `none`. All five focused checks now pass, as do updated
typecheck/lint. An unrelated turn-email assertion failed once because the test
helper decodes 7-bit text as quoted-printable; it passed on recheck. Defer that
helper correction rather than changing notification code in this map PR.

The new and legacy maps each finished all 40 standard three-player AI games.
Average length: 13.6 versus 13.8 rounds; no seat won more than 40% on the new
map. The existing hereditary-region heuristic misses its target equally on
both maps (55% versus a 25% target), and AI card use remains low. No balance
retuning is included. Logs: `/tmp/mm-coast-simulation.log` and
`/tmp/mm-coast-baseline.log`. The final Mac `.app` build succeeded. PR #47 is
awaiting its first review; the verified browser follow-up is ready to push.

Final local browser rerun: 148 passed, two intentional skips, no retries or
failures (`/tmp/mm-coast-e2e-final.log`). Verified the retained legacy map object
is exactly equal to `origin/main`'s published map, including all geometry.

PR #47 review round 1 completed without confirmed important findings. Verified
all three major-labelled concerns: chord normals/bridge rails only apply to
straight bridges/passes, while coastal road clearance uses every polyline
segment; terrain RNG is per Region and full legacy terrain output is exactly
identical at 160/800 retry limits; the retained `greenvale` is registered and
old local/online saves are covered. Accepted two small test improvements:
fresh server fixtures per test and shoreline coverage filtered to coastal
endpoints, permitting future inland road curves. Existing validation rejects
empty polylines and unknown endpoints and checks both maps' adjacency,
connectivity, landmarks and Menace starts before gameplay. SiteDefinition has
no separate label coordinates. Rejected the suggested inland road/site inset:
it would misalign the requested beach junctions and could cross bays. Deferred
hypothetical malformed typed-content guards, curved bridge support, generated
file constant extraction, legacy lazy-loading and generator diagnostic polish.
The updated PR will carry the passing 148-test browser result and the disabled
road inheritance fix. Wait for CI and completed review on the new head, then
merge; final Mac app already matches this implementation.


## September 26 checkpoint: longer Standard games

PR #47 completed two review rounds, passed all CI and merged as `2119341`.
The coastal network is on main and the prior Mac build includes it.

The user wants Standard games to last beyond 12 Renown. New Standard and
async games now target 15 with 2–3 players and 13 with 4 players, retaining
the existing two-point adjustment for a crowded board. Core stays at 10.
Saved matches retain the explicit target in their ruleset; no migration or
ruleset-version bump is needed because command behavior is still driven by
that saved configuration. Setup copy and scoring already read the ruleset;
renamed the setup translation key to remove its obsolete hard-coded number.
Updated README and current spec guidance, preserving historical simulations.

Normal-AI simulations (40 fixed-seed games each, current coastal map):
- Three players, target 15: 40/40 finished, average 15.8 rounds (13–20).
- Four players, target 15: 37/40 finished within 60 rounds; rejected default.
- Four players, target 13: 40/40 finished, average 16.0 rounds (12–20).
- Four players, old target 10: 40/40 finished, average 13.3 rounds (10–17).
These samples measure pacing, not human balance. First-seat advantage persists
(58% at both four-player targets 10 and 13); seat 3 won none of the 40 games
at 13. Human playtesting and AI/seat balance remain open follow-ups.

Regression tests first failed with the old targets. Added factory coverage for
all player counts and async, victory below/at 15 and retained targets 10/12.
The AI Fire Bolt fixture now expresses its rival score relative to the target.
597 tests, typecheck, lint and the quest-award browser check passed with the
initial 15-for-all candidate. Recheck the final 15/13 configuration before
commit, push and PR review; final validation/status will be recorded here.
Logs: `/tmp/mm-renown-*`.

Final local validation for 15/13: `pnpm check` passed (597 tests, typecheck,
lint, deterministic map check, production build and server smoke test).
Two focused browser tests passed: changing player count updates the setup
label and four-player scoreboard to 13; claiming a quest updates the 15-point
scoreboard. The first sandboxed test run lacked local socket access; the
complete rerun with socket access passed. PR CI and review are the remaining
integration steps; consult the PR for their final status.

PR #51: the full local browser run passed 148 tests with two intentional skips
and found one stale victory fixture granting only 12 bonus Renown. Changed it
to use the Standard target; its save/reload/victory flow then passed (20.8s).
Typecheck and lint passed again. Mac `.app` rebuilt successfully. Pushing the
test correction for final CI and review; production behavior is unchanged.

## September 26 checkpoint: recorded storybook soundscape

User requested well-selected free audio from Freesound/Pixabay or other free
sources. Read their linked resource pages and verified per-pack CC0 licenses
on Kenney's official pages and RandomMind's OpenGameArt music page. Selected
wood/stone construction, paper/card handling, cloth Banners, coins, creaking
Menaces, bell/glass accents and a pizzicato victory flourish. Optional music is
RandomMind's “The Old Tower Inn” loop. Preserve the sound/music toggles and
music-off default, add individual volume controls and a Test sound button.

Sources, license links, hashes and exact preparation recipes are stored in
`media-sources/audio/`; derived WAV effects and MP3 music are in
`apps/web/public/audio/`. Regenerate with `node tools/generate-audio.mjs`.
No remote audio is requested at runtime. Settings includes visible credits.

Implementation in progress on `codex/storybook-soundscape`: replace oscillator
cues with cached samples, own audio lifecycle in App, unlock from a gesture,
pause while hidden, preserve music position, bound simultaneous effects, and
invalidate delayed cues when muted/backgrounded. Unit coverage is in progress;
next verify actual browser decoding/playback, mobile Settings layout, offline
precache, complete checks, commit/push, review and merge. Browser audio can be
measured but this session cannot hear audio input, so subjective listening is
still a disclosed validation gap. Local diagnostics/audition are `/tmp/mm-audio*`.

Audio validation update: all 13 WAV cues plus the MP3 music decode in Chromium,
contain measurable signal, stay below clipping and meet the intended duration
bounds. Six focused desktop/phone playback tests and four production/offline
checks passed. Those tests caught and verified fixes for the native fetch
receiver binding and volume-label overflow. Samples use relative URLs so the
same bundle also works under a static-host subpath. `pnpm check` passed with
613 tests, typecheck, lint, map validation and production/server smoke build.
Full browser regression and Mac build are running before the PR checkpoint.

Final local checkpoint: full browser run passed 154 tests with two intentional
skips; one existing layout helper raced between counting and reading a setup
status that vanished on the transition to Main. Made that read atomic and all
three small-phone layout tests passed. All six final audio browser checks pass,
including phone music restoration. Typecheck/lint pass after the helper fix.
Mac release `.app` built successfully. Source-hash validation and regeneration
were checked; FFmpeg's layered floating-point mix can differ by one 16-bit PCM
quantization unit, so byte-identical regeneration is not promised. Retained the
validated/bundled render. Subjective listening remains unverified.

Ready for commit/push and PR CI/review. Required final steps: inspect review
findings against the actual repository, wait for final CI, merge and return the
local checkout to main. Source and licensing notes: `media-sources/audio/README.md`.

PR #53 review checkpoint: first CI passed, including 155 browser tests and two
intentional skips. Review identified intermediate 16-bit clipping in the audio
generator. Independent float measurements confirmed resource and writ peaks
above full scale (1.252 and 1.631). Changed the intermediate mix to float PCM and
peak measurement to `astats` (unlike `volumedetect`, it preserves those peaks),
then regenerated all effects. A standalone FFmpeg regression test first failed
on the old pipeline (quiet/loud ratio 0.333 instead of 0.25), then passed with
the fix. Run `node --test tools/generate-audio.test.mjs` with FFmpeg available.

The review's claimed fade-in bug did not reproduce: a real Chromium
OfflineAudioContext aged to 10 seconds rendered gain 0, 0.5 and 1 at restart,
300ms and 600ms. Other comments overlooked preference cloning, existing error
guards, settings migration and App wiring; English is the only locale. The
recorded September 26, 2026 provenance date is correct. Optional music fade-out,
cross-browser loop-seam listening and more descriptive malformed-recipe errors
remain follow-up polish, not confirmed blockers. Subjective listening remains
unverified. All ten audio/offline browser checks and lint passed after the
regeneration; the standalone clipping regression passed. The Mac app is being
rebuilt. Next push and inspect the second review/CI, then merge PR #53.

## September 26 checkpoint: consolidate and clean branches

Soundscape PR #53 is merged after two reviews and green CI; the clipping fix
and final Mac app rebuild passed. User then requested merging all remaining
work into main and removing obsolete branches.

Merged reviewed, green PRs #48 (email aliases and outbox decoding) and #41
(AI hidden information/card use), then #54 (Banner-placement explanations),
whose final review found no actionable issues. All three passed their CI.

Recovered three older follow-up commits on `codex/finish-branch-consolidation`:
`ce54935` (only dialog spacing is still needed; the inspector's localization
already exists in `game/inspect.ts`), `57b3746` (Chronicle setup retry), and
`d113afa` (shared CORS headers and safer test URL parsing). The combined tests
exposed two AI fixtures relying on the old Renown target. Keep their original
scenario assertions and scale the rival's score with the target; explicitly
test 12, 13 and 15. All 33 focused AI and six Chronicle/hotseat browser tests
pass. The full local check passed with 646 tests before #54; the consolidation
branch is now rebased onto all three merged PRs for final combined validation.

Seven stale local branches were verified against their merged squash patches
or ancestry, then deleted. Deleted remote `codex/save-icon-concept` (merged)
and `fix/rules-guards` (deliberately rejected in PR #5/#31: its restrictions
contradict the spec, and command cloning already handles its alias concern).
Do not reintroduce those rejected rules. After the consolidation PR passes CI
and review, merge it, delete the three recovered `fix/*` branches, prune and
confirm that only main remains locally and remotely. No uncommitted user work
or additional worktrees were present during the audit.

## Home Banner badge

A Banner waiting at home (unassigned, or sent home in the draft) wears a
house badge: a parchment disc with the toolbar's home glyph, sitting on the
lower right of the Banner's highlight ring and drawn above it. It is sized
in screen pixels (`px(7, 7)`) so it stays legible at every zoom; a first
version at the pole's foot was invisible at the default view and hidden by
the ring. It replaces the unsettled dot, since a home Banner is always
unsettled. Harvest notes treat it as an obstacle.


## September 26 checkpoint: cards throughout the game

User approved two cards after setup and one free card for every player at the
start of rounds 3, 6, 9 and so on. Keep purchase costs and the one non-reaction
card per turn limit. New Standard and async presets enable this; optional
stored ruleset fields preserve old saves. Core stays card-free. New Game has
an Advanced comparison toggle; the hand displays the next free-card round.
The Chronicle and action feed announce draws without exposing card identities.

Worktree: `/private/tmp/mm-card-economy`, branch `codex/regular-card-draws`,
started from main `9d6b6f5`. The separate visual-card PR #58 remains open on
`codex/playing-cards-and-magic`: all tests passed, but Z.ai review returned
HTTP 429 and automatic approval review blocked resending the private diff.
No waiver or destination approval has been given. Do not bypass that block
by publishing another review-triggering PR; finish the implementation and
validation before requesting the required publishing/review choice.

The six new income tests failed before implementation and pass now. Coverage
includes setup timing, rounds 3/6, replay after serialization, hand-limit
handling, exhausted decks/reshuffles, old saves and private event redaction.
The full required local check passes: typecheck, lint, 661 unit/integration
tests (including real-map setup with 2/3/4 seats), deterministic map check and
production build/server smoke test. Existing exact-hand card scenarios
explicitly disable income in their fixtures; full-game and responsive layout
tests retain the new defaults. Browser coverage passes: the initial full run
passed 146 cases and skipped two desktop-only touch cases; all 14 failures
were corrected test expectations/timing and then passed with the complete
affected files (38/38). New desktop and phone draw/persistence tests pass.
Save tests await the Saved confirmation before reloading; layout fixtures
count the two starting cards as well as their debug draws. The Advanced
option was visually checked in the browser.

Implementation commit: `7436728`, pushed to `codex/regular-card-draws`.
Draft PR: https://github.com/L-K-M/ManorsAndMenaces/pull/59. The workflow's
existing draft condition skips Z.ai review; this was verified in its check
status. Normal CI runs. User was asked to authorize sending the private diffs
for both #58 and #59 to Z.ai, waive external review and merge after CI, or
leave both open. Await that choice before marking ready or merging. No
external review rounds completed. Preserve the separate local visual preview.

### Card-economy balance evidence

Use `pnpm simulate --games 20 --players N` for N = 2, 3, 4. Compare the same
seeds with `--override '{"initialCards":0,"cardDrawEveryRounds":0}'`. Normal AI;
20 games per configuration, 120 games total. Values below are old → new.

| Seats | Mean finished-game rounds | Cards played/game | First card round (games with a play) | Finished |
| --- | --- | --- | --- | --- |
| 2 | 13.3 → 12.7 | 0.6 → 9.4 | 9.5 (10/20) → 1.4 (20/20) | 20/20 → 20/20 |
| 3 | 15.2 → 14.3 | 1.6 → 16.3 | 10.3 (15/20) → 1.4 (20/20) | 20/20 → 20/20 |
| 4 | 15.7 → 14.6 | 6.0 → 22.2 | 9.4 (17/20) → 1.3 (20/20) | 19/20 → 20/20 |

Three-seat games average 3.9 card plays by round 3 versus zero previously.
Purchases remain useful but fall from 2.3 to 1.6 per game. Mean duration stays
within the 12–16-round target at every seat count. This is exploratory AI
evidence, not proof of human balance or comeback strength. Seat outcomes are
uneven in these small samples: new two-seat games split 70/30 versus 55/45
before; four-seat games split 40/25/25/10 versus 25/45/15/10 with one old-game
stall. Follow up with human playtests and larger samples before adjusting
seat bonuses or card strength. Do not tune those unrelated rules in this pass.

## September 26 checkpoint: portrait cards and play magic

Branch consolidation PR #55 is merged and its obsolete branches were removed.
Current work started from fresh main `9d6b6f5` on
`codex/playing-cards-and-magic`, following the user's playing-card references.

Goals: give cards a physical portrait silhouette, make the existing paintings
prominent, and celebrate confirmed card plays with a brief magical flourish.
Keep every rule readable through mouse/keyboard previews and touch holds, and
preserve the board's space, privacy curtains, high contrast and motion settings.

Implementation underway: a shared CSS CardFace with a gilded nameplate, colored
type ribbon, framed painting and parchment rules. Desktop cards fit a bounded
tray; phone and landscape trays show full text and flavor. A CardMagic overlay
listens only to committed public card-play events and shows a floating card,
gold ring and sparks for 1.6 seconds. It does not intercept input or delay the
rules engine. Off/reduced motion skip it; curtains, tab hiding and unmount clear
it. Rapid plays replace the flourish, avoiding a stale animation backlog.

First browser checks caught laptop board compression and clipped rules in the
landscape tray. Both were corrected while preserving existing layout tests.
Next: complete phone/desktop visual inspection, animation tests, full checks,
then PR CI/review and merge. No new bitmap artwork is needed.

Validation checkpoint: all 28 focused card/layout browser tests passed. The
full `pnpm check` passed (652 tests, clean typecheck/lint, deterministic map,
production web/server builds and smoke test). The icon consistency test caught
text-based sparkle ornaments; replaced them with the existing SVG ToolIcon.
All 12 card-specific browser tests passed again after that final change,
including real card play on phone, selection cancellation, animation cleanup,
off/reduced motion, every painting, previews and fallback art. Screenshots of
the desktop hand, phone tray and an actual cast were visually inspected.
Ready for PR CI/review; no game rules, saves or art licensing changed.

## September 26 integration checkpoint

The user waived external review if Z.ai remains rate-limited. PR #58's latest
review failed all attempts with HTTP 429; all its CI checks passed. Merged
#58 as `a99c2cd`. No external review completed; this is a user waiver, not a
review approval. PR #59 incorporates that main revision before final checks.
Keep both histories above as context; their pending-review notes are superseded
by this checkpoint. Animation fixtures explicitly disable automatic income
because they stage one specific card; income and responsive-layout coverage
retain the new defaults. Next: validate the combined code and merge #59 after
CI passes under the user's rate-limit waiver. Marking the draft ready was
blocked by automatic approval review because it triggers private-diff export
to Z.ai; permission to merge does not authorize that transfer. Do not retry
that export. Main has no branch protection; GitHub's branch-merge endpoint
can merge the tested head into main without a ready-for-review event. Use
that route only after all CI checks pass and verify that PR #59 is then
recorded as merged. This keeps the external review waived, not passed.

## Islands and a new layout every game

Goal: the board should not look the same every game. New games draw an
island from the original thirteen (The Greenvale plus twelve generated ones,
listed in `tools/islands.mjs`) and deal its land anew from the game seed: which
Resource each Region yields, the rich Regions, Region names (a name follows
its Resource) and the Trading Posts (`packages/content/src/layout.ts`). Two
further published islands, The Crescent Lagoon and The Narrows, are explicit
choices with different coast templates and place names; they stay out of the
random pool so existing seeds keep their island. Coast, Sites, Routes and
landmarks stay as generated.
The tutorial and saves from before this change keep The Greenvale exactly as
published.

How the islands were chosen: seeds 1 to 300 through `generate-map.mjs`, then
the island-shape, coastal-network and sea-ornament tests (which now run on
every island). About a quarter passed those. Of these, the kept islands are
the ones whose terrain art stayed full across 100 drawn layouts; most
rejects had one tiny Region that a long name and its label stack crowd out.
Balance was checked with `pnpm simulate --map drawn:ISLAND`.

Terrain art had only ever been checked on The Greenvale's own layout. On
drawn layouts a small Region with a long name or large motifs was sometimes
left with one motif or none, and an iron Region could miss its mine. The
scatter now retries with smaller motifs (0.55–0.75, then 0.4–0.5 of full
size) until every Region has two, and the mine tries anywhere in the Region
and then smaller. These passes run only where a Region would fall short, so
The Greenvale's published art is byte-identical. The Crescent Lagoon and The
Narrows opt into compact sizes (0.25–0.35, 0.15–0.20, 0.10–0.15 and 0.05–0.08)
and a three-motif target for sparse Regions; this per-map option leaves the
original thirteen on the existing two-motif fallback path.

The original thirteen islands retain The Greenvale's bay template
(rotated per seed) and shared name tables. The Crescent Lagoon adds a deep
lagoon inlet and The Narrows adds a long island with a narrow waist; each has
its own region-name table. Both use the classic islands' small-scale coast
relief without losing their broad outlines. Their explicit-choice-only
registration preserves all existing random seed draws.

## Readable card text and the card viewer

Player feedback: "Text on cards is too small to read." The user chose
bigger text plus a card viewer: rules at least 14 px wherever they appear,
desktop hand cards with title and painting and the whole card on hover,
wider phone cards, and a touch-and-hold view that stays open until closed,
with a hint saying so. Cards stay portrait; a landscape layout was offered
and not chosen.

Measured before (Chromium, 100% text): the 1280x720 dock had 76x102 px
card faces with rules hidden and 11.2 px titles cut off at the edge; from
1280x800 up the rules showed at 10.9 px, cut to two lines. At 150% text
the dock's cards were 24 px tall slivers. Phone cards were 12rem wide with
12.2 px rules; the touch preview (13.6 px rules) vanished when the finger
lifted, and nothing mentioned it. Charters and set-aside cards had their
rules only in a tooltip, which touch screens cannot open.

Decisions:
- CardFace has three views: `glance` (title, painting, type ribbon; the
  desktop dock and the play flourish), `full` (the whole card; phone and
  rail trays) and `read` (reading size; previews and the card viewer).
  Floors at 100% text: titles 0.95rem, ribbon 0.7rem, rules 0.875rem
  (14 px), reading rules 1rem (16 px). Flavour uses Alegreya's true italic
  (0.85rem) instead of the small-caps display face. The container queries
  that shrank text in a short dock are gone: a small box shows less of the
  card, never smaller text.
- Desktop dock: the hand heading sits beside the cards, so they get the
  dock's full height at a 1.39 : 1 portrait width. No rules fragments; the
  hover or focus preview is 22rem wide with 16 px rules. Dock and board
  sizes are unchanged.
- Larger text widens dock cards (nine rems at 150%) so titles keep to two
  lines. A dock under 8rem tall drops the ribbon, under 5rem the painting:
  at 150% on 1280x720 the cards are title plates and the preview shows the
  rest.
- At 100% on 1280x720 a card face is 100 px wide, narrower than
  "Interference" or "Transmutation" at 15 px. Those words break at the
  plate's edge, hyphenated where the browser has a dictionary (headless
  Linux Chromium has none). Titles are never clipped.
- Phones: tray cards are clamp(12rem, 68vw, 16rem) wide (in the rail,
  min(16rem, 40vw - 2.6rem)), at least 5 : 7, with a 16 : 9 painting and
  horizontal scroll snapping. Their height is about what it was (377 px).
- Touch: holding a hand card for 400 ms opens `CardViewer` (Modal's new
  `bare` variant around a `read` CardFace). It stays until the close
  button, a tap on the backdrop or Escape; focus moves in and back to the
  card. The lifting finger's mouse events, which Chromium sends to whatever
  is now under it, and a long press's context menu are swallowed, so the
  hold neither plays the card nor closes or unfocuses the viewer. A
  touch-only line under the hand heading says "Touch and hold a card to
  read it."
- The players panel's set-aside, omen and Charter entries are buttons that
  open the same viewer.

Measured after (same game and cards):

| Viewport | Card (face) | Title | Rules in hand | Reading view |
| --- | --- | --- | --- | --- |
| 1280x720 | 100x141 | 15.2 px | none (by design) | peek 352 px wide, 16 px rules |
| 1280x800 | 122x171 | 15.2 px | none | peek, 16 px |
| 1440x900 | 147x206 | 15.2 px | none | peek, 16 px |
| 1280x720, 150% | 212x82 | 22.8 px, whole | none | peek 528 px wide, 24 px |
| 390x844 | 252x373 | 15.2 px | 14 px, whole | viewer 352 px wide, 16 px |
| 360x640 | 241x366 | 15.2 px | 14 px, whole | viewer 328 px wide, 16 px |
| 844x390 | 252x373 | 15.2 px | 14 px, whole | viewer 352 px wide, 16 px |

Board heights are unchanged at every size (400 px at 1280x720).

## Third-wave cards: paintings still to make

Historical checkpoint before the September 27 art pass: the third wave adds six cards that attack Renown and Grain (spec
§19.22–19.27): Disgrace, Siege Engines, Raiders, Stolen Glory, Siege Fireball
and Sabotage. **None of them has a painting yet.** Their prompts are recorded
in `media-sources/storybook/cards/prompts.json` in the second wave's style
(`knight_errant.png` as the style reference, 1536x1024 originals, varied
casting, comic and bloodless). Until the PNG originals exist, the cards show
their type emblem (`CardGlyph.svelte`). `apps/web/src/lib/cardPaintings.ts`
lists them so that no image is requested and no failed load is logged; when a
painting lands, save the PNG beside the others, run
`node tools/generate-card-art.mjs` (it now skips prompts without a PNG and
names them), remove the card from that list and add it to the table in
`media-sources/storybook/cards/README.md`. A unit test keeps the list and the
runtime WebPs in step.

The board also gained two small marks in `Board.svelte`: a ruined Site
(Siege Fireball) is drawn as two broken grey wall stubs on rubble in place of
the empty-site ring, and a razed Site (Raiders) shows the burned-Route flame
above its ring until the owner's rebuild window closes. Both are vector marks
in the board's existing ink and stone colours; they need no painted assets.

## September 27: finish third-wave gameplay art

Branch `codex/third-wave-card-art` starts from current main `bca3663` (PR #66).
All six missing paintings now have 1536 × 1024 source PNGs beside their exact
existing prompts in `media-sources/storybook/cards/prompts.json`. Generated
with the built-in image tool using `knight_errant.png` as the style reference;
no API/CLI fallback. All 27 distinct cards now have optimized 600 × 400 WebPs.
The pipeline regenerated only the six new runtime files; earlier art is intact.
Runtime metadata enables the paintings in hands, previews and card animations,
with the existing vector emblems retained for high contrast or failed loads.

`SiteRemains.svelte` replaces the two minimal board marks with a broken cream
stone arch, chimney, rubble and ivy for permanent ruins, and a charred open
foundation with embers for a temporarily razed site. Distinct silhouettes
carry the meaning without relying on colour. Both are static SVG, fit inside
the existing site hit area, and retain the existing accessible labels and
inspector explanations. No rules, save schema or targeting changes.

The deck-completeness test was observed failing before enabling the new art.
Validation: `pnpm check` passes (typecheck, lint, 1,457 unit/integration tests,
map regeneration checks, production build and server smoke test). The first
run timed out in an unchanged map-validation test while browser tests ran;
the complete rerun without that competing suite passed. All 25 relevant
card-art, offensive-card and board-art browser tests pass, including phone
layouts and high-contrast emblems. A separate disposable browser save verified
all six paintings in the hand, the large Siege Engines preview, both site
silhouettes at zoom, and both inspector explanations. The user's game tab
and saves were left untouched.

PR #67: https://github.com/L-K-M/ManorsAndMenaces/pull/67.
Implementation and local verification are complete. All CI checks passed on
`8945e6a`, including the full Playwright suite and Linux Tauri compilation.
On September 27 the user explicitly authorized sending this PR's code diff
to Z.ai, explaining that they configured it to review PRs. That resolves the
earlier export restriction for this PR; do not ask again for the same review.
The PR is ready and the configured review has been requested. Next: inspect
completed feedback and the latest checks, address applicable important
findings, and merge under the repository's review stopping rules.

## The Dowager: historical checkpoint before September 29

The Dowager (spec §19.28, a Hero: build a Manor beside your own Stronghold)
brings the deck to 28 distinct cards. At this checkpoint it had no painting. Its prompt
is recorded in `media-sources/storybook/cards/prompts.json` in the second and
third waves' style (`knight_errant.png` as the style reference, a 1536x1024
original): an elderly dowager taking tea on the doorstep of her new cottage
while her family peers out of the stronghold across a short lane. Until the
PNG exists the card shows its Hero emblem (`CardGlyph.svelte`), and
`apps/web/src/lib/cardPaintings.ts` lists it so that no image is requested.
When the painting lands, follow the third wave's steps above: save the PNG,
run `node tools/generate-card-art.mjs`, remove the card from that list and
add it to the table in `media-sources/storybook/cards/README.md`.

Her Manor is an ordinary Manor on the board; no new board marks were needed.

## Open Sites

An empty Site where a Manor may still be built (spec §47.3) keeps the cream
empty-site dot and gains a dashed plot ring in the board's dark ink over a
faint cream wash, like a surveyor's staked-out plot; every other empty Site
shrinks to a small muted dot. The ring scales up to 1.6x when the board is
zoomed out (Trading Posts go to 2.2x), so it stays readable on a phone
without covering the board in rings. It hides on a highlighted Site, whose
target ring takes its place, and dims with other non-targets while a tool is
armed. High contrast draws it in black. Checked at 1400x900 (whole island
and three zoom steps) and at 390x844.


## September 29: The Dowager and illustration coverage

Branch `codex/dowager-art-audit`, based on fresh main `07267fa`. The Dowager
was the only current card without a painting. Generated her existing exact
prompt with the built-in image tool and `knight_errant.png` as the style
reference. Saved the 1536 × 1024 original as
`media-sources/storybook/cards/the_dowager.png`; the existing generator derives
its 600 × 400 WebP. Enabled it through the shared card-art metadata so hands,
reading views and play flourishes all receive it. Existing high-contrast and
failed-load emblems remain in place. No rules or save changes.

Inventory audit: all 28 cards and 12 quests have source and runtime paintings;
all six rival portrait mappings, five Menaces and five landmark types have
runtime art. Board holdings, banners, terrain and site remains intentionally
use their existing vector designs. The newer Sealed Charges were a separate
gap: their choices and held-goal panels had only a generic seal and text.
All 17 now show matching existing art through `chargePaintings.ts` and
`ChargeArt.svelte`: landmark and Menace miniatures, resource Quest scenes,
and paperwork/trade/prophecy card scenes for deeds. These are reused goal
illustrations, not 17 new paintings. Images only mount where the viewer may
see the goal, retain the seal for high contrast or failed loads, and use
BASE_URL for subpath hosting. Compact framed thumbnails preserve room for
the goal description and Keep/Recommission buttons.

The deck completeness regression failed specifically for The Dowager before
the fix. Added content-driven asset checks for quests, Menaces and landmarks
across published maps. Desktop/phone portrait and reading-view tests now include
The Dowager. All six asset tests and 11 card-art browser tests pass, along
with lint and full typecheck (zero errors/warnings). Visually inspected the
rendered reading card: painting and all rules/flavor text fit cleanly. The
user's existing game tab and saves were untouched. Four Sealed Charge browser
checks pass, including normal, high contrast and failed images, privacy
curtains, and phone-width dialogs; the first art assertion failed before the
implementation. Inspected desktop/phone choices and the held-goal panel.

PR #74: https://github.com/L-K-M/ManorsAndMenaces/pull/74. First review found
no confirmed important defect. Kept the explicit card-completeness checkpoint
because the user asked to close all art gaps; runtime pending-art handling
remains useful when a future feature explicitly defers art. Added inexpensive
non-empty inventory guards suggested by review. Both generated binaries are
tracked and their browser decode is verified. Next: CI and review on the
Sealed Charge additions, then merge.


Final CI caught one stale assertion in the existing Dowager gameplay test:
it explicitly required no image while her painting was pending. Updated it
to require the decoded 600px painting, retaining the entire play/build
scenario. The other 214 browser cases passed. Two review rounds completed
without confirmed important defects; the remaining seal-duplication suggestion
is cosmetic. Strict TypeScript already rejects an unhandled future ChargeGoal
variant (verified with a temporary compiler probe), so the suggested default
branch was unnecessary. Next: verify the updated gameplay test and await CI
on the final test correction before merge.

The local gameplay rerun also exposed a pre-existing, layout-dependent test
expectation: clicking a ruined Site with the Manor tool armed now opens the
refusal dialog (PR #72), while an unarmed click opens the inspector. The test
expected inspector wording in both cases. It now checks the matching message
for the tool state, preserving the prohibition and unchanged Holding counts.
No production gameplay change was needed.

## October 2 checkpoint: distinct victory and defeat audio

Every `game_won` previously played the descending PIZZI07 jingle. Victory now
uses Kenney's rising PIZZI10; defeat retains PIZZI07. Both sources are CC0,
with provenance and recipes in `media-sources/audio/`. Online results use this
client's seat; shared devices celebrate any human winner. All-computer games
have no personal outcome cue. Both end cues bypass routine sound throttling.

Five regression assertions failed before the fix. All 20 soundscape tests,
1,712 unit/integration tests, 13 audio/offline browser checks, source-hash
validation, the FFmpeg dynamics regression, typecheck, lint and production
build/server smoke checks passed. Subjective listening remains unverified.

## January 1, 2027 checkpoint for board visibility

On wide screens the five resource counters now sit at the right of the
turn row. This keeps the southern coast clear without changing the camera
scale or shrinking Site targets. At large text sizes in a narrow dock the
phase indicator shows the current phase. Phones and landscape rails keep
their existing resource row. Harvest tokens fly to the counters in the
dock even when the Players panel shows a second set.
