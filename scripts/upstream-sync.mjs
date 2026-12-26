#!/usr/bin/env node
/**
 * Upstream sync — Ascendara → MySweetLauncher.
 *
 *   node scripts/upstream-sync.mjs manifest        # regenerate `used` in upstream.json from our require graph
 *   node scripts/upstream-sync.mjs check [ref]     # pending upstream changes (default ref: newest release tag ahead of base)
 *   node scripts/upstream-sync.mjs digest [ref]    # markdown digest of the pending commits (for the PR body)
 *   node scripts/upstream-sync.mjs merge <ref>     # new branch upstream-sync/<name>, apply the upstream diff as one patch, resolve the known conflicts
 *
 * Reads upstream.json: { base, lastSync, used[] } (conflict rules live in cmdMerge below).
 * `check` writes target=/ahead=/auto_safe=/branch= lines to $GITHUB_OUTPUT when it is set.
 * Exit codes: 0 ok · 2 needs a human (merge conflict outside the known rules, dirty tree, unknown ref).
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = path.join(ROOT, "upstream.json");
const UPSTREAM_REMOTES = ["ascendara", "upstream"];
const CONVENTIONAL = /^(feat|fix|perf|refactor|docs|chore|style|test|build|ci|revert)(\([^)]*\))?!?:/;

function git(args, options = {}) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", ...options }).trimEnd();
}

function gitOk(args) {
  try {
    execFileSync("git", args, { cwd: ROOT, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function loadManifest() {
  return JSON.parse(readFileSync(MANIFEST, "utf8"));
}

function writeManifest(manifest) {
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
}

function upstreamRemote() {
  const remotes = git(["remote"]).split("\n");
  const name = UPSTREAM_REMOTES.find(remote => remotes.includes(remote));
  if (!name) throw new Error(`No upstream remote (${UPSTREAM_REMOTES.join(" / ")}).`);
  return name;
}

function commitOf(ref) {
  return git(["rev-parse", "--verify", `${ref}^{commit}`]);
}

/** Release tags like 12.5.0, newest first (version sort), limited to descendants of base. */
function releaseTags(base) {
  const tags = git(["tag", "-l"])
    .split("\n")
    .filter(tag => /^\d+\.\d+\.\d+$/.test(tag))
    .filter(tag => gitOk(["merge-base", "--is-ancestor", base, `${tag}^{commit}`]))
    .filter(tag => commitOf(tag) !== base);
  return tags.sort((a, b) => {
    const pa = a.split(".").map(Number);
    const pb = b.split(".").map(Number);
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
  });
}

function resolveTarget(ref) {
  const manifest = loadManifest();
  if (ref) {
    let commit;
    try {
      commit = commitOf(ref);
    } catch {
      commit = commitOf(`${upstreamRemote()}/${ref}`);
    }
    return { ref, commit, kind: "ref" };
  }
  const tags = releaseTags(manifest.base);
  if (tags.length) {
    const tag = tags.at(-1);
    return { ref: tag, commit: commitOf(tag), kind: "tag" };
  }
  const dev = `${upstreamRemote()}/development`;
  if (gitOk(["rev-parse", "--verify", dev]) && git(["--no-pager", "log", "--oneline", `${manifest.base}..${dev}`])) {
    return { ref: dev, commit: commitOf(dev), kind: "development" };
  }
  return { ref: null, commit: manifest.base, kind: "none" };
}

function pending(ref, base) {
  const commits = git(["log", "--format=%h\t%s", `${base}..${ref}`]).split("\n").filter(Boolean);
  // --no-renames: a rename shows up as delete + add, so a moved file our runtime loads is caught
  const changed = git(["diff", "--no-renames", "--name-status", `${base}..${ref}`])
    .split("\n")
    .filter(Boolean)
    .map(line => {
      const [status, ...rest] = line.split("\t");
      return { status: status[0], path: rest.at(-1) };
    });
  return { commits, changed };
}

// package.json sections an auto-merge must not swallow (we keep OUR package.json on conflict).
// A plain version bump — upstream's every release — is harmless and stays auto-safe.
const PACKAGE_RISK_KEYS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "overrides",
  "resolutions",
  "scripts",
  "build",
];

// stable stringify: key order inside package.json is not a semantic change
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map(key => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function packageJsonRisk(base, ref) {
  const read = rev => {
    try {
      return JSON.parse(git(["show", `${rev}:package.json`]));
    } catch {
      return null;
    }
  };
  const before = read(base);
  const after = read(ref);
  if (!before || !after) return true;
  return PACKAGE_RISK_KEYS.some(key => stableJson(before[key] ?? null) !== stableJson(after[key] ?? null));
}

function classify(changed, used) {
  const usedSet = new Set(used);
  const out = { used: [], deletedUsed: [], runtime: [], legacy: [] };
  for (const item of changed) {
    const shared = item.path.startsWith("electron/") || item.path.startsWith("binaries/") ||
      item.path.startsWith("plugins/") || item.path.startsWith("scripts/") || item.path === "package.json";
    if (usedSet.has(item.path)) {
      if (item.status === "D") out.deletedUsed.push(item.path);
      else out.used.push(item.path);
    } else if (shared) out.runtime.push(item.path);
    else out.legacy.push(item.path);
  }
  return out;
}

function summarize(ref) {
  const manifest = loadManifest();
  const target = resolveTarget(ref);
  if (!target.commit || target.commit === manifest.base) {
    return { target, base: manifest.base, ahead: 0, commits: [], classified: null, autoSafe: true };
  }
  const { commits, changed } = pending(target.commit, manifest.base);
  const classified = classify(changed, manifest.used);
  // deps / scripts / build changes in package.json would be dropped silently by an auto-merge
  // (we keep ours), so they need review; a version-only bump does not
  const packageJsonChanged = packageJsonRisk(manifest.base, target.commit);
  const autoSafe = classified.used.length === 0 && classified.deletedUsed.length === 0 && !packageJsonChanged;
  return { target, base: manifest.base, ahead: commits.length, commits, classified, autoSafe, changed };
}

function groupCommits(commits) {
  const groups = new Map();
  for (const line of commits) {
    const [hash, subject = ""] = line.split("\t");
    const match = CONVENTIONAL.exec(subject);
    const kind = match ? match[1] : "other";
    if (!groups.has(kind)) groups.set(kind, []);
    groups.get(kind).push(`${hash} ${subject}`);
  }
  const order = ["feat", "fix", "perf", "refactor", "chore", "docs", "style", "test", "build", "ci", "revert", "other"];
  return [...groups.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
}

function githubOutput(pairs) {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(pairs).map(([key, value]) => `${key}=${value}`).join("\n");
  writeFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`, { flag: "a" });
}

function cmdCheck(ref) {
  const info = summarize(ref);
  const manifest = loadManifest();
  if (!info.target.ref || info.ahead === 0) {
    console.log(`Up to date with upstream (base ${manifest.base.slice(0, 8)}).`);
    githubOutput({ ahead: 0, target: "", auto_safe: "false" });
    return 0;
  }
  const c = info.classified;
  console.log(`Upstream ${info.target.ref} -> ${info.target.commit.slice(0, 8)}: ${info.ahead} commits since base ${info.base.slice(0, 8)}`);
  console.log(`changed: ${c.used.length} used · ${c.deletedUsed.length} deleted-used · ${c.runtime.length} runtime · ${c.legacy.length} legacy`);
  for (const file of c.used) console.log(`  used: ${file}`);
  for (const file of c.deletedUsed) console.log(`  DELETED-USED: ${file}`);
  console.log(`auto-safe: ${info.autoSafe ? "yes" : "no (a file our runtime loads changed — review the PR)"}`);
  githubOutput({
    ahead: info.ahead,
    target: info.target.ref,
    auto_safe: info.autoSafe ? "true" : "false",
  });
  return 0;
}

function cmdDigest(ref) {
  const info = summarize(ref);
  if (info.ahead === 0) {
    console.log("No upstream changes pending.");
    return 0;
  }
  const c = info.classified;
  const lines = [];
  lines.push(`Upstream ${info.target.ref} (${info.target.commit.slice(0, 8)}) — ${info.ahead} commits since our base ${info.base.slice(0, 8)}.`);
  lines.push("");
  lines.push(`Auto-safe: **${info.autoSafe ? "yes — no file our runtime loads changed" : "no — review the shared files below"}**`);
  lines.push("");
  lines.push("## Commits");
  for (const [kind, list] of groupCommits(info.commits)) {
    lines.push(`### ${kind} (${list.length})`);
    for (const item of list) lines.push(`- ${item}`);
    lines.push("");
  }
  lines.push("## Shared files (loaded by our runtime)");
  if (!c.used.length && !c.deletedUsed.length) lines.push("- none");
  for (const file of c.used) lines.push(`- \`${file}\``);
  for (const file of c.deletedUsed) lines.push(`- **DELETED upstream** \`${file}\` (we still load it — fix before merging)`);
  lines.push("");
  lines.push("## Runtime-area files (electron/, binaries/, plugins/, scripts/)");
  if (!c.runtime.length) lines.push("- none");
  for (const file of c.runtime) lines.push(`- \`${file}\``);
  lines.push("");
  lines.push(`Legacy renderer / translations / tests: ${c.legacy.length} files (not used by our shell).`);
  console.log(lines.join("\n"));
  return 0;
}

function stripMissingExtraResources() {
  // Only drop entries whose upstream helper is gone (the whole source folder disappeared,
  // e.g. binaries/AscendaraLanguageTranslation after upstream removed the translator).
  // Build outputs like binaries/AscendaraDownloader/target/release/... are absent in a
  // checkout too — those must stay because packaged builds create them.
  const file = path.join(ROOT, "package.json");
  const pkg = JSON.parse(readFileSync(file, "utf8"));
  const removed = [];
  const clean = list => {
    if (!Array.isArray(list)) return list;
    return list.filter(entry => {
      if (!entry || typeof entry !== "object" || !entry.from) return true;
      if (existsSync(path.join(ROOT, entry.from))) return true;
      const head = String(entry.from).split("/").slice(0, 2).join("/");
      if (existsSync(path.join(ROOT, head))) return true;
      removed.push(entry.from);
      return false;
    });
  };
  const build = pkg.build || {};
  for (const platform of ["win", "mac", "linux"]) {
    if (build[platform] && build[platform].extraResources) {
      build[platform].extraResources = clean(build[platform].extraResources);
    }
  }
  if (build.extraResources) build.extraResources = clean(build.extraResources);
  if (removed.length) writeFileSync(file, `${JSON.stringify(pkg, null, 2)}\n`);
  return removed;
}

function cmdMerge(ref) {
  if (!ref) throw new Error("merge needs a ref, e.g. `merge 12.5.0`.");
  if (git(["status", "--porcelain"])) throw new Error("Working tree is not clean — commit or stash first.");
  const target = resolveTarget(ref);
  const manifest = loadManifest();
  const sha = commitOf(target.commit);
  const slug = String(target.ref).replace(/^.*\//, "").replace(/[^A-Za-z0-9._-]+/g, "-");
  let branch = `upstream-sync/${slug}`;
  if (gitOk(["rev-parse", "--verify", branch])) branch = `${branch}-${sha.slice(0, 6)}`;
  const info = summarize(ref);
  if (info.ahead === 0) {
    console.log(`Nothing to merge — base ${manifest.base.slice(0, 8)} already contains ${target.ref}.`);
    githubOutput({ branch: "", merged: "false" });
    return 0;
  }
  git(["checkout", "-b", branch]);
  // Our history is a fresh one (new repo, 2026-12-26) with no merge-base with upstream, so a sync
  // applies the upstream diff as ONE patch instead of a git merge: `git apply --3way` merges against
  // our tree using the base/target blobs fetched from the ascendara remote and writes conflict
  // markers only where both sides changed. Upstream commits never enter our history (or its
  // contributor list); the sync lands as a single commit of ours.
  const baseSha = commitOf(manifest.base);
  if (!gitOk(["rev-parse", "--verify", "--quiet", `${baseSha}^{commit}`])) git(["fetch", "ascendara", "--tags", "--force"]);
  const patchFile = path.join(ROOT, ".git", "upstream-sync.patch");
  writeFileSync(patchFile, execFileSync("git", ["diff", "--binary", baseSha, sha], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 }));
  let merged = true;
  const applied = spawnSync("git", ["apply", "--3way", "--whitespace=nowarn", patchFile], { cwd: ROOT, encoding: "utf8" });
  if (applied.status !== 0) {
    merged = false;
    if (applied.status > 1) console.error(applied.stderr.trim());
  }
  const conflicts = git(["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
  const resolved = [];
  for (const file of conflicts) {
    if (file === "README.md" || file === "package.json") {
      git(["checkout", "--ours", "--", file]);
      git(["add", "--", file]);
      resolved.push(`${file} (ours)`);
    } else if (file === "electron/modules/core/config.js") {
      git(["checkout", "--theirs", "--", file]);
      const configPath = path.join(ROOT, file);
      const source = readFileSync(configPath, "utf8").replace(
        /const appVersion = "[^"]*";/,
        'const appVersion = require("../../../package.json").version;'
      );
      if (!source.includes('require("../../../package.json").version')) {
        console.error(`${file}: could not re-apply the appVersion require — resolve by hand.`);
        return 2;
      }
      writeFileSync(configPath, source);
      git(["add", "--", file]);
      resolved.push(`${file} (theirs + appVersion from package.json)`);
    }
  }
  const left = git(["diff", "--name-only", "--diff-filter=U"]).split("\n").filter(Boolean);
  if (left.length || !merged && !conflicts.length) {
    console.error("Unresolved conflicts — resolve by hand, then commit:");
    for (const file of left) console.error(`  ${file}`);
    return 2;
  }
  const dropped = stripMissingExtraResources();
  if (dropped.length) {
    git(["add", "--", "package.json"]);
    resolved.push(`package.json: dropped missing extraResources ${dropped.join(", ")}`);
  }
  manifest.base = sha;
  manifest.lastSync = new Date().toISOString().slice(0, 10);
  writeManifest(manifest);
  git(["add", "-A"]);
  const body = [
    `sync: upstream ${target.ref} (${sha.slice(0, 8)}) — ${info.ahead} commits`,
    "",
    ...resolved.map(item => `- ${item}`),
  ].join("\n");
  git(["commit", "-m", body]);
  console.log(`Merged ${target.ref} into ${branch}.`);
  for (const item of resolved) console.log(`  resolved: ${item}`);
  console.log(`auto-safe: ${info.autoSafe ? "yes" : "no"}`);
  githubOutput({ branch, merged: "true" });
  return 0;
}

function resolveSpec(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.js`, `${base}.cjs`, `${base}.mjs`, `${base}.json`, path.join(base, "index.js")];
  return (
    candidates.find(candidate => {
      try {
        return statSync(candidate).isFile();
      } catch {
        return false;
      }
    }) || null
  );
}

function cmdManifest() {
  const manifest = loadManifest();
  const base = manifest.base;
  const entries = ["electron/app.js", "electron/preload.js"].map(rel => path.join(ROOT, rel));
  const seen = new Set();
  const queue = [...entries];
  const specPattern = /(?:require\(\s*|from\s+|import\(\s*)["'](\.[^"']+)["']/g;
  // helpers that load a module by path literal (e.g. lazy("./module")) are part of the runtime too
  const callPattern = /\b[A-Za-z_$][\w$]*\(\s*["'](\.[^"']+)["']/g;
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const pattern of [specPattern, callPattern]) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text))) {
        const target = resolveSpec(file, match[1]);
        if (target && !seen.has(target)) queue.push(target);
      }
    }
  }
  const used = [];
  for (const file of seen) {
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    if (!/^electron\//.test(rel)) continue;
    if (gitOk(["cat-file", "-e", `${base}:${rel}`])) used.push(rel);
  }
  used.sort();
  manifest.used = used;
  writeManifest(manifest);
  console.log(`used: ${used.length} upstream files loaded by our runtime`);
  for (const rel of used) console.log(`  ${rel}`);
  return 0;
}

const [command, arg] = process.argv.slice(2);
try {
  let code = 0;
  if (command === "manifest") code = cmdManifest();
  else if (command === "check") code = cmdCheck(arg);
  else if (command === "digest") code = cmdDigest(arg);
  else if (command === "merge") code = cmdMerge(arg);
  else {
    console.error("usage: upstream-sync.mjs <manifest|check|digest|merge> [ref]");
    code = 2;
  }
  process.exit(code);
} catch (error) {
  console.error(error.message || error);
  process.exit(2);
}
