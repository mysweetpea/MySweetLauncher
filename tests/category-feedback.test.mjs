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
