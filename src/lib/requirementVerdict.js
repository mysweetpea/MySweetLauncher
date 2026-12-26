// Compares the requirement rows shown in the game details sheet with the imported PC
// profile (Playnite SystemChecker), using the same checks the download page runs.
// status: "pass" | "close" | "fail" | "unknown" — same vocabulary as canRunCheck.

import { checkCanRun } from "./canRunCheck.js";

const ROW_KEYS = [
  ["os", /\bos\b|operating system/i],
  ["cpu", /processor|\bcpu\b/i],
  ["ram", /memory|\bram\b/i],
  ["gpu", /graphics|video card|\bgpu\b/i],
  ["storage", /storage|hard drive|disk|space/i],
];

/** The checkCanRun key for a requirement row label ("Memory" → "ram"), or null. */
export function requirementKey(label) {
  const text = String(label || "");
  for (const [key, pattern] of ROW_KEYS) if (pattern.test(text)) return key;
  return null;
}

const WINDOWS_RELEASE = [
  [/windows\s*11/i, "10.0.22631"],
  [/windows\s*10/i, "10.0.19045"],
  [/windows\s*8\.1/i, "6.3.9600"],
  [/windows\s*8\b/i, "6.2.9200"],
  [/windows\s*7/i, "6.1.7601"],
  [/vista/i, "6.0.6002"],
  [/windows\s*xp/i, "5.1.2600"],
];

// Playnite's Windows caption never states bitness and its imports are 64-bit Windows, so the
// default is x64; only an explicit 32-bit caption switches it.
function archFromOs(os) {
  const text = String(os || "");
  if (/32[-\s]?bit|\bx86\b/i.test(text) && !/64/.test(text)) return "x86";
  return "x64";
}

/** Playnite's systemProfile → the specs shape checkCanRun reads. */
export function specsFromProfile(profile) {
  if (!profile) return null;
  const os = String(profile.os || "");
  const release = WINDOWS_RELEASE.find(([pattern]) => pattern.test(os));
  return {
    os,
    platform: release ? "win32" : "unknown",
    osRelease: release ? release[1] : "",
    arch: archFromOs(os),
    totalMemory: Number(profile.ramBytes) || 0,
    cpu: profile.cpu || "",
    cpuCores: 0,
    cpuSpeedMhz: Number(profile.cpuClockMhz) || 0,
    gpu: profile.gpu || "",
  };
}

/** The roomiest drive the profile reports (bytes), or undefined when none is listed. */
export function profileFreeSpace(profile) {
  const disks = Array.isArray(profile && profile.disks) ? profile.disks : [];
  const free = disks.map(disk => Number(disk && disk.FreeSpace) || 0).filter(value => value > 0);
  return free.length ? Math.max(...free) : undefined;
}

// Playnite SystemChecker stores OS versions bare ("10", "10 (1803)"); checkOs wants "Windows 10".
function rowValue(key, value) {
  const text = String(value || "").trim();
  return key === "os" && /^\d/.test(text) ? `Windows ${text}` : text;
}

/** Rows → checkCanRun's minReqs object (first row wins per key). */
export function minReqsFromRows(rows) {
  const reqs = {};
  for (const row of Array.isArray(rows) ? rows : []) {
    const key = requirementKey(row && row.label);
    if (key && !reqs[key] && row && row.value) reqs[key] = rowValue(key, row.value);
  }
  return reqs;
}

const RANK = { fail: 3, close: 2, pass: 1, unknown: 0 };

/**
 * One verdict per requirement row, keyed by row index. Rows without a comparable key
 * (Network, Additional Notes…) are left out. Returns null when nothing can be judged.
 */
export function requirementVerdict(rows, profile) {
  const specs = specsFromProfile(profile);
  if (!specs || !Array.isArray(rows) || !rows.length) return null;
  const freeSpace = profileFreeSpace(profile);
  const checks = [];
  // Judge every row against its own value: Playnite tables list both Min and Rec rows for
  // the same component, and a shared keyed verdict would mark the stricter row with the
  // looser row's result.
  rows.forEach((row, index) => {
    const key = requirementKey(row && row.label);
    if (!key) return;
    const verdict = checkCanRun(minReqsFromRows([row]), specs, { freeSpace })[key];
    if (verdict) checks.push({ index, key, ...verdict });
  });
  if (!checks.length) return null;
  const status = checks.reduce((worst, check) => (RANK[check.status] > RANK[worst] ? check.status : worst), "unknown");
  return { status, checks };
}
