# Auto category: play style + genre bucket

How the Add game wizard turns a metadata pick into one `Playable:` category, and why the
defaults changed after the Brawlhalla report (it was filed as "Singleplayer Combat" — a free-to-play
competitive brawler).

## What the data says

| Source | What it is | Worth for genre / mode |
| --- | --- | --- |
| Steam store genres (`Action`, `Adventure`, `RPG`, `Indie`, `Free To Play`…) | Publisher-set broad labels | Weak: most action games carry the same 3–4 words; `Fighting` is often missing (Brawlhalla's live genres are only `Action, Indie, Free To Play`) |
| Steam categories (`Single-player`, `PvP`, `Shared/Split Screen`…) | Feature flags | Trustworthy for "is it multi/local at all", useless for "is Single-player the real mode" — almost every game lists `Single-player` (Brawlhalla: `Single-player` + `PvP` + `Online PvP` + `Shared/Split Screen Co-op` + `Cross-Platform Multiplayer`) |
| SteamSpy / Steam user tags | Crowd-voted tags with vote counts, the same list SteamDB shows | Strongest signal: hundreds of voters, a long tail of specific tags (`2D Fighter`, `Elden Ring`-style `Souls-like`, `Creature Collector`…), and the counts let us weigh agreement instead of position |
| IGN genres + features | Editorial genres plus feature phrases (`Offline Versus Multiplayer`, `Online Versus Multiplayer`, `Cross-Platform Play`) | Good fallback when there is no Steam page, and a free second vote for mode |

Measured on the owner's pre-wipe Playnite library (79 games, real `Playable:` categories) and a
30-title live sample pulled from `/api/how-to-play` (tags + vote counts):

- Genre bucket v2 (curated weights + rank curve) already matched **75/76** labelled games
  — the bucket was not the bug; the **mode** was.
- Mode from categories alone (`Single-player` first) mislabels every online game that also ships
  a practice mode (Brawlhalla, plus every free-to-play shooter with an offline range).
- SteamSpy votes for Brawlhalla: `Multiplayer` #2 (3 083 votes), `Fighting` #3, `Local Multiplayer` #7,
  `Co-op` #10, `Local Co-Op` #11, `Online Co-Op` #13, `4 Player Local` #15, `e-sports` #16 — 7 of the
  top 16 tags are multiplayer/local/competitive. Co-op campaigns with a solo mode (Palworld,
  Borderlands 4, Cuphead, BattleBlock Theater, Human Fall Flat, Terraria) also list `Multiplayer`
  or `Co-op`, so a single "multiplayer present" test is not enough.

## Play style (`services/providers.py` → `_steam_play_style(categories, tags)`)

Score the evidence, do not trust priority:

- **Tags** (`PLAY_STYLE_*_TAGS`), weighted by the same popularity curve the genre buckets use
  (`#1 ×1.25 → tail ×0.35`, `_tag_rank_factor`):
  - multiplayer: `Multiplayer 2.0`, `MMO / Massively Multiplayer 2.5`, `PvP 1.2`, `Competitive 1.2`,
    `e-sports 1.2`, `Battle Royale 1.2`, `Team-Based 1.0`, `Co-op / Online Co-Op 1.0`
  - local: `Local Multiplayer 1.4`, `Local Co-Op 1.4`, `Shared/Split Screen 1.2`, `4 Player Local 1.0`, `Party Game 1.0`
  - single: `Singleplayer 3.0`
- **Categories**: +1 for each family present (`Single-player`, multiplayer set, local set).
- **Decision**
  - No `Single-player` category → the old category precedence (shared/split screen → `local/coop`,
    otherwise `multiplayer`), now with the competitive sub-mode.
  - `Single-player` listed → `lean = multi + 0.75 × local − single`.
    - `lean ≥ 6.0` or an MMO/`Massively Multiplayer` tag → **multiplayer**.
    - Otherwise → **singleplayer** (co-op campaigns keep their solo mode).
  - Sub-mode: `competitive` when `Competitive`, `e-sports`, `Battle Royale`, `Arena Shooter`, `MOBA`
    or a `PvP` tag in the top 8 appears; else `casual`.

Calibration on the live sample (all 30 titles, `/api/how-to-play` responses):

| Title | lean | result |
| --- | --- | --- |
| Brawlhalla | 6.71 | multiplayer / competitive (was singleplayer) |
| Riders Republic | 5.18 + `Massively Multiplayer` | multiplayer / competitive |
| Human Fall Flat | 5.38 | singleplayer |
| BattleBlock Theater | 5.24 | singleplayer |
| Palworld | 3.86 | singleplayer |
| Cuphead / Terraria | 3.61 / 3.26 | singleplayer |
| Elden Ring | 1.25 | singleplayer |
| Call of Duty: Black Ops III | 1.41 | singleplayer |
| Counter-Strike 2 / Apex Legends | no `Single-player` | multiplayer / competitive |
| THE FINALS / Deadlock | no `Single-player` | multiplayer / casual |
| Gang Beasts / Stick Fight | no `Single-player`, local categories | local / co-op |

Known ceiling: the 6.0 threshold and the weights are calibrated on this sample; a new
multiplayer-first game that the crowd tags weakly can still land on singleplayer. The wizard shows
the pick as a pre-selected mode card, so the user can flip it in one click.

`/api/how-to-play` now returns `tagVotes` (`{tag: votes}`, most-voted first, top 16) beside `tags`, so the
launcher can weight genre evidence by vote share without extra requests. Existing caches were
purged (`howto:%`) after the deploy.

## Genre bucket (`src/shell/categories.mjs` → `smartGenreBucket`)

v4: the one broad **Combat** bucket is gone. It held 23 of the 79 backup games — fighters, shooters,
souls-likes and open-world action in one row (Brawlhalla next to CS2 next to Elden Ring). Asked how
far to split it, the owner picked the most granular option: **five buckets**. Each is still chosen by
evidence-weighted scoring (curated tag weights × popularity, genre labels low, unknown tokens fall
back to regexes):

| Bucket | Win signals (tags, then genres) | 79-game backup lands |
| --- | --- | --- |
| 🎯 **Shooter** | `FPS 10`, `Shooter 9`, `First-Person Shooter 10`, `Third-Person Shooter 9`, `Looter Shooter 10`, `Hero Shooter 9`, `Arena Shooter 9`, `Horde Shooter 8`, `Battle Royale 6`, `Bullet Hell 4`, `Military 3`, `First-Person 2.5`; genre `Shooter 9` | Atomic Heart, Borderlands 4, CoD MW2/MW3/MW4, Black Ops III, CS2, Deadlock, Far Cry 4, High On Life 1–2, S.T.A.L.K.E.R. 2, THE FINALS, VOID-BREAKER (14) |
| 🥊 **Fighting** | `Fighting 11`, `2D Fighter 11`, `Platform Fighter 11`, `Versus Fighting 10`, `Arena Fighter 10`, `Brawler 7`, `Beat 'em up 6`, `Spectacle Fighter 7`, `Martial Arts 4`; genre `Fighting 10` | Avatar Legends, Brawlhalla, Fraymakers, Gang Beasts, Invincible VS, JUMP FORCE, Stick Fight (7) |
| 💀 **Souls-like** | `Souls-like 12`, `Action RPG 4`; genre `Soulslike 12` | Black Myth Wukong, Elden Ring, Nightreign, Mortal Shell I–II, Phantom Blade Zero (6) |
| ⚔️ **Hack & Slash** | `Hack and Slash 10`, `Character Action 10`, `Musou 9`, `Action Roguelike 5`, `Combat 3`, `Action RPG 2`; genre `Hack and Slash 10` | no backup game yet — Hades-like metadata lands here (tested); the God of War rows stay Story Rich because `Story Rich` is their #1 tag (Story Rich bucket unchanged) |
| 🧭 **Action-Adventure** | `Action-Adventure 9`, `Action 1.5`; genres `Action 1.2 + Adventure 1.2 + RPG 0.4` | 007 First Light, AC Black Flag, AC Shadows, BombSquad, Crimson Desert, GoW III, Horizon Zero Dawn, MGS Snake Eater, Mafia, PRAGMATA (10) |

- **Brawlhalla** → 🥊Fighting (Fighting + 2D Fighter outscore Platformers) — no longer next to CS2.
- **CoD MW2/3/4, High On Life, S.T.A.L.K.E.R. 2** move from Story Rich to Shooter: their `FPS` #0
  tag now beats the mid-ranked Story Rich tag that used to take them (a side-effect fix).
- **Horror, Story Rich, Strategy, Racing, Platformers, Puzzle, Survival, Adventure, Open World,
  Deckbuilders** keep their scoring; Adventure keeps point-and-click / narrative titles while
  Action + Adventure genre games (007, MGS, Mafia, AC) go to Action-Adventure.
- **Vote-share weighting** stays: with `tagVotes` from the service a tag's strength is its share of
  votes (`share × 17`, clamped 0.35–2.4), else the rank curve (`#1 ×1.25 → tail ×0.35`).
- **Confidence** stays: the pick carries `runnerUp` + `margin`; when the runner-up is within 15% the
  Review select reads `Auto (Fighting, close with Platformers)`.

Simulation on the 79-game backup (labels from its own stored genres + tags):

| Bucket | Games | | Bucket | Games |
| --- | --- | --- | --- | --- |
| Shooter | 14 | | Horror | 10 |
| Action-Adventure | 10 | | Story Rich | 10 |
| Strategy & Management | 9 | | Fighting | 7 |
| Souls-like | 6 | | Driving & Racing | 4 |
| Platformers | 3 | | Puzzle | 2 |
| Survival, Adventure, Open World | 1 each | | no signal | 1 (Bad North) |

## Audit upgrades (2026-12-27): new buckets, evidence sources, appid guard

The installed library was audited against Steam's store metadata, SteamSpy crowd tags and SteamDB
(app pages for Deadlock, THE FINALS, Happy Wheels, Tiny Glade, Fraymakers, The Farmer Was Replaced,
Phantom Blade Zero, ROUTINE, Resident Evil 4, Gang Beasts, Palworld, Your Only Move Is HUSTLE,
Dishonored 2, RDR2, How to Fish, Angler, DREDGE). Four gaps came out of it:

1. **Taxonomy gaps** — Music 🎵, Sports ⚽, Party 🎉, Roguelike 🎲 (shipped with the Edit-game
   discoverability pass) and **Sandbox 🧱** (`Sandbox 8`, `Building 7`, `Design & Illustration 9`,
   `Level Editor 5`; genre `Sandbox 8`; regex `/sandbox/i`, `/design & illustration/i`). Deliberately
   no `Relaxing`/`Cozy` weight — those tags are on half of Steam and pulled 19 unrelated games into
   the bucket in the library-wide simulation.
2. **Weights re-tuned from the audit** — `Souls-like` tag 12 → 15 (Phantom Blade Zero's Souls-like
   #7 tag now beats Hack & Slash), `Psychological Horror` and `Survival Horror` 6/7 → 8/8 (ROUTINE
   moves off Story Rich), `Stealth` 8 → 10 / `Spy` 3 → 4 / `Thief` 3 → 4 (Dishonored 2 keeps a
   comfortable Stealth margin over buried Story Rich), `Fishing 5` / `Hunting 4` tag + genre weights
   inside Sports (Angler → Sports; DREDGE stays Horror — verified in `tests/categories.test.mjs`).
3. **Data sources** — `providers.steam_tag_votes` fell back to nothing when SteamSpy had no data
   (19 of 79 installed games). It now parses `InitAppTagModal(...)` from the Steam store page for
   the same popular-tag list + counts SteamDB shows (`_steam_store_tag_votes`), which covered 11 of
   those 19. `GENRE_HINTS` gained music/sports/party/roguelike/sandbox entries for wizard
   pre-ticking.
4. **Wrong Steam appid** — `resolveGameMetadata` / background enrichment trusted IGN's embedded
   `steamAppId` (an HLTB mapping) and linked wrong Steam apps: Tiny Glade → Age of Mythology, The
   Farmer Was Replaced → BOOK OF HOURS, Fraymakers → Revita — pulling wrong genres, tags and
   artwork. `verifiedHowToPlay()` now rejects an appid whose returned Steam name doesn't match the
   library title and retries by name; `buildEnrichment` no longer links `ign.steamAppId` at all.
   Existing rows were repaired (links, genres, tags, artwork) in the audit migration.

Audit result on the 79 installed entries (backup `mysweetlauncher.db.bak-audit-2026-12-27T1539`):
13 genre re-buckets + osu! → Music, 2 wrong-appid games re-categorised, 1 missing `Playable:`
(GoW III Remastered) added, Deadlock / THE FINALS / Fortnite moved to Competitive. Notable moves:
Fraymakers → Fighting, Gang Beasts → Party, Tiny Glade + Happy Wheels → Sandbox, RE4 + ROUTINE →
Horror, Palworld → Survival, 007 First Light → Story Rich, PRAGMATA + How to Fish → Shooter.
Known edge (superseded by round 8 below): How to Fish's Steam crowd tags put Shooter/FPS above
Fishing, so it landed in Shooter then; after Fishing moved to Simulation it is Simulation.

### Dynamic enforcement (why the audit findings cannot silently return)

- **No code path links IGN's `steamAppId` any more.** Enrichment, Edit game's metadata pick
  (`applyMetadataPick`), the Add-game wizard and artwork fallback all go through
  `verifiedHowToPlay` / a verified appid: a howto payload whose Steam name conflicts with the
  chosen game's title (`steamNamesConflict`, lenient on ®/Edition/Season suffixes) is rejected,
  the lookup is retried by exact name, and only the confirmed appid is used for tags, links and
  artwork. A trusted link appid is only replaced when a name-verified *different* appid exists.
- **Existing wrong Steam links self-heal.** `auditSteamLinks()` (Layout, at most weekly, beside
  the startup enrichment pass) verifies every stored Steam link against Steam's store item names
  via the batched `IStoreBrowseService/GetItems` call (`msp:library:steamAppNames`). For a
  conflicting link with a name-verified replacement it rewrites the link, removes auto artwork,
  clears the enrich mark, and schedules an enrichment pass that refills tags/category/artwork.
  Unresolvable conflicts (renamed/nickname entries) are left alone.
- **Stored categories follow fresh metadata.** `buildEnrichment` re-derives an automatic
  built-in `Playable:` bucket whenever a Steam howto payload arrives (vote-weighted, mode
  preserved) and keeps typed custom buckets or manual category edits untouched; without fresh
  Steam evidence it leaves the stored bucket alone. `applyMetadataPick` now passes `tagVotes`
  into its re-derivation too.
- **Tag gaps are fetched from the store fallback going forward.** `steam_tag_votes` falls back to
  the Steam store page's `InitAppTagModal` counts when SteamSpy is empty, so new/readded titles get
  weighted tags at enrichment time. The 9 installed games with no tags in either source are recent
  titles whose store pages carry no user-tag list yet (genre labels still classify them; God of War
  III Remastered is not on Steam).

## Library hub: three play-style rows

Multiplayer is a play style, not a genre: a multiplayer game is **Casual** or **Competitive** and
carries no genre bucket — genres only classify singleplayer and local games.
`smartPlayableCategory()` / `playableCategories()` return the plain mode category for `multiplayer`
(no genre part), and the wizard hides its genre chips, its Review genre row and the bucket select.

The hub home is three play-style rows (Smart collections and Store stay):

- **Multiplayer** — the `Casual Multiplayer` 🐉 and `Competitive Multiplayer` 🐦 cards (plus a bare
  `Multiplayer` 👥 card for categories with no sub) — keys `mode:multiplayer:casual`,
  `mode:multiplayer:competitive`, `mode:multiplayer`. Which one a game sits in is the user's call
  (wizard sub chips, or Edit game → Categories).
- **Singleplayer** — genre cards scoped to singleplayer games: keys `genre:singleplayer:<Genre>`,
  ordered by game count then name; a singleplayer game without a genre falls back to
  `uncat:singleplayer` (title Uncategorised).
- **Local** — genre cards scoped to local games: keys `genre:local:<Genre>`, with the same
  `uncat:local` fallback for a genre-less local game; hidden while empty.

`deriveHub()` returns `hub.rows = { multiplayer, singleplayer, local }`; `collectionByKey()` resolves
those keys. `hub.modes` / `hub.modeTitles` and `hub.playstyle` (the global genre list used by the
chips row and the smart-rule pick list) stay. Multiplayer categories never lend a genre facet, and
`hub.uncategorised` now only counts games in neither a genre nor a multiplayer bucket. Tiles in a
multiplayer collection show `Casual` / `Competitive` under the cover; card sub-lines name the games
inside (`Deadlock · THE FINALS`).

Migration **v14 `multiplayer-no-genre`** strips the genre part from legacy multiplayer `Playable:`
categories: it renames the category in place when the genre-free name is missing (keeps the row id and
guid — filter presets reference category guids), otherwise moves the games onto the existing
genre-free row and drops the emptied one; orphan rows with no games are deleted without spawning a
replacement. The same rule is in `scripts/rebucket-categories.mjs`: it rebuilds a multiplayer
category even when its genre is a current bucket (rename in place / merge). Live DB after it (7
games): `👥Multiplayer 🐉Casual🐉` (Deadlock, THE FINALS), `👥Multiplayer 🐦Competitive🐦` (CS2,
Brawlhalla); singleplayer rows unchanged (Adventure 1, Shooter 1, Strategy & Management 1); Local
row empty → hidden; the zero-match "Untouched shooter" smart card is hidden from the home row
(still reachable through the chips row).

### Migrating existing rows (`scripts/rebucket-categories.mjs`)

Categories are stored text, so existing `Playable:` strings keep whatever bucket they were built with.
`node scripts/rebucket-categories.mjs [db]` copies the DB to `<db>.bak-rebucket-<stamp>`, then for
every Playable category whose genre is **not** in the current GENRES vocabulary re-scores the game
from its stored genres + tags (`smartGenreBucket`) and rebuilds the category via
`playableCategories({mode, sub, genres: [bucket.id]})`; games move to the new category and retired
categories with no games left are deleted. Idempotent (current buckets are skipped). Tests:
`tests/rebucketCategories.test.mjs`. Run on the live DB 2026-12-22: 5 games re-bucketed (Brawlhalla →
Fighting, CS2 / BO3 / Deadlock / THE FINALS → Shooter), 3 retired Combat categories removed.

## IGN-only suggestions (`suggestFromMetadata`)

Non-Steam titles now vote the same way: local (`Offline Versus`, `Local Co-op`, `Split Screen`,
`Local Multiplayer`) and multiplayer (`Online Versus`, `Multiplayer`, `Co-op`, `Online Co-op`) each
add a vote, single-player adds one, a versus/PvP/competitive feature marks the multiplayer
competitive sub-mode. Local phrases are stripped before the multiplayer test (so "Offline Versus
Multiplayer" alone is local), primary multiplayer evidence (`Multiplayer`, `Online Versus`) weighs 1.5
against 1.0 for a co-op mention, and ties go local first, then singleplayer — "Single-player +
Multiplayer" with nothing else stays singleplayer, the same conservative tie as the Steam path. The
wizard also falls back to this when a Steam page exists but has no play-style categories.

## Broad Library cards + precision layer

The automatic Library card is always a **broad GENRES bucket** (`src/shell/categories.mjs`). Broad
navigation beats thin subgenre slices: Borderlands 4 and Call of Duty MW4 both land in **Shooter**,
not one-game Looter Shooter / Tactical Shooter cards.

- **Promoted first-class buckets:** Tower Defense, Roguelike Deckbuilder and Metroidvania sit beside
  Shooter, Puzzle, Driving & Racing, Souls-like, etc. Roguelike Deckbuilder requires both roguelike
  and deckbuilding evidence (combo bonus); Metroidvania outweighs Platformers when tagged; Tower
  Defense outweighs Strategy & Management.
- **Signatures are precision-only:** `SIGNATURES` / `matchSignature()` stay for smart-collection
  rules and explicit manual overrides. They never create automatic cards. Evidence is
  order-independent (tagVotes share when present, flat weight otherwise); facets match whole
  normalised labels, not substrings.
- **Multiplayer:** play style only — `Playable: 👥Multiplayer 🐉Casual🐉` / `🐦Competitive🐦`; no
  genre or Signature part, and the hub Multiplayer row shows only Casual/Competitive cards.
- **Smart collection rules:** `In stored genre`, `Has tag`, and `Signature is` evaluate the stored
  metadata/user genres + tags (or the derived Signature) so users can build personal collections
  like Looters, Physics Brawlers, or Cartoony + Explosives. Explorer games carry `storedGenres`,
  `tags`, and `signature`; the hub exposes option lists (`storedGenreTitles`, `tagTitles`,
  `signatureTitles`).
- **Manual override:** a user-typed custom Genre (or an explicitly picked Primary genre, including
  Signature options) still becomes the Library card. Custom tags alone no longer replace the broad
  card — they stay stored for smart collections. Genre/tag labels remain mutually exclusive, and
  editing tags keeps the current broad card when nothing new scores.
- **Migration:** `scripts/rebucket-categories.mjs` default retires automatic Signature-only cards
  back to their broad bucket (manual pins and promoted GENRES cards are left alone); `--all` still
  re-derives every broad bucket. Last run: 19 games re-bucketed (Looter/Tactical/Hero/Extraction/
  Battle Royale shooters → Shooter, Party/Physics Brawlers → Party/Fighting), 8 retired categories
  removed; installed hub: Shooter 13, Story Rich 10, Horror 10, Action-Adventure 7, Souls-like 6,
  Tower Defense 4, Strategy 4, etc. BombSquad stays Action-Adventure until it has a custom genre
  override (or a smart collection).
- **Tests:** `tests/categories.test.mjs`, `tests/smartCollections.test.mjs` (new rule matching),
  `tests/e2e/signature-smoke.mjs` (manual custom-genre override), `tests/e2e/manual-tags-smoke.mjs`
  (tags stay stored, broad card preserved, custom genre override + saved pin).

## Hardening pass (2026-12-27, after 100-game simulation)

The 100-game real-metadata simulation surfaced four failure patterns and they are now addressed in
`src/shell/categories.mjs`:

- **Thin metadata guard:** `smartGenreBucket()` returns `null` when the best bucket scores below
  `MIN_BUCKET_SCORE = 3.5`. A game with only `Genre: Action` and no user tags (Battlefield 6 data
  gap) lands in Uncategorised instead of a fabricated Action-Adventure card. Strong single genres
  (Music 8, Shooter 9, Racing 9, Sports 7, Puzzle 7, …) still classify normally.
- **Weight rebalance:** generic `Story Rich` / `Strategy` / `Adventure` tags were trimmed while
  specific signals were protected: `Platformer` / `2D/3D Platformer` 10, `Puzzle` 7 (+ Puzzle +
  platformer combo bonus 12 when Puzzle is top-6 or `puzzle-platformer` is present), `Tower Defense`
  20 (Strategy's tower-defense weight 3), `Party Game` 18, `Escape Room` 12, `Sports` 9/11,
  `Management` 10, `Open World` 8. `Metroidvania` was removed from the Platformers tag map now that
  it is a promoted bucket. Shooter tail tags (`third-person shooter` 5, `shoot 'em up` 3,
  `bullet hell` 1.5) no longer overpower top platformer/sports/open-world evidence.
- **Close-call handling:** results expose `closeCall` (top two within 15%); a deterministic tie-break
  prefers the bucket with the stronger single-tag contribution over one winning by piling generic
  tags; `margin` is symmetric (0..1) relative to the higher raw score. Wizard close-call copy keeps
  using `runnerUp` + `margin`.
- **Simulation outcome (same 100 games, not a golden test):** Cuphead/Only Up!/SpongeBob →
  Platformers; GTA V → Open World; Knockout City → Sports; Dungeon Defenders II → Tower Defense;
  Super Auto Pets → Roguelike Deckbuilder; Fall Guys → Party; Portal 2 / It Takes Two / Escape
  Simulator 2 → Puzzle; Star Wars Jedi → Souls-like; Battlefield 6 → Uncategorised. 15 close calls
  remain flagged for audit; LEGO Harry Potter (Open World vs Puzzle) and LEGO Star Wars Complete
  Saga (Story Rich) are the notable remaining debatable broad calls.
- Tests: `tests/categories.test.mjs` hardening block (thin guard, puzzle-platformer, closeCall) and
  `tests/enrich.test.mjs` updated for the thin IGN-only behavior; 1080 tests / 1079 pass / 1 skipped.

## Hardening round 2 (2026-12-27, second 100-game simulation)

Second real-metadata batch (99 resolved, `Walking Simulator 2020` had no Steam result; `Together in
Forgotten Lands` had no user tags; `LIV` had 3 tags) exposed tail-tag noise and a few weak buckets:

- **Top-15 tag cap:** only the first 15 user tags feed `smartGenreBucket()`. Steam's tail contains
  joke/irrelevant tags — One-armed cook had `Souls-like` at #20 and previously became Souls-like.
- **Noisy-tail gates:** `Souls-like` only counts when it is a top-8 tag (`index < 7`) so Dead Cells
  (#8) and buried joke tags stop flipping action/roguelike games; plain `Puzzle` only scores when
  top-9 (`index < 8`) so Stray's #9 Puzzle tag stops stealing it from Adventure.
- **Puzzle signals:** a plain `Puzzle` tag in the top 3 gets a +8 primary bonus (Portal with RTX,
  Bridge Constructor Portal); the Puzzle-Platformer +12 combo now requires plain Puzzle in the top 6
  AND platformer evidence in the top 10 — `Puzzle-Platformer` alone on a platformer (Chained
  Together) no longer flips it.
- **Bucket boosts:** Survival 10 (+ open world survival craft 10, crafting 5, base building 4,
  zombies 4, post-apocalyptic 4) fixes DayZ / 7 Days to Die / Sons Of The Forest; `cooking: 10` in
  Strategy & Management fixes One-armed cook / Overcooked! 2 / PlateUp!; Adventure tag 2.5 +
  exploration 2 fixes Stray; BUCKET_GENRES sports 7→5 stops stray `Sports` genres (VRChat) beating
  genuine categories while fishing/sports games still win.
- **Second simulation output:** Shooter 16, Horror 10, Puzzle 10, Platformers 9, Open World 6,
  Survival 5, Strategy 5, Story 5, Party 5, Fighting 4, Racing 3, Hack & Slash 3, Souls-like 3,
  Sports 2, Stealth 2, Adventure 2, Sandbox 2, Metroidvania 1, RD 1, Deckbuilders 1, Action-Adventure
  1, Roguelike 1, Uncategorised 2. 10 close calls flagged (Dead Cells Metroidvania vs Hack & Slash
  0.10; RV There Yet? Racing vs Adventure 0.07; RuneScape Open World vs Story Rich 0.13; Wizard of
  Legend Hack & Slash vs Roguelike 0.11; Mirror's Edge Action-Adventure vs Platformers 0.07;
  Geometry Dash Platformers vs Music 0.11; Fallout 4 Open World vs Shooter 0.09; Tomb Raider Story
  Rich vs Action-Adventure 0.09; LEGO Star Wars III Adventure vs Action-Adventure 0.14; GTA V
  Enhanced Open World vs Racing 0.03). Remaining debatable: VRChat Open World, Human Fall Flat
  Puzzle, PICO PARK Platformers, Where Winds Meet Souls-like, UNO Deckbuilders.
- Tests: `tests/categories.test.mjs` round-2 guard block; 1081 tests / 1080 pass / 1 skipped.

## Hardening round 3 (2026-12-27, third 100-game simulation)

Third real-metadata batch (all 100 resolved with Steam storesearch fallback / mature-cookie store
tag parser for age-gated Call of Duty + Resident Evil Requiem + Little Nightmares Enhanced):

- **Horror support gate:** `HORROR_SUPPORT` (atmospheric, dark, gore, zombies, lovecraftian,
  jumpscare, thriller, suspense, cinematic, post-apocalyptic, escape room, investigation) — or a
  Steam `Horror` genre — gates only the ambiguous core `horror` and `psychological horror` tags.
  `survival horror` always scores, so a genuine horror game with just `Survival Horror`/`Horror`
  still classifies as Horror. Kills joke `Psychological Horror` #1 tags on Getting Over It /
  Gorilla Tag / Crab Game / Eraser while keeping ROUTINE, Little Nightmares Enhanced, RE Requiem,
  Escape the Backrooms, MIMESIS and Morphine in Horror.
- **Puzzle vs horror:** puzzle weight 7→6; top-3 Puzzle +8 and Puzzle-Platformer +12→+6 bonuses are
  suppressed only when core `horror` is in the top 6 (Red Matter's buried #11 Horror still gets
  Puzzle; Little Nightmares Enhanced keeps Horror). Close-call tie-break only swaps within 10%
  (closeCall flag remains 15%) so Escape Room - The Sick Colleague stays Puzzle raw.
- **Tail gates:** plain `Survival` only top-9 (SURVIVAL_TAIL_FROM=9; Among Us 3D / Wanted Raccoon /
  The Ship tail tags stop defining Survival); plain `Sports` only top-8 (Rec Room → Sandbox);
  `TAIL_KEEP_TAGS` keeps unambiguous `minigames` / `social deduction` / `party game` / `escape room`
  / tower defense / metroidvania / roguelike deckbuilder even when Steam sorts them past #15
  (Among Us 3D → Party).
- **Bucket tuning:** `openworld: mmorpg: 6` (Black Desert → Open World); Sports tag 9→7, sports game
  11→9; `cinematic` joins horror support (Morphine → Horror).
- **Third simulation output:** Shooter 17, Horror 16, Strategy & Management 10, Puzzle 9,
  Platformers 8, Story Rich 8, Open World 7, Survival 4, Hack & Slash 4, Stealth 3, Party 3,
  Adventure 2, Tower Defense 2, Fighting 2, Action-Adventure 1, Metroidvania 1, Sandbox 1, Sports 1,
  Uncategorised 1 (`Penn & Teller VR`, 2 tags). 14 close calls flagged. ~9/10 overall
  (~90–93% defensible): remaining debatable Gorilla Tag Platformers, Crab Game Shooter, Devolverland
  Expo Shooter, SMITE Strategy & Management, Tabletop Simulator Strategy & Management, LEGO games
  Open World, Unravel Two Puzzle, Tomb Raider I Platformers, The Ship Stealth, Kindergarten 2 Puzzle,
  INSIDE Story Rich.
- Tests: `tests/categories.test.mjs` round-3 guard block; 1082 tests / 1081 pass / 1 skipped.

## Round 4 validation (2026-12-27, final 34-game classic/Valve batch)

34-game final batch (all metadata resolved after alias fixes: Vermintide 235540, DOOM 3 BFG 208200,
DOOM 3 9050, Resurrection of Evil 9070, Arkham City GOTY 200260, Metro Last Light Redux 287390,
Gothic II Gold 39510, Half-Life: Source 280, CZ Deleted Scenes → app 80, DOOM II → DOOM + DOOM II 2280,
The Ship Tutorial → 2400). Output: Shooter 19, Open World 7, Strategy & Management 2, Stealth 2,
Horror 2, Puzzle 1 (LIMBO), Story Rich 1 (Mafia); 0 Uncategorised; 6 close calls. ~9.5/10
(~95–97% defensible): only mild debates are Warhammer: End Times - Vermintide Shooter vs Hack &
Slash (0.12), Batman: Arkham Knight Open World vs Fighting (0.03), LEGO Harry 5-7 / LEGO Indiana
Jones 2 Open World, Gothic 1/2/3 Open World, The Ship Tutorial Stealth vs Single Player Shooter.

Cumulative across all four simulation batches (333 resolved games; `sim2` missing Walking Simulator
2020 had no Steam result): 329/333 categorised (98.8%), 4 thin-metadata Uncategorised, 46 close
calls flagged (17/9/14/6 by batch). No code changes were needed for the final batch.

## User adjudication pass (edge cases from four simulation rounds)

Applied the user's verdicts to the broad-bucket algorithm:

- **Social VR hubs:** VR + Multiplayer near the top with no FPS/Shooter tag and Sandbox/Parkour/
  social-deduction/minigames evidence is not an Open World. Sandbox evidence → Sandbox (VRChat,
  Rec Room); otherwise Party (Gorilla Tag).
- **Arcade battle royales without a Shooter tag** → Party (Crab Game). Battle-royale shooters keep
  their Shooter tag and stay Shooter.
- **Walking simulators:** the walking-simulator tag suppresses tag-derived Shooter evidence unless a
  `Shooter` genre label is present (a genuine FPS keeps its genre weight); Devolverland Expo now
  falls to Adventure (not Shooter).
- **MOBA:** `moba` / full MOBA name → Action-Adventure (SMITE leaves Strategy & Management).
- **Tabletop engines:** Tabletop + Sandbox → Sandbox (Tabletop Simulator); plain `card game` was
  removed from Deckbuilders and added to Party (UNO → Party; Deckbuilders stays true deckbuilders /
  card battlers).
- **Where Winds Meet:** open-world top-3 + a Souls-like tag outside the top 3 drops the Souls-like
  tag; it now lands Open World.
- **LEGO family:** family-friendly + Local Co-Op + adventure + comedy/funny grants
  Action-Adventure +14 — older linear LEGO entries all become Action-Adventure (newer open-world
  City Undercover can still stay Open World when its open-world evidence is overwhelming).
- **Puzzle-Platformer tags:** added the space-separated `puzzle platformer` spelling (Steam uses both
  hyphenated and spaced) to Puzzle/Platformers; top-3 `puzzle platformer` lifts INSIDE to
  Platformers instead of Story Rich, while It Takes Two stays Puzzle.
- **Platformer tail gate:** 3D Platformer only scores in the top 10; Tomb Raider I → Action-Adventure.
- Kept as agreed: Human Fall Flat Puzzle, PICO PARK Platformers, Unravel Two Puzzle, Kindergarten 2
  Puzzle. The Ship stays Stealth (social-deduction/murder-mystery fallback; its Steam tags have no
  Social Deduction tag).
- Tests: `tests/categories.test.mjs` user-adjudicated edge-case block; 1083 tests / 1082 pass / 1 skipped.


## Feedback pass (2026-12-27, five structural blind spots)

The algorithm is a **weighted sum per bucket**: curated genre weights + top-15 Steam tag weights ×
tagStrength (vote-share clamped 0.35–2.4, or rank curve without votes) + learned bias + explicit
combo/boost rules; highest score wins, and only very close calls (≤0.10 margin) prefer the stronger
single-tag evidence. There is no fixed priority list.

Applied the pasted feedback:

- **Story Rich demoted:** lower base weights; Story Rich is an attribute, not a primary genre. RPG,
  Open World, Action-Adventure and Shooter now beat it for gameplay games. True narrative / FMV /
  walking-sim / visual-novel titles keep Story Rich. Existing user exceptions (God of War, Ragnarok,
  TLOU) stay Story Rich through a narrow prestige-narrative boost.
- **New buckets:** `rpg` (RPG), `simulation` (Simulation — split out of Strategy), `adult` (Adult),
  `software` (Software & Tools), `moba` (MOBA). `strategy` is relabeled **Strategy** (no longer
  Strategy & Management). Adult requires explicit NSFW signals or Sexual Content + Nudity +
  anime/VN/dating-sim/simulation context; a stray Sexual Content tag on mainstream games does not
  make them Adult.
- **Strategy overload fixed:** cozy sims, farming/life sims, management/idle/clicker, cooking,
  medical and physics sims land in Simulation; comedy co-op sims and co-op kitchen games go Party;
  physics/comedy puzzle games go Puzzle; grand strategy / 4X / RTS / tactics / board games stay
  Strategy.
- **Individual rules:** Roguelike weights raised and top-5 roguelike evidence beats Hack & Slash /
  Shooter (Hades, Dead Cells, Halls of Torment, Risk of Rain 2, Cult of the Lamb); extraction
  shooters get a strong Shooter tag (ARC Raiders); first-person melee Hack & Slash beats FPS
  (Vermintide 1); Duck Game-style local arena platformers are Party; Goat Simulator-style physics
  sandbox comedy is Sandbox; Saints Row-style open-world games keep Open World over TPS; It Takes
  Two-style 3D puzzle-platformers lean Platformers; G-Force / Control / Tomb Raider / Uncharted-style
  action + adventure + TPS is Action-Adventure; auto-battlers stay Strategy (Super Auto Pets is not
  Roguelike Deckbuilder); Unfortunate Spacemen social deduction is Party; Battlefield 6 store-tag
  fallback fills its missing tags.
- **Franchise consistency:** Arkham/Assassin's Creed open-world stealth -> Open World; Mirror's Edge
  original + Catalyst -> Platformers; LIMBO + INSIDE -> Platformers; FFVII Remake + Rebirth -> RPG;
  South Park Stick of Truth + Fractured But Whole -> RPG; Kindergarten 1 + 2 -> Puzzle; The Ship
  base + Single Player -> Stealth; Dead Cells/Hades-style roguelites -> Roguelike.
- **Metadata gap:** Battlefield 6 store-page `InitAppTagModal` tag fallback was fetched and stored;
  untagged adult titles with no tags remain metadata gaps (no title-based guessing).
- Tests: `tests/category-feedback.test.mjs` locks all feedback regressions; `tests/categories.test.mjs`
  updated for the new buckets; 1086 tests / 1085 pass / 1 skipped.


## Feedback round 2 (2026-12-27, v3 pass)

- **Party boost tightened:** comedy-sim co-op Party boost now requires a real party signal (Party Game /
  Minigames / Social Deduction / PvP / 4 Player Local / Local Multiplayer / Split Screen) — PowerWash
  Simulator → Simulation; Who's Your Daddy and Comedy Night stay Party. Co-op cooking boost raised to
  cover Simulation (One-armed cook → Party). Social deduction Party boost skips PvE-only co-op horror
  (MIMESIS → Horror; Unfortunate Spacemen stays Party).
- **Strategy protected:** Grand Strategy / 4X / RTS / Real-Time Tactics / strategy+tactical tags boost
  Strategy and topEvidence (Imperator: Rome → Strategy, Satellite Reign → Strategy); FPS/shooter
  titles are excluded from that boost (FPS Chess stays Shooter).
- **Adult metadata:** `smartGenreBucket`/`smartPlayableCategory`/`autoPrimaryGenre` accept an
  `adultOnly` flag (Steam `content_descriptors.ids` containing 3); the four untagged adult titles use it
  (Sex with Stalin, Sex with the Devil, Hentai Bad Girls, Hentai Furry → Adult).
- **Individual fixes:** Aperture Desk Job → Story Rich (short cinematic controller demo rule);
  Toribash → Fighting (3D Fighter tag); Night of the Dead → Survival (Tower Defense boost skips
  open-world survival crafters/crafting); Little Nightmares Enhanced Edition → Horror (psychological
  horror + platformer rule); Escape Room - The Sick Colleague → Puzzle and Control → Action-Adventure
  (rule gated on platformer); FPS Chess → Shooter. Outer Wilds / Mitoza / A Way Out /
  Crypt of the NecroDancer taste calls left as-is.
- **Franchise consistency:** LIMBO + INSIDE → Platformers (topEvidence fixed); LEGO MARVEL's Avengers
  and MARVEL Super Heroes 2 → Action-Adventure while LEGO City Undercover stays Open World (Crime
  exclusion); LEGO rule now accepts Superhero family titles. Arkham Asylum stays Stealth as praised;
  The Ship base/Single Player both Stealth.
- **Open World vs RPG boundary:** kept as-is for this pass (feedback marked it optional); Skyrim /
  Witcher / Cyberpunk / RDR2 stay Open World while Starfield / Hogwarts / Gothic / Black Desert stay RPG.
- Tests: `tests/category-feedback.test.mjs` round-2 regression blocks; 1086 unit (1085 pass / 1 skip).


## Feedback round 3 — sim6 (2026-12-27)

- **Simulation genre base cut 8 → 3; Sports genre 5 → 6.** Fixes EA SPORTS FC 26 → Sports,
  Happy's Humble Burger Farm → Horror, Paragnosia → Horror, Initial Drift Online → Driving & Racing,
  while pure sims (House Flipper, Car Mechanic Simulator 2018, Graveyard Keeper, Smart Factory Tycoon)
  keep Simulation.
- **Genre dilution for 6+ store-genre apps:** curated `BUCKET_GENRES` contributions scale by
  `max(0.2, 3 / genreCount)`. Genre-stuffed shovelware (LivingBattle, LivingForest,
  SurrounDead Poly Construction) stops getting free Racing points; a final guard also prevents
  Racing from winning when it is only a stray tag without driving evidence.
- **Top-20 tag window:** `TAG_CAP` 15 → 20 with a gentle 0.8× tail decay for ranks 16-20
  (tail-keep tags exempt). Hotline Miami now reaches Shooter; Top-Down Shooter weight 7 and
  2D Shooter weight 6.
- **Horror support:** a plain Horror tag in the top 5 now counts as horror support, so
  Lost in Anomaly → Horror. Psychological Horror as the #1 tag dampens Puzzle/Simulation
  (Paragnosia → Horror). BACKROOMS: APPREHENSION → Horror because the social-deduction Party
  boost is reduced when Survival/Psychological Horror is top-5 and Investigation is not top-5;
  Unfortunate Spacemen keeps its full Party boost via top-5 Investigation.
- **Resident Evil 6 → Horror:** zombie + horror top-5 damps the Action-Adventure TPS boost.
- **Crown Champion → RPG:** the Memes/Physics comedy-puzzle boost now requires Memes top-5
  (or Physics), so a buried Puzzle + Memes tag no longer overrides a #1 RPG tag.
- **Adult:** visual-novel context in the adult combo now requires Visual Novel top-5;
  non-adult games get their raw adult score damped ×0.35 (Dispatch Adult 32.31 → 11.3).
- **RPG score no longer suppressed under open-world shooters** (open-world top-5 skips the
  0.35 RPG penalty; Cyberpunk 2077 → RPG, Fallout 76 stays Open World).
- **LivingForest / SurrounDead Poly Construction** no longer classify Driving & Racing.
- Tests: `tests/category-feedback.test.mjs` sim6 fixture block; 1089 unit (1088 pass / 1 skip).


## Feedback round 4 — sim7 (2026-12-27)

- **Party combo caps/guards:** cooking boost 45 → 12 and only when a party/co-op tag is in the top 8
  (Cook, Serve, Delicious! and Ale & Tale Tavern → Simulation; Overcooked! 2 / PlateUp! stay Party
  via simulation ×0.4 and roguelike ×0.35 damping). Comedy-sim boost requires a top-8 party signal
  and skips PvE games (Battle Nations → Strategy; Who's Your Daddy-style PvP stays Party).
- **Simulation vs Puzzle/MMO:** bare Simulation tag 12 → 7; cleaning/automobile sim tags keep
  House Flipper and Car Mechanic Simulation; puzzle-first Simulation apps (jigsaws, pixel puzzles)
  damp Simulation and boost Puzzle; MMORPG tags damp Simulation (MapleStory 2 → RPG).
- **Sniper/Zombie Army family:** added Sniper tag weight in Shooter and a sniper + TPS/Shooter boost;
  all six Sniper Elite / Zombie Army titles now Shooter. Boost evidence no longer counts generic
  Action/Adventure or Action-Adventure combo boosts in tie-breaks.
- **Adult false positives:** Sexual Content + Nudity must both be top-8 tags for the simulation
  context gate; Anime context requires top-5 (Burger → Horror, Insanity Clicker Adult 23.96 → 8.4).
- **Sports/Card:** Football (Soccer) tag now scores Sports properly, with management sims exempt
  (Rocket League → Sports; Football Manager stays Simulation). Solitaire and Hidden Object weights
  raised (Faerie Solitaire / A Shelter Full of Cats → Puzzle).
- **Taste/edge fixes:** OMG Zombies! → Shooter (buried Survival tag damped); Dying Light and
  Dying Light 2 → Open World; Secret World Legends → Horror; Hidden Object/Jigsaw consistency.
- Tests: `tests/category-feedback.test.mjs` sim7 fixture block; 1090 unit (1089 pass / 1 skip).


## Feedback round 5 — sim8 (2026-12-27)

- **Arcade fallback:** low-scoring pure `Arcade` games (top score <10) fall back to Action-Adventure (score 12.5, gate keeps arcade shooters like Bit Blaster XL untouched)
  when no Puzzle tag is top-5 — Orbt XL becomes categorised; Timberman and Shower With Your Dad
  leave noisy Simulation/Puzzle; RetroMaze keeps Puzzle.
- **Tie-break evidence:** generic `rpg` excluded from topEvidence alongside Action/Adventure; added
  Traditional Roguelike (12) and Mystery Dungeon (8) weights so One Way Heroics stays Roguelike
  over an RPG tie-break.
- **Open World tail gate:** an Open World tag ranked below the top 5 with no top-5 Action or
  Sandbox tag is damped ×0.4 — Stray returns to Adventure; Dying Light/Open World leads unchanged.
- **Adult gate:** explicit adult tags (Hentai/NSFW/Eroge/Adult) must be top-8, or pair with a top-5
  Dating Sim — Fox Hime Zero → Story Rich; Fureraba stays Adult; NEKOPARA/Mirror/HuniePop unaffected.
- Tests: `tests/category-feedback.test.mjs` sim8 fixture block; 1091 unit (1090 pass / 1 skip).


## Feedback round 6 — sim9 (2026-12-27)

- **Creature collectors → Pokemon:** Creature Collector / Monster Taming anchor 8 → 18 plus +26 combo
  when paired with a top-8 turn-based/JRPG signal — Cassette Beasts, Coromon, Temtem, Monster
  Sanctuary and Digimon Story Time Stranger move to Pokemon; Palworld stays Survival.
- **Deckbuilders:** Deckbuilding 10 → 18, Card Battler 5 → 12, Trading Card Game 16, deckbuilder 20;
  Card Game + deck tag combo +14 (non-roguelike) and Card Game→Party damped ×0.4 — Magic Arena,
  Yu-Gi-Oh Master Duel, Library of Ruina, Midnight Suns and SteamWorld Quest move to Deckbuilders;
  UNO/Poker Night 2 stay Party, Tabletop Simulator stays Sandbox.
- **Roguelike Deckbuilder:** Card Game + Rogue-like/Rogue-lite combo +8 and Strategy ×0.8 — Monster
  Train 2 moves to Roguelike Deckbuilder (35.00 vs Strategy 26.30); Inscryption/Slay stay; Stacklands
  stays Simulation; auto-battlers excluded.
- **Sports:** management damp scoped to football/soccer management sims (NBA 2K26 no longer halved);
  Basketball/baseball/hockey/golf/tennis/american football raised to 8, Cycling/Bikes/Volleyball etc
  added — NBA 2K26 → Sports; Descenders → Sports as the feedback allowed.
- Tests: `tests/category-feedback.test.mjs` sim9 fixture block; 1092 unit (1091 pass / 1 skip).


## Feedback round 7 — sim10 (2026-12-27)

- **Pokemon top-5 gate:** reverted the creature anchor to the 1x base weights and moved the 2.25x
  multiplier behind a top-5 Creature Collector/Monster Taming check, keeping the +26 turn-based
  combo. Cozy/idle games with a buried Creature Collector tag no longer leak into Pokemon: Cast n
  Chill → Simulation, Spirit City → Simulation, Creature Clicker → Simulation, Slime Rancher 2 →
  Open World. Cassette Beasts, Coromon, Temtem, Monster Sanctuary, Digimon, Ooblets, SMT V
  Vengeance and Nexomon stay Pokemon; Palworld stays Survival.
- Tests: `tests/category-feedback.test.mjs` sim10 regression block; 1093 unit (1092 pass / 1 skip).

## Tagless Steam entries and metadata retry (2026-12-27)

- **Age-gated store tags:** the discovery service now sends Steam mature-content cookies when
  fetching store-page tags, so age-gated pages return `InitAppTagModal` instead of an age-check
  shell (Black Flag Resynced, Mafia: The Old Country, MGS Δ: Snake Eater); cache key bumped to
  `howto:v4:`.
- **Missing-tags backoff:** enrichment treats a Steam-linked entry with no tags as incomplete
  and retries on a 15 min → 7 day backoff (`META_RETRY_BASE_MS`/`META_RETRY_MAX_MS`), clearing
  the retry fields once tags arrive; manual tags/genres/categories pin the entry.
- **Provisional genre-pair fallback:** zero-tag entries whose genres contain both `Action` and
  `Adventure` get `Action-Adventure` until real tags arrive and re-score; lone `Action` still
  stays uncategorised.
- Tests: `tests/enrich.test.mjs` retry/clear cycle + `tests/categories.test.mjs` fallback guard;
  1095 unit (1094 pass / 1 skip).

## Feedback round 8 — live installed library (2026-12-27)

- **Fishing → Simulation:** `BUCKET_TAGS.simulation.fishing` 5 (removed from Sports),
  `BUCKET_GENRES.simulation.fishing` 4, `GENRE_HINTS` fishing→simulation, fishing boost → Simulation,
  and the strong-shooter Simulation damping exempted when `fishing` is present. How to Fish:
  Sports 33.25 → Simulation 37.81 vs Shooter 18.89 (margin 0.50); Angler-like → Simulation;
  DREDGE stays Horror (horror gate unchanged).
- **God Game → Simulation:** `BUCKET_TAGS.simulation["god game"] = 10`. SPORE Complete:
  Open World 19.74 vs Simulation 19.48 → Simulation 32.39 vs Open World 19.74 (margin 0.39).
- **#1 Stealth anchor:** `if (tagIndex("stealth") === 0) boostBucket("stealth", 10)`.
  MGS Snake Eater: Action-Adventure 25.51 → Stealth 26.35 (margin 0.03, close call);
  Dishonored 2 → Stealth 31.76; 007 First Light (Stealth #5) and AC Black Flag Resynced
  (Stealth #5) unchanged.
- Tests: `tests/categories.test.mjs` live-library feedback fixtures + updated Angler expectation;
  1096 unit (1095 pass / 1 skip).

## Related

- `docs/launch-runners.md` — How to run step: `validateRunTarget` gating, `locateInstalledGame` defaults.
- `src/shell/runHelpers.mjs` — `normalizeSteamTarget`, `validateRunTarget`
- `src/shell/categories.mjs` — buckets, learning bias, `smartGenreBucket`, `suggestFromMetadata`
