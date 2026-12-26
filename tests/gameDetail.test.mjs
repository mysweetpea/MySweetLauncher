import test from "node:test";
import assert from "node:assert/strict";
import {
  activitySummary,
  activityWindow,
  compareBuilds,
  decodeEntities,
  descriptionIsHtml,
  deckBadge,
  executableName,
  languageRows,
  parseRequirementLines,
  protonTone,
  resolveAppId,
  reviewAuthor,
  screenshotItems,
  steamThumb,
} from "../src/shell/gameDetail.mjs";

test("resolveAppId: steam import beats links, links beat the achievements link", () => {
  assert.equal(resolveAppId({ imported: { source: "steam", externalId: "291550" }, links: [{ url: "https://store.steampowered.com/app/999/" }] }), "291550");
  assert.equal(resolveAppId({ imported: { source: "folder", externalId: "/games/x" }, links: [{ url: "https://store.steampowered.com/app/400/" }] }), "400");
  assert.equal(resolveAppId({ imported: null, links: [{ url: "https://www.ign.com/games/x" }] }, { appid: "1145360" }), "1145360");
  assert.equal(resolveAppId({ imported: null, links: [] }, { appid: "" }), "");
  assert.equal(resolveAppId(null), "");
});

test("steamThumb swaps the 1920x1080 suffix only", () => {
  assert.equal(
    steamThumb("https://cdn/steam/apps/1/ss_abc.1920x1080.jpg?t=1"),
    "https://cdn/steam/apps/1/ss_abc.600x338.jpg?t=1"
  );
  assert.equal(steamThumb("https://cdn/other.jpg"), "https://cdn/other.jpg");
  assert.deepEqual(screenshotItems(["https://cdn/a.1920x1080.jpg", null]), [
    { id: "shot-0", kind: "screenshot", thumb: "https://cdn/a.600x338.jpg", full: "https://cdn/a.1920x1080.jpg" },
  ]);
});

test("parseRequirementLines splits label/value and drops bare headers", () => {
  const rows = parseRequirementLines([
    "Minimum:",
    "OS: Windows 10/11",
    "Memory: 16 GB RAM",
    "Additional Notes: SSD recommended: use it",
    "Requires 64-bit processor",
    "",
  ]);
  assert.deepEqual(rows, [
    { label: "OS", value: "Windows 10/11" },
    { label: "Memory", value: "16 GB RAM" },
    { label: "Additional Notes", value: "SSD recommended: use it" },
    { label: "", value: "Requires 64-bit processor" },
  ]);
});

test("languageRows prefers detailed audio flags, falls back to names", () => {
  assert.deepEqual(
    languageRows([{ name: "English", audio: true }, { name: "German", audio: false }], ["English", "German"]),
    [
      { name: "English", captions: true, audio: true },
      { name: "German", captions: true, audio: false },
    ]
  );
  assert.deepEqual(languageRows(null, ["English", "Japanese"]), [
    { name: "English", captions: true, audio: null },
    { name: "Japanese", captions: true, audio: null },
  ]);
  assert.deepEqual(languageRows([], null), []);
});

test("deckBadge + protonTone map categories to tones", () => {
  assert.deepEqual(deckBadge({ category: "verified", label: "Verified" }), { label: "Verified", tone: "good" });
  assert.deepEqual(deckBadge({ category: "unsupported", label: "Unsupported" }), { label: "Unsupported", tone: "bad" });
  assert.equal(deckBadge(null), null);
  assert.equal(protonTone("Gold"), "good");
  assert.equal(protonTone("bronze"), "warn");
  assert.equal(protonTone("borked"), "bad");
  assert.equal(protonTone(""), "muted");
});

test("compareBuilds compares build IDs and Steam patch versions", () => {
  assert.deepEqual(compareBuilds("Build 23475575", { buildId: "24716659" }), {
    state: "outdated",
    label: "Newer official build available (24716659)",
  });
  assert.equal(compareBuilds("24716659", { buildId: "24716659" }).state, "current");
  assert.equal(compareBuilds("Build 25000000", { buildId: "24716659" }).state, "newer");
  assert.equal(compareBuilds("1.1.11", { buildId: "24716659" }).state, "untracked");
  assert.equal(compareBuilds("Build 24716659", null).state, "unknown");
  // mapped Steam versions (from official patch announcements)
  const fish = { buildId: "25604825", version: "1.1.3", label: "v1.1.3" };
  assert.deepEqual(compareBuilds("v1.1.2", fish), { state: "outdated", label: "Update available — v1.1.3" });
  assert.equal(compareBuilds("v1.1.3", fish).state, "current");
  assert.equal(compareBuilds("1.1.0", fish).state, "outdated");
  assert.equal(compareBuilds("v1.2.0", fish).state, "newer");
  assert.equal(compareBuilds("Build 25604825", fish).state, "current");
  assert.deepEqual(compareBuilds("Build 25000000", fish), { state: "outdated", label: "Update available — v1.1.3" });
  // a version without a mapped latest version still cannot be sorted against a bare build id
  assert.equal(compareBuilds("v1.1.3", { buildId: "25604825" }).state, "untracked");
  // site-style labels: AnkerGames "B <id>" and letter-suffixed versions
  assert.equal(compareBuilds("B 25000000", fish).state, "outdated");
  assert.equal(compareBuilds("B 25604825", fish).state, "current");
  assert.equal(compareBuilds("1.0.1n", { version: "1.0.1o" }).state, "outdated");
  assert.equal(compareBuilds("V 1.0.1o", { version: "1.0.1o" }).state, "current");
  assert.equal(compareBuilds("1.01.08a", { version: "1.01.08b" }).state, "outdated");
  assert.equal(compareBuilds("v1.1.3", { label: "v1.1.3" }).state, "current");
  assert.deepEqual(compareBuilds("Build 23475575", { version: "1.1.3" }), {
    state: "untracked",
    label: "Cannot compare installed build 23475575 with v1.1.3 — latest has no Steam build ID",
  });
});

test("activitySummary: week window, longest session, average", () => {
  const now = new Date();
  const iso = offsetDays => {
    const d = new Date(now.getTime() - offsetDays * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const activity = [
    { date: iso(30), seconds: 36000 },
    { date: iso(0), seconds: 1800 },
    { date: iso(2), seconds: 1200 },
  ];
  const sessions = [{ seconds: 3600 }, { seconds: 1800 }, { seconds: 600 }];
  const summary = activitySummary(activity, sessions, 18000, 6);
  assert.equal(summary.weekSeconds, 3000);
  assert.equal(summary.longestSeconds, 3600);
  assert.equal(summary.averageSeconds, 3000);
  assert.equal(activitySummary([], [], 0, 0).longestSeconds, 0);
});

test("executableName takes the file name out of posix and windows paths", () => {
  assert.equal(executableName({ launchConfig: { executable: "/mnt/games/AC/ACShadows.exe" } }), "ACShadows.exe");
  assert.equal(executableName({ launchConfig: { executable: "C:\\Games\\X\\game.exe" } }), "game.exe");
  assert.equal(executableName({ launchConfig: { executable: "steam://rungameid/291550" } }), "");
  assert.equal(executableName({ launchConfig: null }), "");
});

test("decodeEntities decodes named and numeric entities", () => {
  assert.equal(decodeEntities("Android &amp; Steam &#39;x&#39; &lt;3 &quot;q&quot;"), "Android & Steam 'x' <3 \"q\"");
  assert.equal(decodeEntities("plain text"), "plain text");
  assert.equal(decodeEntities(""), "");
});

test("activityWindow pads UTC days and anchors on the latest recorded day", () => {
  const rows = activityWindow([{ date: "2026-12-20", seconds: 3600 }], 14, new Date("2026-12-21T15:00:00Z"));
  assert.equal(rows.length, 14);
  assert.equal(rows[13].date, "2026-12-21");
  assert.equal(rows[13].seconds, 0);
  assert.equal(rows[12].date, "2026-12-20");
  assert.equal(rows[12].seconds, 3600);
  const ahead = activityWindow([{ date: "2026-12-22", seconds: 60 }], 14, new Date("2026-12-21T15:00:00Z"));
  assert.equal(ahead[13].date, "2026-12-22");
  assert.equal(ahead[13].seconds, 60);
  assert.deepEqual(activityWindow([], 14, new Date("2026-12-21T00:00:00Z")), []);
});

test("reviewAuthor treats Steam's literal null author as missing", () => {
  assert.equal(reviewAuthor({ author: "KidwithSmurf" }), "KidwithSmurf");
  assert.equal(reviewAuthor({ author: "null" }), "Steam player");
  assert.equal(reviewAuthor({ author: "  " }), "Steam player");
  assert.equal(reviewAuthor({}), "Steam player");
  assert.equal(reviewAuthor(null), "Steam player");
});

test("resolveAppId ignores an achievements appid detected from an executable folder", () => {
  const game = { imported: null, links: [] };
  assert.equal(
    resolveAppId(game, { appid: "3764200", appidSource: "detected" }),
    "",
    "auto-detected exe appid must not pull another game's Steam metadata"
  );
  assert.equal(
    resolveAppId(game, { appid: "3764200", appidSource: "override" }),
    "3764200",
    "an explicitly linked achievements appid is still respected"
  );
  assert.equal(resolveAppId(game, { appid: "1145360" }), "1145360", "legacy payloads without a source keep working");
});

test("descriptionIsHtml tells Steam about HTML from plain blurbs", () => {
  assert.equal(descriptionIsHtml("<p>Hello <strong>world</strong></p>"), true);
  assert.equal(descriptionIsHtml('<img src="https://cdn.example/a.png">'), true);
  assert.equal(descriptionIsHtml("Deadlock is a multiplayer game by Valve."), false);
  assert.equal(descriptionIsHtml("Use the <Enter> key to confirm"), false, "a bare angle-bracket word is not HTML");
  assert.equal(descriptionIsHtml(""), false);
});
