// Texts only the rules dialog ("How to play") and the tutorial coach use.
// Loaded as their own chunk only when one of them is opened
// (apps/web/src/lib/i18n.ts ensureLazyTexts), so the first view does not carry
// them. Keep this file out of the eager content chunk: vite.config.ts's
// content group excludes it, and it is imported dynamically via the
// "@manors-menaces/content/lazy" subpath export.

export const EN_LAZY: Record<string, string> = {
  // ---------------------------------------------------------------- tutorial (§55)
  "tutorial.1": "Holdings (Manors and Strongholds) each raise Banners — flags you plant in neighbouring Regions.",
  "tutorial.title": "Tutorial · {current}/{total}",
  "tutorial.wait": "Not your turn yet — the task stays here until you can act.",
  "tutorial.task.1": "Place your first Manor on a highlighted Site, then a free Route.",
  "tutorial.task.2": "Place your second Manor and its Route. You'll receive a resource from each Region it touches.",
  "tutorial.task.3": "Select each of your flags, pick a highlighted Region for it, then confirm your Banners.",
  "tutorial.task.4": "Look at the Next Harvest box — that's exactly what you'll get next turn. End your first turn: click “Assign Banners”, then “End Turn”.",
  "tutorial.task.5": "Regions show capacity pips. When the AI has Banners next to your Holdings, the Royal Writ lets you send them home (1 Essence + a bribe).",
  "tutorial.task.6": "The Toll Troll blocks its Region. Use “Hire a Warden” (1 Essence + 1 Grain) to move it onto someone else's Banner.",
  "tutorial.task.7": "Build a Route (1 Timber + 1 Stone) toward a free Site, then a Manor (1 Grain + 1 Timber + 1 Stone). Use the Market if you're short.",
  "tutorial.task.8": "Upgrade a Manor to a Stronghold (2 Grain + 2 Iron) for another Banner and +1 Renown.",
  "tutorial.task.9": "In the standard game, Royal Quests and cards add more ways to score. You're ready — play on to {target} Renown!",
  "tutorial.2": "A Banner chooses what you'll harvest: plant it on a forest and you'll get Timber.",
  "tutorial.3": "Resources arrive at the start of your next turn. No dice — you always know what's coming.",
  "tutorial.4": "Most Regions fit only one Banner. Claim good ones before your rivals do — or send theirs home with a Royal Writ.",
  "tutorial.5": "Routes expand your network. You can only build new Manors at the end of your own Routes.",
  "tutorial.6": "Menaces change the local rules: the Toll Troll stops a Region producing at all.",
  "tutorial.7": "Cards and Wardens move Menaces and Banners — ideally onto somebody else's problem.",
  "tutorial.8": "Royal Quests are public goals worth Renown. Claim them before anyone else does.",
  "tutorial.9": "Manors are worth 1 Renown and Strongholds 2. Reach the target Renown (shown next to each player) to win!",
};
