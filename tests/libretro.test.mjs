import test from "node:test";
import assert from "node:assert/strict";
import {
  libretroSystem,
  libretroSystems,
  libretroStems,
  parseLibretroDat,
  buildLibretroIndex,
  matchLibretroName,
  libretroThumbUrl,
  libretroArtUrl,
  libretroArtUrls,
  clearLibretroCatalog,
} from "../src/shell/libretro.mjs";

test("libretroSystem maps ROM import sources and console platform names", () => {
  assert.equal(libretroSystem({ imported: { source: "rom:ps3" } }), "Sony - PlayStation 3");
  assert.equal(libretroSystem({ source: "ROM scan", platform: { name: "Nintendo GameCube" } }), "Nintendo - GameCube");
  assert.equal(libretroSystem({ source: "ROM scan", platform: { name: "Nintendo Game Boy Advance" } }), "Nintendo - Game Boy Advance");
  assert.equal(libretroSystem({ source: "Steam", platform: { name: "PC" } }), "");
  assert.equal(libretroSystem({ imported: { source: "rom:switch" } }), "", "Switch has no libretro-thumbnails system");
});

test("libretroStems reads the ROM name, walks past EBOOT.BIN shells and falls back to the display name", () => {
  assert.deepEqual(
    libretroStems({ name: "Rayman", imported: { externalId: "/roms/ps1/games/Rayman (USA)/Rayman (USA).cue" } }),
    ["Rayman (USA)", "Rayman"]
  );
  assert.deepEqual(
    libretroStems({ name: "Pokemon Emerald", imported: { externalId: "/roms/gb-gba/games/pokemon emerald/pokemon emerald.gba" } }),
    ["pokemon emerald", "Pokemon Emerald"]
  );
  assert.deepEqual(
    libretroStems({
      name: "God of War Ascension",
      imported: { externalId: "/roms/ps3/games/God of War - Ascension/PS3_GAME/USRDIR/EBOOT.BIN" },
    }),
    ["God of War - Ascension", "God of War Ascension"]
  );
  assert.deepEqual(
    libretroStems({ name: "Rayman 2", launchConfig: { executable: "/roms/ps1/Rayman 2/Rayman 2 (USA).bin" }, imported: {} }),
    ["Rayman 2 (USA)", "Rayman 2"],
    "launch executable wins over the imported path"
  );
  assert.deepEqual(libretroStems({ name: "Mystery Game" }), ["Mystery Game"]);
});

test("parseLibretroDat reads clrmamepro game names and skips the header", () => {
  const dat =
    'clrmamepro (\n\tname "Nintendo - Game Boy Advance"\n)\n\ngame (\n\tname "Pokemon - Emerald Version (USA, Europe)"\n\tdescription "x"\n)\n\ngame (\n\tname "Pokemon - FireRed Version (USA)"\n)\n';
  assert.deepEqual(parseLibretroDat(dat), ["Pokemon - Emerald Version (USA, Europe)", "Pokemon - FireRed Version (USA)"]);
});

test("matchLibretroName resolves loose ROM names to No-Intro names, region-aware", () => {
  const index = buildLibretroIndex([
    "Pokemon - Emerald Version (USA, Europe)",
    "Pokemon - Emerald Version (Japan)",
    "Pokemon - FireRed Version (USA)",
    "Pokemon - Black Version (USA, Europe)",
    "Pokemon - Black Version 2 (USA, Europe)",
    "Pokemon - Crystal Version (USA, Europe)",
    "Rayman (USA)",
    "Rayman (Europe)",
    "Rayman 2 - The Great Escape (USA) (En,Fr,Es)",
  ]);
  assert.equal(matchLibretroName(index, "pokemon emerald"), "Pokemon - Emerald Version (USA, Europe)");
  assert.equal(matchLibretroName(index, "pokemon fire red"), "Pokemon - FireRed Version (USA)");
  assert.equal(matchLibretroName(index, "pokemon black"), "Pokemon - Black Version (USA, Europe)");
  assert.equal(matchLibretroName(index, "pokemon black 2"), "Pokemon - Black Version 2 (USA, Europe)");
  assert.equal(matchLibretroName(index, "Pokemon - Crystal Version"), "Pokemon - Crystal Version (USA, Europe)");
  assert.equal(matchLibretroName(index, "Rayman (USA) (En,Fr,Es)"), "Rayman (USA)");
  assert.equal(matchLibretroName(index, "Rayman 2 - The Great Escape (USA)"), "Rayman 2 - The Great Escape (USA) (En,Fr,Es)");
  assert.equal(matchLibretroName(index, "Rayman 2 - The Great Escape"), "Rayman 2 - The Great Escape (USA) (En,Fr,Es)");
  assert.equal(matchLibretroName(index, "pokemon platnium"), "", "a typo must not pull another game's art");
});

test("libretroThumbUrl encodes the repo path", () => {
  assert.equal(
    libretroThumbUrl("Nintendo - Game Boy Advance", "Named_Boxarts", "Pokemon - Emerald Version (USA, Europe)"),
    "https://raw.githubusercontent.com/libretro/libretro-thumbnails/master/Nintendo%20-%20Game%20Boy%20Advance/Named_Boxarts/Pokemon%20-%20Emerald%20Version%20(USA%2C%20Europe).png"
  );
  assert.ok(
    libretroThumbUrl("Sony - PlayStation", "Named_Snaps", "Rayman (USA)").endsWith("/Sony%20-%20PlayStation/Named_Snaps/Rayman%20(USA).png")
  );
});

test("libretroArtUrls uses the system DAT, else the GitHub boxart listing, else the raw stem", async () => {
  const dat = 'game (\n\tname "Pokemon - Emerald Version (USA, Europe)"\n)\n';
  const game = {
    name: "Pokemon Emerald",
    imported: { source: "rom:gba", externalId: "/roms/gb-gba/games/pokemon emerald/pokemon emerald.gba" },
  };

  clearLibretroCatalog();
  const seen = [];
  const thumbnailDat = async url => {
    seen.push(url);
    const first = url.startsWith("https://raw.githubusercontent.com/libretro/libretro-thumbnails/master/");
    return { ok: first, status: first ? 200 : 404, text: async () => dat, json: async () => null };
  };
  const cover = await libretroArtUrl(game, "cover", { fetchImpl: thumbnailDat });
  assert.equal(cover, libretroThumbUrl("Nintendo - Game Boy Advance", "Named_Boxarts", "Pokemon - Emerald Version (USA, Europe)"));
  assert.equal(seen.length, 1, "the thumbnails-repo DAT answers first");

  clearLibretroCatalog();
  const listing = async url => {
    if (url.startsWith("https://api.github.com/")) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => [
          { name: "Pokemon Alpha Sapphire (USA).png", type: "file" },
          { name: "Pokemon X (USA).png", type: "file" },
          { name: "README.md", type: "file" },
        ],
      };
    }
    return { ok: false, status: 404, text: async () => "", json: async () => null };
  };
  const ds3 = await libretroArtUrl(
    {
      name: "pokemon alpha sapphire",
      imported: { source: "rom:3ds", externalId: "/roms/3ds/games/pokemon alpha sapphire/pokemon alpha sapphire.3ds" },
    },
    "cover",
    { fetchImpl: listing }
  );
  assert.equal(ds3, libretroThumbUrl("Nintendo - Nintendo 3DS", "Named_Boxarts", "Pokemon Alpha Sapphire (USA)"));

  clearLibretroCatalog();
  const noCatalog = async () => ({ ok: false, status: 403, text: async () => "", json: async () => null });
  const raw = await libretroArtUrls(
    { name: "Stub Game", imported: { source: "rom:xbox360", externalId: "/roms/xbox360/0000000000000000/00007000/default.xex" } },
    "cover",
    { fetchImpl: noCatalog }
  );
  assert.deepEqual(raw, [
    libretroThumbUrl("Microsoft - Xbox 360", "Named_Boxarts", "00007000"),
    libretroThumbUrl("Microsoft - Xbox 360", "Named_Boxarts", "Stub Game"),
  ], "no list: every stem (content-id folder + display name) is tried verbatim");

  clearLibretroCatalog();
  const snaps = await libretroArtUrl(game, "background", { fetchImpl: thumbnailDat });
  assert.ok(snaps.includes("/Named_Snaps/"), "non-cover kinds use Named_Snaps");

  assert.equal(await libretroArtUrl({ name: "Hades", source: "Steam" }, "cover", { fetchImpl: noCatalog }), "");
});

test("Game Boy entries try both Game Boy and Game Boy Color folders", async () => {
  clearLibretroCatalog();
  const empty = async () => ({ ok: false, status: 404, text: async () => "", json: async () => null });
  const urls = await libretroArtUrls(
    { name: "Pokemon - Yellow Version", imported: { source: "rom:gbc", externalId: "/roms/gb-gba/games/pokemon yellow/Pokemon - Yellow Version (USA, Europe).gbc" } },
    "cover",
    { fetchImpl: empty }
  );
  assert.deepEqual(urls, [
    libretroThumbUrl("Nintendo - Game Boy Color", "Named_Boxarts", "Pokemon - Yellow Version (USA, Europe)"),
    libretroThumbUrl("Nintendo - Game Boy Color", "Named_Boxarts", "Pokemon - Yellow Version"),
    libretroThumbUrl("Nintendo - Game Boy", "Named_Boxarts", "Pokemon - Yellow Version (USA, Europe)"),
    libretroThumbUrl("Nintendo - Game Boy", "Named_Boxarts", "Pokemon - Yellow Version"),
  ]);
});
