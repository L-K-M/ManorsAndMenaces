# Changelog

## 0.5.0 - 2027-01-01

- Choose The Crescent Lagoon or The Narrows when starting a game. Both
  islands have their own coastlines. Random draws still use the original
  islands, so a familiar seed gives you the same board.
- Watch a finished local match again from the results or a saved game.
  Step through moves, jump between rounds or change the playback speed.
- The results screen now applies the game’s tie-breaks to the runners-up
  as well as the winner.
- Named computer rivals have distinct playing styles. Use **Skip to my
  turn** to speed through their moves. Resuming a local save now picks up
  the computer players’ decisions where you left off.
- You can leave an online match permanently. A computer takes your seat
  so the others can keep playing. If the last human leaves, the server
  deletes the match and its history.
- Online games reconnect sooner when your connection returns and show
  whether a move went through.
- On wide screens, resource counters now sit beside the turn indicator,
  keeping the island clear. Route patterns and emblems distinguish owners
  even when their colours look alike.
- Keyboard players can jump straight to the actions, and screen readers
  announce changes to Banner placements.
- New Game remembers your setup. The game waits to load the board and
  rules until you open them, keeping the initial download smaller.

## 0.4.2 - 2026-12-28

- The Flatpak shows a desktop notification when it is your turn or an online
  match is over while its window is hidden. Its sandbox held them back.
- The README says how to install each Linux package.

## 0.4.1 - 2026-12-28

0.4.0 was tagged but never published, because a check of its Windows installer
failed. This release has everything listed there.

- The AppImage starts on distributions with a recent Mesa, such as Fedora 45.
  An old Wayland library inside it left the window empty there.

## 0.4.0 - 2026-12-27

- The Flatpak can reach a game server, so online matches work in it. It also
  carries its description and version, so software centers and `flatpak list`
  show them.

- Giveaway puzzle keys (GIVEAWAY_KEY): a website game can now gate its
  invite prizes on a puzzle answer that never ships with the site. The
  site sends the key it computes for what the player did, the server
  compares it against the configured key in constant time, and a
  network (an IPv6 /64) gets five wrong keys per day, everyone together
  200 (403 GIVEAWAY_KEY, then 429 GIVEAWAY_TRIES), so the answer cannot
  be guessed quickly. See docs/invites.md.

- Invite giveaways for the operator's website (GIVEAWAY_INVITE and
  GIVEAWAY_ORIGIN on an invite-only server): a page on your site can call
  `POST /api/giveaway` to mint a personal invite for each winner. The
  sponsor invite's own quota caps the giveaway in total, each client
  network gets one invite a day, and browsers may call it only from the
  configured website's origin. See docs/invites.md.

- Setup draft rotation (ruleset 0.11.0): in a three-player game the seat
  that opens the initial placement draft is drawn at random instead of
  always being the first player, so an island's strong draft slots no
  longer land on the same seat every game. On The Greenvale — whose
  layout favours the third seat — its win rate in AI-vs-AI sweeps falls
  from ~60% to ~40%; the drawn-island aggregate stays flat. Banner
  assignment still runs in reverse draft order. Two- and four-seat games
  are unchanged: there a fixed snake measured better. Saved games and
  running matches keep the order they started with.

- First-player compensation (ruleset 0.10.0): in a three-player game the
  later seats begin with extra supplies — 1 Timber for the second seat,
  1 Timber and 1 Stone for the third (1 Timber each in the Core rules) —
  and a two-player Standard or async game finishes its round once someone
  reaches the goal, so both seats take the same number of turns. Measured
  by AI-vs-AI sweeps on drawn islands: seat win rates move from
  43/33/24% to 33/35/33% (3 players) and 54/46% to 50/50% (2 players);
  four seats needed nothing.
  Saved games and running matches keep the rules they started with.

## 0.3.0 and earlier

- Competitive turn-based fantasy strategy board game for 2–4 players: roads,
  manors, Banners (no production dice), Royal Writs, Wardens, knights,
  wizards, trolls and dragons.
- Play modes: hot-seat pass-and-play, humans vs. AI (easy/normal/hard), and
  online private matches (live or asynchronous) with invite links.
- Rules engine with a content package and the generated Greenvale map;
  heuristic AI and a balance simulator; Warden guard rules.
- Ten new cards bring the deck to 40 (ruleset 0.5.0): Changeling, Fire
  Bolt, Dragon's Landing, Transmutation Magic, The Plague, Robin of the
  Glade, The Unreliable Bard, Treasure Hunter, the Royal Insurance Policy
  (the first Charter, kept face up in front of you) and Ragnarök, which
  waits outside the deck until someone is within 3 Renown of victory and
  then lets a leader end the game at once. A third Counterspell keeps pace
  with the new Spells. The balance simulator reports per-card plays and
  the new cards' effects.
- Six offensive Spells bring the deck to 51 (ruleset 0.7.0): Disgrace
  (the leader loses 1 Renown for good), Siege Engines (a Stronghold at
  the end of your Route drops to a Manor), Raiders (a Manor at the end of
  your Route burns, and only its owner may rebuild there for a turn),
  Stolen Glory (take 1 Renown from a rival ahead of you), Siege Fireball
  (burn a leading rival's Manor and leave its Site in ruins for good) and
  Sabotage (an opponent loses 2 Grain). A fourth Counterspell keeps pace,
  and the Royal Insurance Policy now covers every card that costs Renown.
  The AI plays them against the leader, the board marks ruined and razed
  Sites, and the cards show their type emblem until they are painted.
- The AI no longer reads hidden information: it plans on what its player
  can see and weighs each Spell by the chance a rival holds a Counterspell.
  It values each card by what it tends to be worth, so it buys and plays
  cards two to three times as often, uses Fog of Confusion and Very Minor
  Prophecy, and discards its weakest cards. It saves for cards only once
  its opening is built, which keeps the first seat's lead from growing.
- Every game ends after round 30 at the latest, and the most Renown wins
  (ruleset 0.8.0). The round shows as "Round n of 30" and tells how the
  game ends, the game announces rounds 29 and 30, and New Game and the
  lobby say when the board usually fills before the chosen goal. Games
  saved earlier play on without the limit; "Play again" adds it.
- Ending a turn warns when your Banners could harvest more next turn: a
  Banner left at home, or one under the Toll Troll or the Young Dragon,
  while a better Region has room. The warning lists the moves and can
  place the Banners for you; a setting turns it off. It stays quiet when
  the game ends before your next Harvest.
- The Crown's Levy (ruleset 0.9.0), in every Standard and async game: once
  the Quest deck runs out, or by round 16, each round the King's Marshal
  names a resource, and each player may pay 5 of it once a round for 1
  Renown, or 2 at goals of 25 and 30. The five resources come in a random
  order, each once before any repeats and never one two rounds running,
  and the next round's Levy is always known. The Quest panel shows the
  Levy with a button that says why it is unavailable, a chip by the round
  number names it, and the AI saves and trades for it. Games created
  before 0.9.0 play on without it; "Play again" adds it.
- The Dowager, a Hero ×2, brings the deck to 53 cards (ruleset 0.9.0): at
  full cost she builds a Manor at the far end of your Route from one of
  your Strongholds, next to your own Holdings but never a rival's.
  Raiders' rebuild window works for her Manor, and for a Manor of yours
  burned beside it, too. The AI plays her where no ordinary Manor fits,
  and the card shows its Hero emblem until it is painted.
- Sealed Charges, an option on New Game and in the online lobby (ruleset
  0.9.0): every player keeps 1 of 2 secret goals (reach a landmark, hold
  Banners in several Regions of a resource, or deeds such as 3 Royal
  Writs or 2 moves of a Menace). A goal you meet is revealed at your End
  Turn for 2 Renown. At goals 25 and 30 you draw again after a reveal,
  and once per game you may pay 1 Essence to trade your Charge in. Rivals
  see only that you hold one. The Banner warning never suggests moves
  that would unmeet a Charge your Banners meet.
- The Crown's Voice, an experimental option for local games (ruleset
  0.9.0), under Advanced on New Game. From the first round that begins
  with the Quest deck empty (round 1 in the Core rules), the Crown favours
  Might, Roads or Plenty each round. As the round ends, rival Holdings
  that touch the same Region compare their scores in that virtue, and
  the higher wins 1 Favour, which counts as Renown, from the rival or
  from the Crown's purse of 15, at most 2 a round. The top bar names
  this round's virtue and the next, and a tap tells how each one scores.
- Svelte/SVG web client and an online server, with Playwright E2E tests
  covering create/join/setup across two browsers.
- Tauri desktop shell (macOS universal, Linux, Windows) and an unsigned
  universal Android APK; static web bundle and single-file server bundle.
- Docker deployment with compose, plus CI, an on-demand installer Build
  workflow, tag-driven releases with a test gate, and a server container
  image on ghcr.io.
