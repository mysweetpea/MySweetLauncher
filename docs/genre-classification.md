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
Known edge: How to Fish's Steam crowd tags put Shooter/FPS above Fishing, so it lands in Shooter
with Sports as runner-up — genre labels alone would not decide it.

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

## Signature cards (curated subgenres)

`SIGNATURES` in `src/shell/categories.mjs` is a curated catalog of 1-2 word subgenre cards
(`Extraction Shooter`, `Battle Royale`, `Roguelike Deckbuilder`, `Souls-like`, `Hero Shooter`,
`Looter Shooter`, `Metroidvania`, `Tactical Shooter`, `Party Brawler`, `Physics Brawler`,
`Tower Defense`).
Each Signature is defined by required facet families (`extraction`, `shooter`, `ragdoll`/`physics`,
`brawler`, `roguelike`, `deckbuilder`, ...), optional boosts, avoid terms and a priority.

- **Facet matching is exact-label, not substring:** a tag/genre normalises (case, punctuation,
  diacritics, simple stemming) and matches a facet alias as a whole label. `Party-Based RPG` does
  not count as `Party`; `Challenging Combat` does not count as `brawler`.
- **Order-independent evidence:** when persisted `tagVotes` exist, each matching tag's weight is its
  vote share (`share × 17`, floor 0.35, cap 2.4); without votes a flat weight is used. Stored tags
  come back alphabetical from `getGame`, so position is never used.
- Required facet score threshold is 4 (one strong tag or genre passes); a Signature with `mins` can
  adjust that (`party-brawler` accepts a weaker brawler facet).
  When several Signatures match, priority picks the concept (`Extraction Shooter` beats
  `Tactical Shooter`; `Party Brawler` beats `Physics Brawler` when Party evidence is present).
- **Fallback:** no Signature match → the current broad `GENRES` bucket remains the Library card.
- **Manual entries:** the Signature matcher runs before user-typed custom genre labels (so
  `Cartoony + Ragdoll + Physics + Explosives` → `Physics Brawler`, and adding `Party` → `Party Brawler`),
  then custom genre, then broad bucket. `Primary genre` offers GENRES + SIGNATURES + custom labels.
- **Multiplayer:** play style only — `Playable: 👥Multiplayer 🐉Casual🐉` or
  `Playable: 👥Multiplayer 🐦Competitive🐦`, never a genre/Signature part. The hub Multiplayer row
  shows only Casual Multiplayer / Competitive Multiplayer cards; any legacy genre/Signature part is
  ignored by `deriveHub()` and stripped by `scripts/rebucket-categories.mjs`. Signatures and broad
  fallback apply to Singleplayer and Local only.
- `smartGenreBucket()` returns the Signature first (result has `signature: true`, `scores` are facet
  scores) and otherwise the broad bucket. Learned broad overrides (`readBucketLearning`) still skip
  Signature matching when a broad bucket bias matches the same tokens; Signature picks record bias
  under their Signature id.
- `scripts/rebucket-categories.mjs` default upgrades existing Playable categories only when a
  Signature matches (and writes multiplayer Signatures); `--all` re-derives every broad bucket too.
  Run 2026-12-27 moved 97 games to Signature cards; audited broad fallbacks (RE4 Horror, Palworld
  Survival, BombSquad Action-Adventure, ...) stayed untouched. Tests: `tests/categories.test.mjs`
  Signature block + `tests/e2e/signature-smoke.mjs`; live `BombSquad` remains broad until the user
  enters tags/genres.

## Related

- `docs/launch-runners.md` — How to run step: `validateRunTarget` gating, `locateInstalledGame` defaults.
- `src/shell/runHelpers.mjs` — `normalizeSteamTarget`, `validateRunTarget`
- `src/shell/categories.mjs` — buckets, learning bias, `smartGenreBucket`, `suggestFromMetadata`
