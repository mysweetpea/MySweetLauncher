/**
 * RecompLauncher source (VG-01, pure — no Electron imports).
 *
 * A "recomp" is a static-recompilation PC port distributed as a GitHub release
 * with a `recomplauncher.json` manifest (the RecompLauncher "Easy Setup"
 * contract, format 1): inputs the user must supply (their own game copy),
 * how to start the program, where saves live. This module parses that manifest
 * into a launch config, picks the Linux program out of the folder, validates
 * the user's input folders, and reads GitHub release assets + digests.
 */

const fs = require("fs");
const path = require("path");

const MANIFEST_NAME = "recomplauncher.json";

function safeRelative(rel) {
  if (typeof rel !== "string" || !rel.trim()) return false;
  const clean = rel.replace(/\\/g, "/");
  if (clean.startsWith("/") || /^[a-zA-Z]:/.test(clean)) return false;
  if (clean.includes("\0")) return false;
  return clean.split("/").every(part => part && part !== "." && part !== "..");
}

/** Read + normalize a recomplauncher.json manifest. Tolerant of missing optional blocks. */
function normalizeManifest(raw) {
  if (!raw || typeof raw !== "object") throw new Error("Manifest is not an object");
  if (raw.format !== undefined && Number(raw.format) !== 1) {
    throw new Error(`Unsupported manifest format ${raw.format} (expected 1)`);
  }
  const start = raw.start && typeof raw.start === "object" ? raw.start : {};
  const program = Array.isArray(start.program)
    ? start.program.filter(p => typeof p === "string" && p.trim())
    : typeof start.program === "string"
      ? [start.program]
      : [];
  const inputs = (Array.isArray(raw.inputs) ? raw.inputs : [])
    .filter(input => input && typeof input === "object" && typeof input.id === "string")
    .map(input => ({
      id: input.id,
      role: input.role || "game",
      optional: Boolean(input.optional),
      formats: Array.isArray(input.formats) ? input.formats : [],
      check: input.check && typeof input.check === "object" ? input.check : {},
    }));
  return {
    format: 1,
    name: typeof raw.name === "string" ? raw.name.trim() : "",
    repo: typeof raw.repo === "string" ? raw.repo.trim() : "",
    inputs,
    start: {
      program,
      args: Array.isArray(start.args) ? start.args.map(String) : [],
      env: start.env && typeof start.env === "object" ? start.env : {},
    },
    saves: Array.isArray(raw.saves) ? raw.saves.map(String) : [],
    folders: raw.folders && typeof raw.folders === "object" ? raw.folders : {},
    actions: Array.isArray(raw.actions) ? raw.actions : [],
    settings: Array.isArray(raw.settings) ? raw.settings : [],
  };
}

function readManifest(folder) {
  const file = path.join(folder, MANIFEST_NAME);
  if (!fs.existsSync(file)) return null;
  try {
    return normalizeManifest(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch (error) {
    throw new Error(`recomplauncher.json is invalid: ${error.message}`);
  }
}

/** Pick the Linux program: an entry that exists as a file in `folder`, else the first non-.exe. */
function chooseProgram(manifest, folder) {
  const list = manifest.start.program;
  if (!list.length) return null;
  let exists = null;
  if (folder) {
    for (const name of list) {
      if (!safeRelative(name)) continue;
      if (fs.existsSync(path.join(folder, name.replace(/\\/g, "/")))) {
        exists = name;
        break;
      }
    }
  }
  if (exists) return exists;
  const nonWindows = list.find(name => !/\.exe$/i.test(name));
  return nonWindows || list[0];
}

function renderTemplate(value, vars = {}) {
  return String(value ?? "")
    .replace(/\{input:([a-zA-Z0-9_-]+)\}/g, (_m, id) => vars.inputs?.[id] || "")
    .replace(/\{data\}/g, vars.data || "");
}

/** Validate a user-supplied input folder against the manifest's `check` block. */
function validateInput(folder, input) {
  if (!folder || typeof folder !== "string") {
    return { ok: false, message: "Choose a folder" };
  }
  if (!fs.existsSync(folder)) return { ok: false, message: "Folder not found" };
  const check = input.check || {};
  const warnings = [];
  if (check.file) {
    const marker = path.join(folder, check.file);
    if (!fs.existsSync(marker)) {
      return { ok: false, message: `Missing ${check.file} in that folder` };
    }
  }
  if (Array.isArray(check.ids) && check.ids.length) {
    const ids = check.ids.map(id => String(id).toLowerCase());
    const base = path.basename(folder).toLowerCase();
    let hit = ids.some(id => base.includes(id));
    if (!hit) {
      try {
        const names = fs.readdirSync(folder).map(n => n.toLowerCase());
        hit = names.some(name => ids.some(id => name.includes(id)));
      } catch {
        hit = false;
      }
    }
    if (!hit) warnings.push(`Folder name does not mention ${check.ids.join(" / ")} — make sure this is the right copy.`);
  }
  return { ok: true, warnings };
}

/** Build the launch config for a recomp folder from the manifest + chosen input folders. */
function buildLaunchConfig({ manifest, folder, inputs = {}, program }) {
  const picked = program || chooseProgram(manifest, folder);
  if (!picked) throw new Error("The manifest does not name a start program");
  if (!safeRelative(picked)) throw new Error("Manifest start program path is unsafe");
  const programPath = path.join(folder, picked.replace(/\\/g, "/"));
  if (!fs.existsSync(programPath)) throw new Error(`Start program not found: ${picked}`);
  const vars = { inputs, data: folder };
  const args = manifest.start.args
    .map(arg => renderTemplate(arg, vars))
    .filter(arg => arg !== "")
    .join(" ");
  const env = {};
  for (const [key, value] of Object.entries(manifest.start.env)) {
    env[key] = renderTemplate(value, vars);
  }
  return {
    runner: "native",
    executable: programPath,
    args,
    workingDir: folder,
    env,
    prefix: "",
  };
}

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function parseRepo(repo) {
  const clean = String(repo || "").trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "");
  if (!REPO_RE.test(clean)) throw new Error("Enter a GitHub repo like owner/name");
  return clean;
}

/** Linux .zip asset of a GitHub release (asset.digest is "sha256:…" on current API). */
function pickLinuxAsset(release) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const matches = assets.filter(a => /linux/i.test(a.name || "") && /\.zip$/i.test(a.name || ""));
  if (!matches.length) return null;
  const asset = matches[0];
  return {
    name: asset.name,
    size: asset.size || 0,
    browserUrl: asset.browser_download_url,
    digest: typeof asset.digest === "string" ? asset.digest : null,
  };
}

function digestHex(digest) {
  const match = /^sha256:([0-9a-f]{64})$/i.exec(String(digest || ""));
  return match ? match[1].toLowerCase() : null;
}

module.exports = {
  MANIFEST_NAME,
  normalizeManifest,
  readManifest,
  chooseProgram,
  renderTemplate,
  validateInput,
  buildLaunchConfig,
  parseRepo,
  pickLinuxAsset,
  digestHex,
  safeRelative,
};
