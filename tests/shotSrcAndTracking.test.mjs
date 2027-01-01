import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { shotSrc } from "../src/shell/shotSrc.mjs";

const require = createRequire(import.meta.url);
const { isAutoTracked } = require("../electron/modules/core/achievements.js");

test("shotSrc passes through existing URLs and converts local paths with proper encoding", () => {
  assert.equal(shotSrc(""), "");
  assert.equal(
    shotSrc("msp-artwork://achshot/game-1/shot.png"),
    "msp-artwork://achshot/game-1/shot.png"
  );
  assert.equal(shotSrc("https://example.com/a.png"), "https://example.com/a.png");
  assert.equal(shotSrc("/tmp/my shot#1?.png"), "file:///tmp/my%20shot%231%3F.png");
  assert.equal(shotSrc("C:\\shots\\my pic#1.png"), "file:///C:/shots/my%20pic%231.png");
  assert.equal(shotSrc("C:/shots/other.png"), "file:///C:/shots/other.png");
  const unc = shotSrc("\\\\server\\share\\a #b.png");
  assert.equal(shotSrc("C:\\shots\\100%20real.png"), "file:///C:/shots/100%2520real.png");
  assert.equal(shotSrc("C:\\shots\\100%.png"), "file:///C:/shots/100%25.png");
  assert.equal(shotSrc("\\\\?\\C:\\shots\\long.png"), "file:///C:/shots/long.png");
  assert.equal(shotSrc("\\\\?\\UNC\\srv\\sh\\a #b.png"), "file://srv/sh/a%20%23b.png");
  assert.equal(unc, "file://server/share/a%20%23b.png");
});

test("isAutoTracked marks only supported local families with a non-mismatched plan entry as auto-tracked", () => {
  assert.equal(isAutoTracked({ retro: true, emulator: "rpcs3", entry: null }), true);
  for (const family of ["flt", "sse", "razor1911", "uplay_orbit", "unknown"]) {
    assert.equal(
      isAutoTracked({ retro: false, emulator: family, entry: { gameId: "g1" } }),
      false,
      family
    );
  }
  for (const family of ["goldberg", "tenoke", "steam_emu", "uplay_r2"]) {
    assert.equal(
      isAutoTracked({ retro: false, emulator: family, entry: { gameId: "g1" } }),
      true,
      family
    );
  }
  assert.equal(isAutoTracked({ retro: false, emulator: "tenoke", entry: null }), false);
  assert.equal(
    isAutoTracked({
      retro: false,
      emulator: "tenoke",
      entry: { gameId: "g1", emulatorMismatch: true },
    }),
    false
  );
});
