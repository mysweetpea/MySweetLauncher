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
