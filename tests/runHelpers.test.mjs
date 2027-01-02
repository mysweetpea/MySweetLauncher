import test from "node:test";
import assert from "node:assert/strict";
import { deriveInstallDir, inferRunner, normalizeSteamTarget, offerableDataHomes, validateRunTarget, sourceLauncherLabel } from "../src/shell/runHelpers.mjs";

test("offerableDataHomes hides inspected prefixes with no saved data", () => {
  const homes = [
    { id: "empty", launcher: "Ascendara", hasData: false, checked: true },
    { id: "real", launcher: "Steam", hasData: true, checked: true },
    { id: "unchecked", launcher: "Lutris", hasData: false, checked: false },
  ];
  assert.deepEqual(offerableDataHomes(homes).map(home => home.id), ["real", "unchecked"]);
  assert.deepEqual(offerableDataHomes([]), []);
  assert.deepEqual(offerableDataHomes(null), []);
});

test("deriveInstallDir uses the executable parent and steps out of generic folders", () => {
  assert.equal(deriveInstallDir("/mnt/games/drmfree/Game/Game.exe"), "/mnt/games/drmfree/Game");
  assert.equal(deriveInstallDir("/mnt/games/drmfree/Game/Binaries/Win64/Game.exe"), "/mnt/games/drmfree/Game");
  assert.equal(deriveInstallDir("/mnt/games/drmfree/Game/bin/Game.exe"), "/mnt/games/drmfree/Game");
  assert.equal(deriveInstallDir("/mnt/games/drmfree/Game/Game.exe"), "/mnt/games/drmfree/Game");
  assert.equal(deriveInstallDir("Game.exe"), "");
  assert.equal(deriveInstallDir(""), "");
});

test("inferRunner picks Proton for .exe and Native for Linux launchers only", () => {
  assert.equal(inferRunner("/x/GoWR.exe"), "proton");
  assert.equal(inferRunner("/x/Some Game/Binary.EXE"), "proton");
  assert.equal(inferRunner("/x/game.sh"), "native");
  assert.equal(inferRunner("/x/Game.AppImage"), "native");
  assert.equal(inferRunner("/x/Game/launch"), "");
  assert.equal(inferRunner(""), "");
});

test("normalizeSteamTarget accepts an app id, a store URL or a steam link", () => {
  assert.equal(normalizeSteamTarget("291550"), "steam://rungameid/291550");
  assert.equal(normalizeSteamTarget("https://store.steampowered.com/app/291550/Brawlhalla/"), "steam://rungameid/291550");
  assert.equal(normalizeSteamTarget("STEAM://rungameid/291550"), "steam://rungameid/291550");
  assert.equal(normalizeSteamTarget("  steam://rungameid/291550  "), "steam://rungameid/291550");
  assert.equal(normalizeSteamTarget(""), "");
  assert.equal(normalizeSteamTarget("not a link"), "not a link");
});

test("validateRunTarget gates the How to run step on a launchable target", () => {
  // empty target: neither ready nor an error (Next stays off, no red text yet)
  assert.deepEqual(validateRunTarget({ runner: "native", executable: "" }, null), { ok: false, state: "empty", message: "" });
  // steam link shape only — no file probe needed; a bare app id counts too (normalised on blur)
  assert.equal(validateRunTarget({ runner: "steam", executable: "steam://rungameid/291550" }, null).ok, true);
  assert.equal(validateRunTarget({ runner: "steam", executable: "291550" }, null).ok, true);
  assert.equal(validateRunTarget({ runner: "steam", executable: "STEAM://rungameid/291550" }, null).ok, true);
  assert.equal(validateRunTarget({ runner: "steam", executable: "https://store.steampowered.com/app/291550/Brawlhalla/" }, null).ok, true);
  assert.equal(validateRunTarget({ runner: "steam", executable: "https://example.com/app/1" }, null).ok, false);
  const folder = validateRunTarget({ runner: "native", executable: "/x/folder" }, { exists: true, isFile: false, executable: false });
  assert.equal(folder.ok, false);
  assert.match(folder.message, /folder/i);
  assert.equal(validateRunTarget({ runner: "emulator", executable: "ps2" }, null).message, "Emulator ready");
  assert.equal(validateRunTarget({ runner: "steam", executable: "https://example.com/x" }, null).ok, false);
  // commands are free-form
  assert.equal(validateRunTarget({ runner: "command", executable: "gamescope -- %command%" }, null).ok, true);
  // native / proton need a real file
  assert.deepEqual(validateRunTarget({ runner: "native", executable: "/x/game" }, null), {
    ok: false,
    state: "checking",
    message: "Checking the file…",
  });
  const missing = validateRunTarget({ runner: "native", executable: "/x/game" }, { exists: false, isFile: false, executable: false });
  assert.equal(missing.ok, false);
  assert.equal(missing.state, "error");
  assert.match(missing.message, /not found/i);
  const noBit = validateRunTarget({ runner: "native", executable: "/x/game" }, { exists: true, isFile: true, executable: false });
  assert.equal(noBit.ok, false);
  assert.match(noBit.message, /not executable/i);
  // proton only needs the file (umu/proton runs the .exe)
  assert.equal(validateRunTarget({ runner: "proton", executable: "/x/game.exe" }, { exists: true, isFile: true, executable: false }).ok, true);
  assert.equal(validateRunTarget({ runner: "native", executable: "/x/game" }, { exists: true, isFile: true, executable: true }).ok, true);
});

test("sourceLauncherLabel maps copied-from prefix paths to launcher names", () => {
  assert.equal(sourceLauncherLabel(""), "");
  assert.equal(sourceLauncherLabel("/mnt/games/.ascendara/prefixes/123"), "Ascendara");
  assert.equal(sourceLauncherLabel("/home/u/.local/share/lutris/pfx/5"), "Lutris");
  assert.equal(sourceLauncherLabel("/mnt/games/Heroic/Prefixes/Abzu"), "Heroic");
  assert.equal(sourceLauncherLabel("/steam/steamapps/compatdata/367520"), "Steam");
  assert.equal(sourceLauncherLabel("/mnt/games/prefixes/123"), "Another folder");
  assert.equal(sourceLauncherLabel("/prefix"), "Another folder");
  assert.equal(sourceLauncherLabel("/custom/p", [{ path: "/custom/p", launcher: "Bottles" }]), "Bottles");
});
