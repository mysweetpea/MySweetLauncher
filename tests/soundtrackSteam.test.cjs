const test = require("node:test");
const assert = require("node:assert/strict");
const { parseSteamDiscs } = require("../electron/modules/core/soundtrack.js");

const track = (n, name, dur) =>
  `<div class="music_album_track_ctn"><div class="music_album_track_number">${n}</div><div class="music_album_track_name">${name}</div><div class="music_album_track_duration">${dur}</div></div>`;

const sample = `
<div class="music_album_track_listing_ctn" data-discnumber="2">
  ${track(1, "Second Disc &amp; More", "4:00")}
</div>
<div class="music_album_track_listing_ctn active" data-discnumber="1">
  ${track(1, "Dirtmouth", "2:30")}${track(2, "Greenpath", "3:30")}
</div>`;

test("parseSteamDiscs parses multiple discs, decodes entities, sums durations and sorts by disc number", () => {
  const discs = parseSteamDiscs(sample);
  assert.equal(discs.length, 2);
  assert.equal(discs[0].disc, 1);
  assert.equal(discs[0].tracks.length, 2);
  assert.equal(discs[0].tracks[0].title, "Dirtmouth");
  assert.equal(discs[0].total, "6:00");
  assert.equal(discs[1].disc, 2);
  assert.equal(discs[1].tracks[0].title, "Second Disc & More");
  assert.equal(discs[1].total, "4:00");
});

test("parseSteamDiscs returns empty array when page has no track tables", () => {
  assert.deepEqual(parseSteamDiscs("<html><body>No soundtrack</body></html>"), []);
});
