import test from "node:test";
import assert from "node:assert/strict";
import {
  activityChartData,
  bucketSessionSlices,
  activityFacts,
  compareBuilds,
  decodeEntities,
  defaultActivityPeriod,
  descriptionIsHtml,
  deckBadge,
  executableName,
  languageRows,
  niceChartScale,
  parseRequirementLines,
  protonTone,
  resolveAppId,
  reviewAuthor,
  screenshotItems,
  steamThumb,
  visualSessionSegments,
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

test("activityChartData pads LOCAL days and anchors on the latest recorded day", () => {
  const now = new Date(2026, 11, 21, 15);
  const { buckets: rows } = activityChartData([{ date: "2026-12-20", seconds: 3600 }], "7d", now);
  assert.equal(rows.length, 7);
  assert.equal(rows[6].key, "2026-12-21");
  assert.equal(rows[6].seconds, 0);
  assert.equal(rows[5].key, "2026-12-20");
  assert.equal(rows[5].seconds, 3600);
  const { buckets: ahead } = activityChartData([{ date: "2026-12-22", seconds: 60 }], "7d", now);
  assert.equal(ahead[6].key, "2026-12-22");
  assert.equal(ahead[6].seconds, 60);
  assert.deepEqual(activityChartData([], "7d", now).buckets, []);
});

test("activityChartData builds padded daily windows and an all-time range", () => {
  const now = new Date(2026, 11, 29, 12);
  const activity = [
    { date: "2026-12-26", seconds: 1151 },
    { date: "2026-12-27", seconds: 390 },
    { date: "2026-12-28", seconds: 962 },
    { date: "2026-12-29", seconds: 1923 },
  ];
  const week = activityChartData(activity, "7d", now);
  assert.equal(week.buckets.length, 7);
  assert.equal(week.buckets[0].key, "2026-12-23");
  assert.equal(week.buckets[6].key, "2026-12-29");
  assert.equal(week.buckets[6].seconds, 1923);
  assert.equal(week.buckets[6].isToday, true);
  assert.equal(week.totalSeconds, 4426);
  assert.equal(week.best.seconds, 1923);
  assert.equal(week.granularity, "day");
  assert.equal(week.scale.maxSeconds, 2400, "40 min top tick for a 32 min peak");
  assert.equal(week.scale.midSeconds, 1200);
  const month = activityChartData(activity, "30d", now);
  assert.equal(month.buckets.length, 30);
  assert.equal(month.buckets[29].key, "2026-12-29");
  const all = activityChartData(activity, "all", now);
  assert.equal(all.granularity, "day");
  assert.equal(all.buckets[0].key, "2026-12-26");
  assert.equal(all.buckets[all.buckets.length - 1].key, "2026-12-29");
  assert.deepEqual(activityChartData([], "30d", now).buckets, []);
});

test("activityChartData groups long all-time history by week and month", () => {
  const now = new Date(2026, 11, 31, 12);
  const weekly = activityChartData(
    [
      { date: "2026-01-01", seconds: 3600 },
      { date: "2026-12-30", seconds: 1800 },
    ],
    "all",
    now
  );
  assert.equal(weekly.granularity, "week");
  assert.ok(weekly.buckets.length > 20 && weekly.buckets.length < 60);
  assert.equal(weekly.buckets.reduce((sum, bucket) => sum + bucket.seconds, 0), 5400);
  const monthly = activityChartData(
    [
      { date: "2024-01-15", seconds: 3600 },
      { date: "2026-12-30", seconds: 1800 },
    ],
    "all",
    now
  );
  assert.equal(monthly.granularity, "month");
  assert.equal(monthly.buckets.length, 36);
  assert.equal(monthly.buckets[0].label, "Jan 2024");
  assert.equal(monthly.buckets[35].label, "Dec 2026");
  assert.equal(monthly.totalSeconds, 5400);
});

test("activityChartData ignores zero-second rows when anchoring the all-time range", () => {
  const now = new Date(2026, 11, 29, 12);
  const chart = activityChartData(
    [
      { date: "2026-03-01", seconds: 0 },
      { date: "2026-12-27", seconds: 600 },
      { date: "2026-12-28", seconds: 0 },
    ],
    "all",
    now
  );
  assert.equal(chart.buckets.length, 1, "only the one active day is charted");
  assert.equal(chart.buckets[0].key, "2026-12-27");
  assert.equal(chart.totalSeconds, 600);
  assert.deepEqual(activityChartData([{ date: "2026-12-28", seconds: 0 }], "all", now).buckets, []);
});

test("activityChartData switches to yearly buckets for very long all-time histories", () => {
  const now = new Date(2026, 11, 31, 12);
  const yearly = activityChartData(
    [
      { date: "2015-03-04", seconds: 3600 },
      { date: "2026-12-30", seconds: 1800 },
    ],
    "all",
    now
  );
  assert.equal(yearly.granularity, "year");
  assert.equal(yearly.buckets.length, 12);
  assert.equal(yearly.buckets[0].label, "2015");
  assert.equal(yearly.buckets[0].seconds, 3600);
  assert.equal(yearly.buckets[11].label, "2026");
  assert.equal(yearly.buckets[11].seconds, 1800);
  assert.equal(yearly.totalSeconds, 5400);
});

test("activityChartData carries per-bucket session counts for the tooltip", () => {
  const now = new Date(2026, 11, 29, 12);
  const chart = activityChartData(
    [
      { date: "2026-12-28", seconds: 1200, sessions: 3 },
      { date: "2026-12-29", seconds: 600, sessions: 1 },
    ],
    "7d",
    now
  );
  assert.equal(chart.buckets[6].seconds, 600);
  assert.equal(chart.buckets[6].sessions, 1);
  assert.equal(chart.buckets[5].sessions, 3);
  assert.equal(chart.buckets[0].sessions, 0, "empty days carry zero sessions");
  assert.equal(chart.best.sessions, 3, "the best bucket reports its sessions too");
});

test("defaultActivityPeriod opens on the window that holds the recorded play", () => {
  const now = new Date(2026, 11, 29, 12);
  const recent = [
    { date: "2026-12-26", seconds: 1151 },
    { date: "2026-12-29", seconds: 1923 },
  ];
  assert.equal(defaultActivityPeriod(recent, now), "7d", "all recorded play fits the last week");
  const spread = [
    { date: "2026-12-05", seconds: 600 },
    { date: "2026-12-29", seconds: 1923 },
  ];
  assert.equal(defaultActivityPeriod(spread, now), "30d", "play inside the last month but not the week");
  const old = [{ date: "2026-08-01", seconds: 600 }];
  assert.equal(defaultActivityPeriod(old, now), "all", "nothing recent falls back to all time");
  assert.equal(defaultActivityPeriod([], now), "30d");
});

test("niceChartScale rounds a peak up to a friendly two-tick scale", () => {
  assert.deepEqual(niceChartScale(0), { maxSeconds: 120, midSeconds: 60 });
  assert.deepEqual(niceChartScale(1923), { maxSeconds: 2400, midSeconds: 1200 });
  assert.deepEqual(niceChartScale(3 * 3600), { maxSeconds: 4 * 3600, midSeconds: 2 * 3600 });
});

test("activityFacts: recorded totals, first active day, last 7 days, averages", () => {
  const now = new Date(2026, 11, 29, 20);
  const facts = activityFacts(
    [
      { date: "2026-11-01", seconds: 500 },
      { date: "2026-12-26", seconds: 1151 },
      { date: "2026-12-27", seconds: 390 },
      { date: "2026-12-28", seconds: 962 },
      { date: "2026-12-29", seconds: 1923 },
    ],
    { sessionCount: 4, sessionLongestSeconds: 1923 },
    now
  );
  assert.equal(facts.trackedSeconds, 4926);
  assert.equal(facts.firstDate, "2026-11-01");
  assert.equal(facts.weekSeconds, 4426, "only the last 7 local days count toward Last 7 days");
  assert.equal(facts.averageSeconds, Math.round(4926 / 4));
  assert.equal(facts.longestSeconds, 1923);
  assert.equal(activityFacts([], {}, now).averageSeconds, 0);
  // duplicate day rows aggregate; a zero-second row never becomes the first active day
  const merged = activityFacts(
    [
      { date: "2026-12-27", seconds: 0 },
      { date: "2026-12-28", seconds: 600 },
      { date: "2026-12-28", seconds: 300 },
    ],
    { sessionCount: 1 },
    now
  );
  assert.equal(merged.trackedSeconds, 900);
  assert.equal(merged.firstDate, "2026-12-28");
  assert.equal(merged.weekSeconds, 900);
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

test("bucketSessionSlices: exact session count, chronological real durations, and count fallback", () => {
  const d = new Date();
  const localDay = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const mk = (hour, seconds) => ({ startedAt: new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, 0, 0).toISOString(), seconds });

  // 3 sessions on one day → 3 slices in chronological order regardless of input order
  const dayBucketObj = { key: localDay, seconds: 360, sessions: 3 };
  assert.deepEqual(
    bucketSessionSlices(dayBucketObj, "day", [mk(18, 180), mk(9, 60), mk(13, 120)]),
    [60, 120, 180]
  );

  // More sessions on the day than the loaded session list holds → exact count, known real durations kept
  const partial = bucketSessionSlices({ key: localDay, seconds: 1200, sessions: 4 }, "day", [mk(9, 100), mk(10, 200)]);
  assert.equal(partial.length, 4);
  assert.deepEqual(partial.slice(-2), [100, 200], "known real durations stay last (chronological order)");
  assert.ok(Math.abs(partial.reduce((a, b) => a + b, 0) - 1200) < 1e-6, "slices sum exactly to bucket total");

  // Zero-second sessions never fabricate durations and slices never exceed total
  assert.deepEqual(bucketSessionSlices({ key: localDay, seconds: 0, sessions: 2 }, "day", []), [0, 0]);
  const withZero = bucketSessionSlices({ key: localDay, seconds: 600, sessions: 3 }, "day", [mk(9, 600)]);
  assert.ok(Math.abs(withZero.reduce((a, b) => a + b, 0) - 600) < 1e-6);

  // Long stacks cap to at most maxSegments contiguous groups while preserving total time
  const many = Array.from({ length: 25 }, (_, i) => (i + 1) * 10);
  const capped = visualSessionSegments(many, 8);
  assert.equal(capped.length, 8);
  assert.ok(Math.abs(capped.reduce((a, b) => a + b, 0) - many.reduce((a, b) => a + b, 0)) < 1e-6);
  assert.deepEqual(visualSessionSegments([10, 20], 8), [10, 20]);

  // Missing from sessions list entirely (older than recent-10) → even split by exact session count
  const fallback = bucketSessionSlices({ key: "2000-01-05", seconds: 600, sessions: 3 }, "day", []);
  assert.equal(fallback.length, 3);
  assert.ok(fallback.every(v => Math.abs(v - 200) < 0.01));
  assert.deepEqual(bucketSessionSlices({ key: localDay, seconds: 0, sessions: 0 }, "day", [mk(9, 60)]), []);

  // Week bucket pools sessions across its 7 days
  const monday = "2026-12-28"; // a Monday
  const weekSlices = bucketSessionSlices(
    { key: monday, seconds: 300, sessions: 2 },
    "week",
    [
      { startedAt: new Date(2026, 11, 28, 9).toISOString(), seconds: 100 },
      { startedAt: new Date(2027, 0, 3, 20).toISOString(), seconds: 200 }, // Sunday of that week
      { startedAt: new Date(2027, 0, 4, 20).toISOString(), seconds: 50 }, // next Monday excluded
    ]
  );
  assert.equal(weekSlices.length, 2);
  assert.ok(weekSlices.reduce((a, b) => a + b, 0) === 300);
});
