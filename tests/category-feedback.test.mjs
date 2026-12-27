import test from "node:test";
import assert from "node:assert/strict";

test("feedback regression: gameplay genres beat Story Rich; RPG/Simulation/Adult/Software/MOBA buckets", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const id = props => smartGenreBucket(props).id;

  // Story Rich is an attribute: action/RPG/open-world games get gameplay buckets.
  assert.equal(id({ genres: ["RPG"], tags: ["Open World", "RPG", "Story Rich", "Choices Matter", "Fantasy"] }), "openworld");
  assert.equal(id({ genres: ["RPG"], tags: ["Cyberpunk", "Open World", "RPG", "Story Rich", "FPS", "Sci-fi"] }), "openworld");
  assert.equal(id({ genres: ["Action", "Adventure", "RPG"], tags: ["RPG", "Action", "JRPG", "Open World", "Action RPG", "Story Rich"] }), "rpg");
  // True narrative games keep Story Rich.
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Choices Matter", "Story Rich", "Multiple Endings", "Cinematic", "Emotional"] }), "story");
  assert.equal(id({ genres: ["Adventure"], tags: ["Story Rich", "Choices Matter", "Point & Click", "Episodic", "Emotional"] }), "story");
  assert.equal(id({ genres: ["Adventure"], tags: ["Story Rich", "Narrative", "Walking Simulator", "Mystery", "Emotional"] }), "story");
  // Prestige narrative exceptions stay Story Rich.
  assert.equal(id({ genres: ["Action", "Adventure", "RPG"], tags: ["Action", "Singleplayer", "Story Rich", "Adventure", "Mythology", "Combat"] }), "story");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Story Rich", "Post-apocalyptic", "Zombies", "Horror", "Action-Adventure", "Shooter", "Third-Person Shooter", "Cinematic", "Emotional"] }), "story");
  // Action-adventure + third-person shooter is Action-Adventure (not Story Rich).
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Cult Classic", "Story Rich", "Action", "Third-Person Shooter", "Emotional", "Adventure", "Open World"] }), "actionadventure");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Action", "Adventure", "Story Rich", "Third-Person Shooter", "Horror", "Sci-fi"] }), "actionadventure");

  // New buckets.
  assert.equal(id({ genres: ["RPG"], tags: ["RPG", "Story Rich", "Fantasy"] }), "rpg");
  assert.equal(id({ genres: ["Casual", "Indie", "Simulation"], tags: ["Simulation", "Life Sim", "Farming Sim", "Relaxing"] }), "simulation");
  assert.equal(id({ genres: ["Casual", "Indie", "Simulation"], tags: ["Sexual Content", "Nudity", "Hentai", "Visual Novel", "Dating Sim"] }), "adult");
  assert.equal(id({ genres: ["Adventure", "Casual", "Indie", "RPG", "Simulation"], tags: ["Nudity", "Simulation", "Sandbox", "Story Rich", "Adventure", "Sexual Content", "Life Sim"] }), "adult");
  assert.equal(id({ genres: ["Casual", "Indie", "Animation & Modeling", "Utilities"], tags: ["Utilities", "Software", "Wallpaper"] }), "software");
  assert.equal(id({ genres: ["Action", "Indie", "RPG"], tags: ["Multiplayer", "Mod", "Sandbox"] }), "software");
  assert.equal(id({ genres: ["Action", "Adventure", "Casual"], tags: ["MOBA", "Multiplayer", "Action", "Third Person", "Mythology"] }), "moba");

  // Mainstream games with a stray Sexual Content tag must NOT become Adult.
  assert.equal(id({ genres: ["Action", "Adventure", "Racing"], tags: ["Open World", "Sexual Content", "Action", "Crime", "Shooter", "Nudity", "Sandbox"] }), "openworld");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Open World", "Crime", "Story Rich", "Action", "Sexual Content", "Third-Person Shooter", "Shooter"] }), "openworld");
  assert.equal(id({ genres: ["Action", "Casual", "Indie"], tags: ["Music", "Rhythm", "Anime", "Sexual Content", "Hentai", "Singleplayer", "2D"] }), "music");
  assert.equal(id({ genres: ["Action", "Adventure", "Casual"], tags: ["Free to Play", "Multiplayer", "Hero Shooter", "Sexual Content", "Shooter", "PvP"] }), "shooter");
});

test("feedback regression: individual misfires and franchise tie-breaks", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const id = props => smartGenreBucket(props).id;

  assert.equal(smartGenreBucket({ genres: ["Action"], tags: [], tagVotes: {} }), null);
  assert.equal(id({ genres: ["Action"], tags: ["Multiplayer", "FPS", "Military", "Singleplayer", "Shooter", "Action", "War", "Modern", "Combat"] }), "shooter", "Battlefield 6 with store tags");
  assert.equal(id({ genres: ["Action"], tags: ["Extraction Shooter", "Multiplayer", "PvE", "PvP", "Third-Person Shooter", "Shooter", "Online Co-Op", "Post-apocalyptic", "Survival", "Sci-fi"] }), "shooter");
  assert.equal(id({ genres: ["Action", "Indie"], tags: ["Action", "Online Co-Op", "Co-op", "Dark Fantasy", "First-Person", "Gore", "Multiplayer", "FPS", "Fantasy", "Hack and Slash", "Action RPG"] }), "hackslash");
  assert.equal(id({ genres: ["Action", "Indie"], tags: ["Third-Person Shooter", "Action Roguelike", "Multiplayer", "Co-op", "Rogue-like", "Rogue-lite", "Action", "Looter Shooter", "Shooter"] }), "roguelike");
  assert.equal(id({ genres: ["Action", "Adventure", "Indie"], tags: ["Adventure", "Rogue-like", "Metroidvania", "Action Roguelike", "2D", "Rogue-lite", "Souls-like", "Hack and Slash", "Platformer"] }), "roguelike");
  assert.equal(id({ genres: ["Action", "Indie", "RPG"], tags: ["Action Roguelike", "Rogue-lite", "Hack and Slash", "Mythology", "Action", "Rogue-like", "Dungeon Crawler", "RPG", "Story Rich"] }), "roguelike");
  assert.equal(id({ genres: ["Action", "Indie", "RPG"], tags: ["Action Roguelike", "Roguelite", "Bullet Hell", "Action RPG", "Roguelike", "Action", "RPG", "Hack and Slash"] }), "roguelike");
  assert.equal(id({ genres: ["Strategy", "Free To Play"], tags: ["Auto Battler", "Free to Play", "Strategy", "Multiplayer", "PvP", "Card Battler", "Card Game", "Rogue-like", "Deckbuilding"] }), "strategy");
  assert.equal(id({ genres: ["Casual", "Indie", "RPG", "Simulation"], tags: ["Casual", "Comedy", "Dark Humor", "Funny", "Immersive Sim", "PvP", "RPG", "Life Sim"] }), "party");
  assert.equal(id({ genres: ["Action", "Casual", "Indie"], tags: ["Funny", "Multiplayer", "First-Person", "Comedy", "Simulation", "Online Co-Op", "Co-op", "Split Screen"] }), "party");
  assert.equal(id({ genres: ["Action", "Indie", "Simulation"], tags: ["Simulation", "Funny", "Physics", "Comedy", "Medical Sim", "Puzzle", "VR"] }), "simulation");
  assert.equal(id({ genres: ["Action", "Casual", "Indie", "Simulation", "Strategy"], tags: ["Memes", "Indie", "Casual", "Simulation", "Action", "Puzzle", "Difficult", "Comedy", "Physics"] }), "puzzle");
  assert.equal(id({ genres: ["Action", "Casual", "Indie"], tags: ["Multiplayer", "Local Co-Op", "Online Co-Op", "Co-op", "Cooking", "Casual", "Funny", "4 Player Local"] }), "party");
  assert.equal(id({ genres: ["Action", "Casual", "Indie", "Strategy"], tags: ["Co-op", "Management", "Cooking", "Local Co-Op", "Rogue-lite", "Rogue-like", "Online Co-Op", "Funny"] }), "party");
  assert.equal(id({ genres: ["Action", "Indie", "Strategy", "Free To Play"], tags: ["Survival Horror", "Investigation", "Multiplayer", "Co-op", "Social Deduction", "Comedy", "Horror", "Strategy", "PvP"] }), "party");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Co-op", "Multiplayer", "Split Screen", "Local Co-Op", "Online Co-Op", "Puzzle", "Adventure", "Story Rich", "Puzzle-Platformer", "Action-Adventure", "3D Platformer", "Platformer"] }), "platformers");
  assert.equal(id({ genres: ["Action", "Indie"], tags: ["Multiplayer", "Funny", "Local Multiplayer", "Pixel Graphics", "Action", "2D", "4 Player Local", "Platformer", "Fast-Paced", "Shooter", "Comedy"] }), "party");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Action", "Adventure", "Open World", "Action-Adventure", "Comedy", "Sandbox", "Third-Person Shooter", "Shooter", "Destruction"] }), "openworld");
  assert.equal(id({ genres: ["Casual", "Indie", "Simulation"], tags: ["Simulation", "Funny", "Comedy", "Open World", "Sandbox", "Physics", "Destruction", "Casual", "Memes", "Singleplayer"] }), "sandbox");
  assert.equal(id({ genres: ["Action", "Adventure", "Casual", "Indie", "Massively Multiplayer", "RPG", "Simulation", "Strategy", "Free To Play"], tags: ["Free to Play", "MOBA", "Multiplayer", "Action", "Third Person", "Mythology", "Strategy", "MMORPG", "Team-Based"] }), "moba");
  assert.equal(id({ genres: ["Action", "Adventure", "Indie", "Strategy"], tags: ["Base-Building", "Action Roguelike", "Cute", "Cult", "Dungeon Crawler", "Rogue-lite", "Colony Sim", "Dark Humor"] }), "roguelike");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Action", "Adventure", "Open World", "Action-Adventure", "Comedy", "Sandbox", "Third-Person Shooter", "Shooter", "3D Platformer", "Funny"] }), "openworld");

  // Franchise consistency.
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Adventure", "Action", "Stealth", "Open World", "Third-Person Shooter", "Shooter"] }), "openworld", "Arkham-like open-world stealth");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Adventure", "Action", "Stealth", "First-Person", "Open World", "Assassins"] }), "openworld", "AC-like open-world stealth");
  assert.equal(id({ genres: ["Action", "Indie", "RPG"], tags: ["Adventure", "Rogue-like", "Metroidvania", "Action Roguelike", "2D", "Rogue-lite", "Hack and Slash", "Platformer"] }), "roguelike", "Dead Cells-like roguelite");
  assert.equal(id({ genres: ["Action", "Adventure", "Casual"], tags: ["VR", "Multiplayer", "Anime", "Memes", "Funny", "Simulation", "Adventure", "Sandbox"] }), "sandbox", "VRChat stays Sandbox");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Co-op", "Adventure", "Platformer", "Multiplayer", "Online Co-Op", "Puzzle-Platformer", "3D Platformer", "Simulation"] }), "platformers", "Chained Together stays Platformers");
});


test("feedback round 2: regressions from the v2 bucket pass", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const id = props => smartGenreBucket(props).id;

  // Party boost must not hijack a co-op cleaning simulation.
  assert.equal(id({ genres: ["Casual", "Indie", "Simulation"], tags: ["Casual", "Cleaning", "Relaxing", "Simulation", "Multiplayer", "First-Person", "3D", "Sandbox", "Co-op", "Online Co-Op", "Funny", "Family Friendly"] }), "simulation");
  // Grand Strategy beats Steam's Simulation genre.
  assert.equal(id({ genres: ["Simulation", "Strategy"], tags: ["Strategy", "Grand Strategy", "Simulation", "Rome", "Historical", "Political Sim", "Singleplayer", "Management", "Multiplayer", "Economy"] }), "strategy");
  assert.equal(id({ genres: ["Action", "Indie", "Strategy"], tags: ["Cyberpunk", "Strategy", "Action", "Sci-fi", "Indie", "Tactical", "Real-Time", "Stealth", "Open World", "Co-op", "Isometric", "RTS", "Real Time Tactics"] }), "strategy");
  // Short cinematic controller demo is Story Rich, not Shooter.
  assert.equal(id({ genres: ["Action", "Adventure", "Casual", "Free To Play"], tags: ["Free to Play", "Singleplayer", "Funny", "Casual", "Action", "Robots", "Comedy", "Controller", "3D", "Simulation", "Cinematic", "Shooter", "Story Rich", "Artificial Intelligence", "Family Friendly"] }), "story");
  // Explicit Steam adult descriptor forces Adult even when tags are missing.
  assert.equal(id({ genres: ["Indie", "Simulation"], tags: [], adultOnly: true }), "adult");
  assert.equal(id({ genres: ["Action", "Simulation"], tags: [], adultOnly: true }), "adult");
  // Co-op PvE horror with a social-deduction tag stays Horror; PvP social deduction is Party.
  assert.equal(id({ genres: ["Action", "Adventure", "Casual", "Indie", "Early Access"], tags: ["Early Access", "Online Co-Op", "Psychological Horror", "Funny", "Social Deduction", "PvE", "Post-apocalyptic", "Exploration", "Survival Horror", "Roguelite", "Dungeon Crawler", "Comedy", "Action", "Action-Adventure", "First-Person"] }), "horror");
  assert.equal(id({ genres: ["Action", "Indie", "Strategy", "Free To Play"], tags: ["Survival Horror", "Investigation", "Multiplayer", "Co-op", "Social Deduction", "Comedy", "Horror", "Strategy", "PvP"] }), "party");
  // Toribash-style 3D physics fighter stays Fighting.
  assert.equal(id({ genres: ["Action", "Indie", "Strategy", "Free To Play"], tags: ["Free to Play", "3D Fighter", "Fighting", "Gore", "Physics", "Multiplayer", "Action", "Strategy", "Turn-Based", "Martial Arts", "Funny", "Indie", "Simulation", "Sandbox", "Moddable"] }), "fighting");
  // Open-world zombie survival with wave defense stays Survival.
  assert.equal(id({ genres: ["Action", "Adventure", "Indie", "RPG", "Simulation"], tags: ["Open World Survival Craft", "Zombies", "Tower Defense", "Multiplayer", "Online Co-Op", "Singleplayer", "Open World", "Crafting", "Survival", "Sandbox", "Base-Building", "Building", "Hunting", "RPG", "Simulation"] }), "survival");
  // Playdead, Little Nightmares, LEGO consistency.
  assert.equal(id({ genres: ["Action", "Adventure", "Indie"], tags: ["Puzzle-Platformer", "Indie", "Puzzle", "Platformer", "Dark", "Atmospheric", "2D", "Adventure", "Singleplayer", "Horror", "Surreal", "Short", "Difficult", "Minimalist"] }), "platformers");
  assert.equal(id({ genres: ["Adventure"], tags: ["Adventure", "Puzzle", "Platformer", "Puzzle Platformer", "2.5D", "Horror", "Atmospheric", "Dark", "Third Person", "Psychological Horror", "Singleplayer", "Stealth", "Story Rich", "Female Protagonist", "Survival Horror"] }), "horror");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Open World", "Superhero", "Adventure", "Multiplayer", "Action", "Local Co-Op", "Comedy", "Funny", "Co-op", "Third Person", "Singleplayer", "Family Friendly", "Local Multiplayer", "Split Screen", "Comic Book"] }), "actionadventure");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Open World", "Action", "Co-op", "Multiplayer", "Adventure", "Family Friendly", "Funny", "Comedy", "Singleplayer", "Local Co-Op", "Sandbox", "Exploration", "Crime", "Split Screen", "Racing"] }), "openworld");
});


test("feedback round 2: final edge locks (LEGO, co-op cooking, FPS Chess, Escape Room, Control, open-world RPGs)", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const id = props => smartGenreBucket(props).id;
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Multiplayer", "Open World", "Superhero", "Co-op", "Action", "Adventure", "Local Co-Op", "Funny", "Family Friendly", "Singleplayer", "Comedy", "Sandbox"] }), "actionadventure");

  assert.equal(id({ genres: ["Casual", "Simulation", "Free To Play"], tags: ["Multiplayer", "Free to Play", "Co-op", "Cooking", "Simulation", "Funny", "Online Co-Op", "Casual", "First-Person", "3D", "VR", "Singleplayer", "Physics", "Sandbox", "Indie"] }), "party");
  assert.equal(id({ genres: ["Action", "Casual", "Free To Play"], tags: ["FPS", "PvP", "Free to Play", "Multiplayer", "Shooter", "Board Game", "Strategy", "Tabletop", "Chess", "Turn-Based Strategy", "3D", "Psychological Horror", "Funny", "Sports", "First-Person"] }), "shooter");
  assert.equal(id({ genres: ["Adventure", "Casual", "Free To Play"], tags: ["Multiplayer", "Free to Play", "Horror", "Puzzle", "Investigation", "Adventure", "Logic", "Escape Room", "First-Person", "Psychological Horror", "Detective", "Casual", "Atmospheric", "Exploration", "Crime"] }), "puzzle");
  assert.equal(id({ genres: ["Action", "Adventure"], tags: ["Action", "Supernatural", "Female Protagonist", "Story Rich", "Adventure", "Third Person", "Atmospheric", "Singleplayer", "Horror", "Third-Person Shooter", "Sci-fi", "Surreal", "Psychological Horror", "Shooter", "Metroidvania"] }), "actionadventure");
  // Open-world boundary left as-is (optional in feedback): open-world RPGs keep Open World.
  assert.equal(id({ genres: ["RPG"], tags: ["Open World", "RPG", "Fantasy", "Adventure", "Singleplayer", "Moddable", "Dragons", "Story Rich"] }), "openworld");
  assert.equal(id({ genres: ["Action", "Adventure", "Racing"], tags: ["Open World", "Action", "Crime", "Shooter", "Third-Person Shooter", "Sexual Content", "Nudity"] }), "openworld");
});

test("sim6 feedback fixes: simulation weight, horror/adult gates, top-20 tags, genre dilution", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const b = props => smartGenreBucket(props)?.id ?? null;
  // EA SPORTS FC 26
  assert.equal(b({ genres: ["Simulation", "Sports"], tags: ["Football (Soccer)", "Multiplayer", "Controller", "Sports", "Simulation", "Singleplayer", "Local Co-Op", "Online Co-Op", "Competitive", "Realistic", "Family Friendly", "PvP", "eSports", "Local Multiplayer", "Modern", "Character Customization", "First-Person", "Economy", "Co-op", "Female Protagonist"] }), "sports");
  // Initial Drift Online
  assert.equal(b({ genres: ["Action", "Indie", "Massively Multiplayer", "Racing", "Simulation"], tags: ["Racing", "Open World", "Immersive Sim", "Driving", "Combat Racing", "Life Sim", "Physics", "PvP", "Automobile Sim", "MMORPG", "First-Person", "Action", "Third Person", "Relaxing", "Simulation", "Anime", "Multiplayer", "Atmospheric", "1990's", "Massively Multiplayer"] }), "racing");
  // Happy's Humble Burger Farm
  assert.equal(b({ genres: ["Action", "Adventure", "Indie", "Simulation"], tags: ["Horror", "First-Person", "Atmospheric", "Dark Humor", "Adventure", "Pixel Graphics", "Immersive Sim", "3D", "Time Management", "Survival Horror", "Management", "1990's", "Action", "Dystopian ", "Action-Adventure", "Old School", "Realistic", "Conspiracy", "Survival", "Lore-Rich"] }), "horror");
  // Paragnosia
  assert.equal(b({ genres: ["Adventure", "Casual", "Indie", "Simulation"], tags: ["Psychological Horror", "Hidden Object", "Atmospheric", "Stealth", "Puzzle", "First-Person", "Horror", "3D", "Time Manipulation", "Realistic", "Point & Click", "Demons", "Simulation", "Logic", "Psychological", "Adventure", "Dark", "Mystery", "Modern", "Controller"] }), "horror");
  // Hotline Miami
  assert.equal(b({ genres: ["Action", "Indie"], tags: ["Great Soundtrack", "Violent", "Action", "Indie", "Pixel Graphics", "Top-Down", "Gore", "1980s", "Fast-Paced", "Retro", "Psychedelic", "Difficult", "Singleplayer", "Surreal", "Top-Down Shooter", "2D", "Shooter", "Addictive", "Atmospheric", "Music"] }), "shooter");
  // Crown Champion: Legends of the Arena
  assert.equal(b({ genres: ["Action", "Adventure", "Indie", "RPG"], tags: ["RPG", "Adventure", "Indie", "Crime", "Puzzle", "Building", "Difficult", "Turn-Based", "Action", "Casual", "Fantasy", "JRPG", "Story Rich", "Beat 'em up", "Memes", "Pixel Graphics", "Atmospheric", "Sexual Content", "2D", "Strategy"] }), "rpg");
  // BACKROOMS: APPREHENSION
  assert.equal(b({ genres: ["Action", "Adventure", "Indie"], tags: ["Early Access", "PvP", "Multiplayer", "Social Deduction", "Survival Horror", "Shooter", "Horror", "Atmospheric", "Stealth", "Investigation", "Psychological Horror", "Online Co-Op", "Adventure", "Action-Adventure", "Exploration", "Immersive", "Gore", "First-Person", "Realistic", "FPS"] }), "horror");
  // Resident Evil 6
  assert.equal(b({ genres: ["Action", "Adventure"], tags: ["Action", "Zombies", "Co-op", "Third-Person Shooter", "Horror", "Online Co-Op", "Multiplayer", "Co-op Campaign", "Adventure", "Split Screen", "Local Co-Op", "Third Person", "Shooter", "Quick-Time Events", "Singleplayer", "Survival Horror", "Survival", "Female Protagonist", "Atmospheric", "Gore"] }), "horror");
  // Lost in Anomaly
  assert.equal(b({ genres: ["Indie", "Early Access"], tags: ["Early Access", "Psychological Horror", "Walking Simulator", "Horror", "Exploration", "Puzzle", "First-Person", "Immersive Sim", "3D", "Singleplayer", "Funny", "Surreal", "Controller", "Linear", "Realistic", "Atmospheric", "Simulation", "Mystery", "Psychological", "Adventure"] }), "horror");
  // LivingForest
  assert.equal(b({ genres: ["Action", "Adventure", "Casual", "Indie", "Racing", "RPG", "Simulation", "Sports", "Strategy"], tags: ["Racing", "Action", "Adventure", "RPG", "Casual", "Survival", "Simulation", "Open World", "Hunting", "Stylized", "City Builder", "FPS", "Third-Person Shooter", "Driving", "Automobile Sim", "3D Platformer", "Combat Racing", "Third Person", "Immersive Sim", "Singleplayer"] }), "shooter");
});

test("sim7 feedback fixes: party caps/damps, simulation vs puzzle/MMO, sniper family, adult/burger, sports/solitaire", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const b = props => smartGenreBucket(props)?.id ?? null;
  // Cook, Serve, Delicious!
  assert.equal(b({ genres: ["Action", "Indie", "Simulation", "Strategy"], tags: ["Indie", "Time Management", "Typing", "Difficult", "Cooking", "Management", "Arcade", "Strategy", "2D", "Funny", "Controller", "Simulation", "Family Friendly", "Comedy", "Co-op", "Local Co-Op", "Multiplayer", "Local Multiplayer", "Singleplayer", "4 Player Local"], tagVotes: {"Indie": 619, "Time Management": 459, "Typing": 454, "Difficult": 450, "Cooking": 449, "Management": 448, "Arcade": 441, "Strategy": 435, "2D": 434, "Funny": 422, "Controller": 422, "Simulation": 415, "Family Friendly": 407, "Comedy": 401, "Co-op": 399, "Local Co-Op": 394, "Multiplayer": 388, "Local Multiplayer": 388, "Singleplayer": 379, "4 Player Local": 372}, adultOnly: false }), "simulation");
  // Ale & Tale Tavern: First Pints
  assert.equal(b({ genres: ["Action", "Adventure", "Casual", "Indie", "Simulation", "Free To Play"], tags: ["Simulation", "Action", "Sandbox", "Action-Adventure", "Immersive Sim", "Time Management", "3D", "First-Person", "Cooking", "Stylized", "Management", "Family Friendly", "Relaxing", "Medieval", "Multiplayer", "Fantasy", "Combat", "Character Customization", "Crafting", "Inventory Management"], tagVotes: {"Simulation": 438, "Action": 395, "Sandbox": 383, "Action-Adventure": 365, "Immersive Sim": 359, "Time Management": 350, "3D": 346, "First-Person": 344, "Cooking": 331, "Stylized": 319, "Management": 317, "Family Friendly": 314, "Relaxing": 286, "Medieval": 283, "Multiplayer": 261, "Fantasy": 261, "Combat": 246, "Character Customization": 236, "Crafting": 227, "Inventory Management": 204}, adultOnly: false }), "simulation");
  // Battle Nations
  assert.equal(b({ genres: ["Casual", "Indie", "Simulation", "Strategy", "Free To Play"], tags: ["Strategy", "Simulation", "Turn-Based Strategy", "City Builder", "PvE", "Story Rich", "Base Building", "PvP", "RPG", "2D", "Isometric", "Funny", "Turn-Based Combat", "Turn-Based Tactics", "Military", "Casual", "War", "Multiplayer", "Singleplayer", "Stylized"], tagVotes: {"Strategy": 427, "Simulation": 421, "Turn-Based Strategy": 417, "City Builder": 414, "PvE": 409, "Story Rich": 398, "Base Building": 393, "PvP": 390, "RPG": 385, "2D": 377, "Isometric": 374, "Funny": 371, "Turn-Based Combat": 369, "Turn-Based Tactics": 367, "Military": 365, "Casual": 363, "War": 360, "Multiplayer": 357, "Singleplayer": 354, "Stylized": 347}, adultOnly: false }), "strategy");
  // Rocket League
  assert.equal(b({ genres: ["Sports", "Action", "Indie", "Racing"], tags: ["Multiplayer", "Football (Soccer)", "Competitive", "Sports", "Racing", "Team-Based", "Online Co-Op", "Football (American)", "Fast-Paced", "Co-op", "Action", "Funny", "Great Soundtrack", "Local Multiplayer", "Split Screen", "Local Co-Op", "Singleplayer", "4 Player Local", "Casual", "Indie"], tagVotes: {"Multiplayer": 6610, "Football (Soccer)": 5241, "Competitive": 4577, "Sports": 4018, "Racing": 3889, "Team-Based": 3425, "Online Co-Op": 2876, "Football (American)": 2412, "Fast-Paced": 2208, "Co-op": 2148, "Action": 1942, "Funny": 1902, "Great Soundtrack": 1676, "Local Multiplayer": 1623, "Split Screen": 1495, "Local Co-Op": 1356, "Singleplayer": 1235, "4 Player Local": 1215, "Casual": 1204, "Indie": 880}, adultOnly: false }), "sports");
  // Football Manager 2017
  assert.equal(b({ genres: ["Sports", "Simulation"], tags: ["Sports", "Football (Soccer)", "Simulation", "Management", "Football (American)", "Strategy", "Tactical", "Multiplayer", "Singleplayer", "Casual", "Action"], tagVotes: {"Sports": 262, "Football (Soccer)": 191, "Simulation": 187, "Management": 138, "Football (American)": 135, "Strategy": 93, "Tactical": 72, "Multiplayer": 42, "Singleplayer": 24, "Casual": 18, "Action": 5}, adultOnly: false }), "simulation");
  // Beautiful Japanese Scenery - Animated Jigsaws
  assert.equal(b({ genres: ["Casual", "Simulation"], tags: ["Puzzle", "Casual", "Simulation"], tagVotes: {"Puzzle": 28, "Casual": 24, "Simulation": 21}, adultOnly: false }), "puzzle");
  // Pixel Puzzles Mosaics
  assert.equal(b({ genres: ["Casual", "Indie", "Simulation", "Sports", "Strategy", "Free To Play"], tags: ["Casual", "Indie", "Strategy", "Simulation", "Free to Play", "Puzzle", "Sports"], tagVotes: {"Casual": 35, "Indie": 30, "Strategy": 29, "Simulation": 28, "Free to Play": 23, "Puzzle": 21, "Sports": 17}, adultOnly: false }), "puzzle");
  // Faerie Solitaire
  assert.equal(b({ genres: ["Casual", "Indie", "RPG"], tags: ["Solitaire", "Casual", "Board Game", "Card Game", "Tabletop", "RPG", "Cute", "Relaxing", "Puzzle", "Colorful", "Family Friendly", "Fantasy", "Dark Fantasy", "Adventure", "Singleplayer", "Beautiful", "Addictive", "Epic", "Great Soundtrack", "Indie"], tagVotes: {"Solitaire": 304, "Casual": 286, "Board Game": 282, "Card Game": 279, "Tabletop": 242, "RPG": 231, "Cute": 231, "Relaxing": 230, "Puzzle": 227, "Colorful": 220, "Family Friendly": 218, "Fantasy": 216, "Dark Fantasy": 214, "Adventure": 209, "Singleplayer": 202, "Beautiful": 202, "Addictive": 195, "Epic": 185, "Great Soundtrack": 172, "Indie": 158}, adultOnly: false }), "puzzle");
  // A Shelter Full of Cats
  assert.equal(b({ genres: ["Casual", "Indie"], tags: ["Cats", "Hidden Object", "Story Rich", "Relaxing", "Wholesome", "Emotional", "Cozy", "Hand-drawn", "Family Friendly", "Minimalist", "Cute", "Point & Click", "Colorful", "Singleplayer", "Adventure", "Creature Collector", "Casual", "Cartoony", "Puzzle", "Stylized"], tagVotes: {"Cats": 216, "Hidden Object": 211, "Story Rich": 205, "Relaxing": 198, "Wholesome": 193, "Emotional": 182, "Cozy": 178, "Hand-drawn": 168, "Family Friendly": 160, "Minimalist": 150, "Cute": 143, "Point & Click": 129, "Colorful": 126, "Singleplayer": 112, "Adventure": 96, "Creature Collector": 80, "Casual": 67, "Cartoony": 64, "Puzzle": 32, "Stylized": 26}, adultOnly: false }), "puzzle");
  // OMG Zombies!
  assert.equal(b({ genres: ["Action", "Strategy"], tags: ["Puzzle", "Horror", "Casual", "Arcade", "Shooter", "Survival", "Top-Down Shooter", "Strategy", "Dark Humor", "2D", "Top-Down", "Comic Book", "Post-apocalyptic", "Pixel Graphics", "Multiple Endings", "Hand-drawn", "Action", "Zombies", "Tactical", "Gore"], tagVotes: {"Puzzle": 251, "Horror": 245, "Casual": 244, "Arcade": 240, "Shooter": 237, "Survival": 231, "Top-Down Shooter": 230, "Strategy": 222, "Dark Humor": 218, "2D": 215, "Top-Down": 210, "Comic Book": 209, "Post-apocalyptic": 203, "Pixel Graphics": 195, "Multiple Endings": 189, "Hand-drawn": 180, "Action": 180, "Zombies": 165, "Tactical": 161, "Gore": 101}, adultOnly: false }), "shooter");
  // Secret World Legends
  assert.equal(b({ genres: ["Action", "Adventure", "Massively Multiplayer", "RPG", "Free To Play"], tags: ["MMORPG", "Massively Multiplayer", "Lovecraftian", "RPG", "Horror", "Story Rich", "Conspiracy", "Open World", "Action", "Free to Play", "Supernatural", "Mythology", "Adventure", "Exploration", "Multiplayer", "Puzzle", "Character Customization", "Third Person", "Zombies", "Atmospheric"], tagVotes: {"MMORPG": 317, "Massively Multiplayer": 314, "Lovecraftian": 308, "RPG": 305, "Horror": 244, "Story Rich": 231, "Conspiracy": 177, "Open World": 173, "Action": 171, "Free to Play": 166, "Supernatural": 149, "Mythology": 148, "Adventure": 144, "Exploration": 140, "Multiplayer": 135, "Puzzle": 133, "Character Customization": 100, "Third Person": 92, "Zombies": 92, "Atmospheric": 78}, adultOnly: false }), "horror");
  // Sniper Elite 3
  assert.equal(b({ genres: ["Action", "Adventure"], tags: ["Sniper", "Action", "Stealth", "Multiplayer", "Co-op", "World War II", "Shooter", "Adventure", "Third-Person Shooter", "Singleplayer", "Tactical", "War", "Third Person", "Gore", "Online Co-Op", "Open World", "FPS", "Strategy", "Atmospheric", "Simulation"], tagVotes: {"Sniper": 985, "Action": 561, "Stealth": 542, "Multiplayer": 426, "Co-op": 419, "World War II": 418, "Shooter": 386, "Adventure": 320, "Third-Person Shooter": 315, "Singleplayer": 233, "Tactical": 222, "War": 220, "Third Person": 214, "Gore": 192, "Online Co-Op": 191, "Open World": 176, "FPS": 148, "Strategy": 144, "Atmospheric": 131, "Simulation": 128}, adultOnly: false }), "shooter");
  // Zombie Army Trilogy
  assert.equal(b({ genres: ["Action"], tags: ["Zombies", "Co-op", "Action", "Multiplayer", "World War II", "Third-Person Shooter", "Horror", "Gore", "Sniper", "Survival", "Shooter", "Singleplayer", "Post-apocalyptic", "Survival Horror", "Third Person", "War", "FPS", "Open World", "Female Protagonist", "First-Person"], tagVotes: {"Zombies": 551, "Co-op": 300, "Action": 296, "Multiplayer": 258, "World War II": 242, "Third-Person Shooter": 236, "Horror": 232, "Gore": 229, "Sniper": 220, "Survival": 192, "Shooter": 191, "Singleplayer": 175, "Post-apocalyptic": 145, "Survival Horror": 120, "Third Person": 117, "War": 106, "FPS": 93, "Open World": 82, "Female Protagonist": 74, "First-Person": 72}, adultOnly: false }), "shooter");
  // Zombie Army 4: Dead War
  assert.equal(b({ genres: ["Action"], tags: ["Zombies", "Action", "Multiplayer", "Shooter", "Co-op", "Singleplayer", "Third-Person Shooter", "Third Person", "Gore", "Adventure", "Sniper", "Horror", "PvE", "World War II", "Violent", "Alternate History", "Combat", "Dark", "Demons", "Open World"], tagVotes: {"Zombies": 134, "Action": 119, "Multiplayer": 116, "Shooter": 114, "Co-op": 108, "Singleplayer": 87, "Third-Person Shooter": 85, "Third Person": 84, "Gore": 82, "Adventure": 64, "Sniper": 57, "Horror": 57, "PvE": 56, "World War II": 51, "Violent": 48, "Alternate History": 46, "Combat": 36, "Dark": 35, "Demons": 32, "Open World": 31}, adultOnly: false }), "shooter");
  // Dying Light
  assert.equal(b({ genres: ["Action", "Adventure", "RPG"], tags: ["Zombies", "Survival Horror", "Horror", "Online Co-Op", "Open World", "Parkour", "First-Person", "Survival", "Gore", "Open World Survival Craft", "Action", "FPS", "Multiplayer", "PvE", "Stealth", "PvP", "Post-apocalyptic", "Story Rich", "Action RPG", "Hack and Slash"], tagVotes: {"Zombies": 6200, "Survival Horror": 5839, "Horror": 5654, "Online Co-Op": 5208, "Open World": 5003, "Parkour": 4847, "First-Person": 4491, "Survival": 4401, "Gore": 4369, "Open World Survival Craft": 4338, "Action": 4306, "FPS": 4300, "Multiplayer": 4294, "PvE": 4119, "Stealth": 4073, "PvP": 4044, "Post-apocalyptic": 3972, "Story Rich": 3967, "Action RPG": 3667, "Hack and Slash": 3655}, adultOnly: false }), "openworld");
  // Dying Light 2: Reloaded Edition
  assert.equal(b({ genres: ["Action", "Adventure", "RPG"], tags: ["Open World", "Co-op", "Zombies", "Parkour", "Multiplayer", "Horror", "Gore", "Post-apocalyptic", "Survival", "First-Person", "Combat", "Exploration", "Singleplayer", "Action RPG", "Action", "Adventure", "Action-Adventure", "Violent", "Choices Matter", "Multiple Endings"], tagVotes: {"Open World": 1260, "Co-op": 1204, "Zombies": 1178, "Parkour": 1129, "Multiplayer": 1100, "Horror": 971, "Gore": 942, "Post-apocalyptic": 921, "Survival": 918, "First-Person": 916, "Combat": 909, "Exploration": 888, "Singleplayer": 873, "Action RPG": 844, "Action": 842, "Adventure": 829, "Action-Adventure": 826, "Violent": 818, "Choices Matter": 556, "Multiple Endings": 555}, adultOnly: false }), "openworld");
  // Burger
  assert.equal(b({ genres: ["Action", "Adventure", "Casual", "Indie", "Simulation"], tags: ["Psychological Horror", "Incremental", "Sexual Content", "Free to Play", "Action", "Casual", "Horror", "Souls-like", "Nudity", "Indie", "Simulation", "Story Rich", "Singleplayer", "Adventure", "LGBTQ+", "Anime", "World War II", "Gore", "Strategy", "FPS"], tagVotes: {"Psychological Horror": 155, "Incremental": 148, "Sexual Content": 121, "Free to Play": 114, "Action": 109, "Casual": 97, "Horror": 93, "Souls-like": 91, "Nudity": 90, "Indie": 88, "Simulation": 86, "Story Rich": 73, "Singleplayer": 72, "Adventure": 68, "LGBTQ+": 60, "Anime": 23, "World War II": 22, "Gore": 6, "Strategy": 5, "FPS": 5}, adultOnly: false }), "horror");
  // Insanity Clicker
  assert.equal(b({ genres: ["Adventure", "Casual", "Free To Play", "Indie", "RPG", "Simulation", "Strategy"], tags: ["Free to Play", "Incremental", "Horror", "Casual", "RPG", "Adventure", "Indie", "Simulation", "Nudity", "Strategy", "Gore", "Multiplayer", "Action", "Singleplayer", "Psychological Horror", "Zombies", "Female Protagonist", "Sexual Content", "Co-op", "Memes"], tagVotes: {"Free to Play": 212, "Incremental": 169, "Horror": 111, "Casual": 67, "RPG": 61, "Adventure": 58, "Indie": 57, "Simulation": 48, "Nudity": 48, "Strategy": 47, "Gore": 36, "Multiplayer": 33, "Action": 28, "Singleplayer": 19, "Psychological Horror": 18, "Zombies": 15, "Female Protagonist": 14, "Sexual Content": 14, "Co-op": 12, "Memes": 8}, adultOnly: false }), "simulation");
  // MapleStory 2
  assert.equal(b({ genres: [], tags: ["Massively Multiplayer", "RPG", "Adventure", "Casual", "MMORPG", "Action", "Anime", "Simulation", "Cute", "Character Customization", "Multiplayer", "Fantasy", "Building", "Open World", "Action RPG", "Colorful", "Sandbox", "Co-op", "Fighting", "Psychological Horror"], tagVotes: {"Massively Multiplayer": 210, "RPG": 187, "Adventure": 160, "Casual": 141, "MMORPG": 135, "Action": 134, "Anime": 122, "Simulation": 119, "Cute": 112, "Character Customization": 80, "Multiplayer": 58, "Fantasy": 54, "Building": 50, "Open World": 32, "Action RPG": 12, "Colorful": 12, "Sandbox": 10, "Co-op": 10, "Fighting": 9, "Psychological Horror": 7}, adultOnly: false }), "rpg");
});

test("sim8 feedback fixes: arcade fallback, Stray openworld gate, Fox Hime adult gate, Roguelike tie evidence", async () => {
  const { smartGenreBucket } = await import("../src/shell/categories.mjs");
  const b = props => smartGenreBucket(props)?.id ?? null;
  // Orbt XL
  assert.equal(b({ genres: ["Action", "Casual", "Indie"], tags: ["Arcade", "Difficult", "Relaxing", "2D", "Controller", "Action", "Score Attack", "Casual", "Minimalist", "Colorful", "Family Friendly", "Sci-fi", "Runner", "Space", "Physics", "Survival", "Retro", "Singleplayer", "Fast-Paced", "Indie"], tagVotes: {"Arcade": 196, "Difficult": 190, "Relaxing": 188, "2D": 187, "Controller": 180, "Action": 174, "Score Attack": 169, "Casual": 165, "Minimalist": 158, "Colorful": 155, "Family Friendly": 150, "Sci-fi": 144, "Runner": 141, "Space": 136, "Physics": 132, "Survival": 132, "Retro": 124, "Singleplayer": 118, "Fast-Paced": 114, "Indie": 101}, adultOnly: false }), "actionadventure");
  // Timberman
  assert.equal(b({ genres: ["Action", "Casual", "Indie"], tags: ["Casual", "Pixel Graphics", "Indie", "Multiplayer", "Action", "2D", "Singleplayer", "Arcade", "Difficult", "Local Multiplayer", "Incremental", "Funny", "Fast-Paced", "4 Player Local", "Score Attack"], tagVotes: {"Casual": 116, "Pixel Graphics": 98, "Indie": 96, "Multiplayer": 84, "Action": 60, "2D": 58, "Singleplayer": 45, "Arcade": 43, "Difficult": 34, "Local Multiplayer": 30, "Incremental": 29, "Funny": 25, "Fast-Paced": 22, "4 Player Local": 16, "Score Attack": 10}, adultOnly: false }), "actionadventure");
  // Shower With Your Dad Simulator 2015: Do You Still Shower With Your Dad
  assert.equal(b({ genres: ["Indie", "Action", "Simulation"], tags: ["Arcade", "2D", "Funny", "Story Rich", "Casual", "Controller", "Surreal", "Action", "Simulation", "Pixel Graphics", "Realistic", "Score Attack", "Comedy", "Memes", "Singleplayer", "Nudity", "Indie", "Mystery", "Puzzle", "Family Friendly"], tagVotes: {"Arcade": 373, "2D": 366, "Funny": 362, "Story Rich": 357, "Casual": 349, "Controller": 349, "Surreal": 347, "Action": 346, "Simulation": 346, "Pixel Graphics": 343, "Realistic": 339, "Score Attack": 329, "Comedy": 318, "Memes": 309, "Singleplayer": 297, "Nudity": 289, "Indie": 289, "Mystery": 134, "Puzzle": 134, "Family Friendly": 90}, adultOnly: false }), "actionadventure");
  // RetroMaze
  assert.equal(b({ genres: ["Indie", "Casual"], tags: ["Casual", "Indie", "Retro", "Puzzle", "2D", "Relaxing", "Singleplayer", "Difficult", "1980s", "Arcade", "Education", "Top-Down", "Colorful", "Stylized", "Dystopian ", "Aliens", "1990's", "Logic", "Family Friendly", "Soundtrack"], tagVotes: {"Casual": 135, "Indie": 129, "Retro": 128, "Puzzle": 123, "2D": 117, "Relaxing": 110, "Singleplayer": 104, "Difficult": 97, "1980s": 95, "Arcade": 87, "Education": 83, "Top-Down": 78, "Colorful": 76, "Stylized": 68, "Dystopian ": 66, "Aliens": 58, "1990's": 55, "Logic": 52, "Family Friendly": 49, "Soundtrack": 46}, adultOnly: false }), "puzzle");
  // Stray
  assert.equal(b({ genres: ["Adventure", "Indie"], tags: ["Cats", "Adventure", "Atmospheric", "Singleplayer", "Cyberpunk", "Exploration", "Cute", "Robots", "Puzzle", "Beautiful", "Third Person", "Horror", "Indie", "Sci-fi", "Dystopian ", "Open World", "Mystery", "Colorful", "Action", "Stealth"], tagVotes: {"Cats": 1893, "Adventure": 1472, "Atmospheric": 1285, "Singleplayer": 1247, "Cyberpunk": 1240, "Exploration": 1128, "Cute": 1123, "Robots": 970, "Puzzle": 959, "Beautiful": 934, "Third Person": 871, "Horror": 795, "Indie": 760, "Sci-fi": 755, "Dystopian ": 690, "Open World": 638, "Mystery": 592, "Colorful": 477, "Action": 477, "Stealth": 457}, adultOnly: false }), "adventure");
  // Fox Hime Zero
  assert.equal(b({ genres: ["Adventure", "Casual", "Indie", "RPG"], tags: ["Visual Novel", "Anime", "Cute", "Indie", "Romance", "Casual", "Adventure", "Singleplayer", "Hentai", "Foxes", "Dating Sim", "Great Soundtrack", "Story Rich", "2D"], tagVotes: {"Visual Novel": 156, "Anime": 143, "Cute": 90, "Indie": 77, "Romance": 67, "Casual": 64, "Adventure": 55, "Singleplayer": 51, "Hentai": 32, "Foxes": 25, "Dating Sim": 22, "Great Soundtrack": 14, "Story Rich": 13, "2D": 5}, adultOnly: false }), "story");
  // Fureraba ~Friend to Lover~
  assert.equal(b({ genres: ["Adventure", "Casual", "Simulation"], tags: ["Visual Novel", "Anime", "Dating Sim", "Simulation", "Romance", "Casual", "Adventure", "Story Rich", "Cute", "Hentai", "Comedy", "Singleplayer", "Psychological Horror", "2D", "Multiple Endings", "FPS", "Horror"], tagVotes: {"Visual Novel": 119, "Anime": 93, "Dating Sim": 86, "Simulation": 77, "Romance": 77, "Casual": 69, "Adventure": 62, "Story Rich": 60, "Cute": 56, "Hentai": 51, "Comedy": 45, "Singleplayer": 41, "Psychological Horror": 38, "2D": 37, "Multiple Endings": 28, "FPS": 26, "Horror": 26}, adultOnly: false }), "adult");
  // One Way Heroics
  assert.equal(b({ genres: ["RPG", "Indie"], tags: ["Side Scroller", "Mystery Dungeon", "Traditional Roguelike", "Dungeon Crawler", "Rogue-lite", "Perma Death", "Turn-Based", "JRPG", "Rogue-like", "2D", "RPG", "Cute", "Procedural Generation", "Anime", "Pixel Graphics", "Fantasy", "Adventure", "Retro", "Singleplayer", "Indie"], tagVotes: {"Side Scroller": 574, "Mystery Dungeon": 572, "Traditional Roguelike": 565, "Dungeon Crawler": 564, "Rogue-lite": 561, "Perma Death": 551, "Turn-Based": 548, "JRPG": 546, "Rogue-like": 539, "2D": 279, "RPG": 279, "Cute": 272, "Procedural Generation": 268, "Anime": 257, "Pixel Graphics": 254, "Fantasy": 244, "Adventure": 235, "Retro": 227, "Singleplayer": 225, "Indie": 203}, adultOnly: false }), "roguelike");
  // Stronghold HD
  assert.equal(b({ genres: ["Strategy", "Simulation"], tags: ["Real Time Tactics", "City Builder", "Colony Sim", "Medieval", "Building", "Sandbox", "Economy", "Tower Defense", "Base-Building", "RTS", "Strategy", "2D", "Isometric", "Funny", "Historical", "Simulation", "Open World", "Atmospheric", "Resource Management", "Comedy"], tagVotes: {"Real Time Tactics": 478, "City Builder": 474, "Colony Sim": 460, "Medieval": 454, "Building": 453, "Sandbox": 450, "Economy": 443, "Tower Defense": 441, "Base-Building": 435, "RTS": 432, "Strategy": 431, "2D": 253, "Isometric": 245, "Funny": 239, "Historical": 237, "Simulation": 227, "Open World": 220, "Atmospheric": 216, "Resource Management": 215, "Comedy": 212}, adultOnly: false }), "simulation");
  // Bit Blaster XL stays Shooter (gate keeps arcade fallback off above 10)
  assert.equal(b({ genres: ["Action", "Casual", "Indie"], tags: ["Bullet Hell", "Shoot 'Em Up", "Difficult", "Shooter", "Arcade", "Twin Stick Shooter", "2D", "Indie", "Casual", "Fast-Paced", "Score Attack", "Great Soundtrack", "Minimalist", "Colorful", "Space"], tagVotes: {} }), "shooter");
});
