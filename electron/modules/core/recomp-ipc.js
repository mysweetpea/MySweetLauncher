/**
 * Electron glue for the RecompLauncher source (VG-01): `msp:recomp:*`.
 *
 * - catalog(): the RecompLauncher catalog (pc-catalog.json), cached on disk 24h.
 * - inspect(folder): read a folder's recomplauncher.json manifest.
 * - releases(repo): GitHub releases → Linux .zip asset + sha256 digest.
 * - install({repo, tag}): download the release through Gopeed (fallback: plain
 *   HTTPS), verify the digest, extract safely, and return the manifest folder.
 * - importManifest({folder, inputs}): create the library game + launch config.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { ipcMain, dialog } = require("electron");
const { getDialogOwner } = require("./window-identity");
const msp = require("./msp");
const library = require("./library");
const recomp = require("./recomp");
const gopeedIpc = require("./gopeed-ipc");
const unzipper = require("unzipper");

const CATALOG_URL = "https://recomplauncher.com/pc-catalog.json";
const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;

let catalogMem = null;

function catalogPath() {
  return path.join(msp.xdgDataDir(), "recomp-catalog.json");
}

async function catalog(_event, force = false) {
  const file = catalogPath();
  try {
    const stat = fs.statSync(file);
    if (!force && Date.now() - stat.mtimeMs < CATALOG_TTL_MS) {
      const cached = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(cached.apps) && cached.apps.length) return cached;
    }
  } catch {
    // no cache
  }
  if (!force && catalogMem) return catalogMem;
  const res = await fetch(CATALOG_URL, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`RecompLauncher catalog download failed (HTTP ${res.status})`);
  const raw = await res.json();
  const apps = (Array.isArray(raw.apps) ? raw.apps : [])
    .filter(a => a && a.repo && Array.isArray(a.systems) && a.systems.includes("linux"))
    .map(a => ({
      id: a.id || "",
      name: a.name || "",
      game: a.game || "",
      repo: a.repo,
      blurb: a.blurb || "",
      version: a.version || "",
      tag: a.tag || "",
      size: a.size || "",
      needs: a.needs || "",
      license: a.license || "",
      stars: a.stars || 0,
      cover: a.cover || a.hero || "",
      icon: a.icon || a.logo || "",
      linuxAsset: (a.files && a.files.linux && a.files.linux.name) || (a.assets && a.assets.linux) || "",
      linuxSha256: (a.files && a.files.linux && a.files.linux.sha256) || "",
    }));
  const out = { fetchedAt: new Date().toISOString(), count: apps.length, apps };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(out));
  } catch {
    // cache write failure is non-fatal
  }
  catalogMem = out;
  return out;
}

function inspectFolder(folder) {
  if (!folder || !fs.existsSync(folder)) throw new Error("Folder not found");
  const manifest = recomp.readManifest(folder);
  if (!manifest) {
    throw new Error("No recomplauncher.json in that folder — pick the extracted recomp folder");
  }
  const program = recomp.chooseProgram(manifest, folder);
  return {
    folder,
    name: manifest.name || path.basename(folder),
    repo: manifest.repo,
    program,
    programOptions: manifest.start.program,
    inputs: manifest.inputs.map(input => ({
      ...input,
      label: input.role === "update" ? "Update folder (optional)" : "Game folder",
    })),
    needs: manifest.needs || "",
    saves: manifest.saves.length,
    actions: manifest.actions.length,
  };
}

async function pickFolder(_event, title) {
  const owner = getDialogOwner();
  const options = { title: title || "Choose folder", properties: ["openDirectory"] };
  const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
}

async function releases(_event, repoRaw) {
  const repo = recomp.parseRepo(repoRaw);
  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=8`, {
    headers: { accept: "application/vnd.github+json", "user-agent": "MySweetLauncher" },
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 404) throw new Error("Repository or releases not found on GitHub");
  if (!res.ok) throw new Error(`GitHub API answered HTTP ${res.status}`);
  const list = await res.json();
  return (Array.isArray(list) ? list : [])
    .map(release => {
      const asset = recomp.pickLinuxAsset(release);
      if (!asset) return null;
      return {
        tag: release.tag_name || "",
        name: release.name || release.tag_name || "",
        publishedAt: release.published_at || "",
        prerelease: Boolean(release.prerelease),
        asset,
      };
    })
    .filter(Boolean);
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    fs.createReadStream(file)
      .on("data", chunk => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}

async function extractZipSafe(zipPath, dest) {
  await fs.promises.mkdir(dest, { recursive: true });
  const zip = await unzipper.Open.file(zipPath);
  for (const entry of zip.files) {
    const rel = String(entry.path).replace(/\\/g, "/");
    if (!recomp.safeRelative(rel)) throw new Error(`Unsafe path in archive: ${rel}`);
    const full = path.join(dest, rel);
    if (entry.type === "Directory") {
      await fs.promises.mkdir(full, { recursive: true });
      continue;
    }
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await pipeline(entry.stream(), fs.createWriteStream(full));
  }
}

async function downloadViaGopeed(url, dir, name) {
  const { id } = await gopeedIpc.createRawTask({ url, dir, name });
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 600));
    const st = await gopeedIpc.rawTaskStatus(id);
    if (!st) continue;
    if (st.status === "done") return;
    if (st.status === "failed") throw new Error(st.error || "Gopeed download failed");
  }
  throw new Error("Gopeed download timed out");
}

async function downloadDirect(url, dest) {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status})`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
}

async function install(_event, payload = {}) {
  const repo = recomp.parseRepo(payload.repo);
  const list = await releases(null, repo);
  if (!list.length) throw new Error("No Linux release asset found for that repository");
  const release = payload.tag ? list.find(r => r.tag === payload.tag) : list[0];
  if (!release) throw new Error(`No Linux release asset for tag ${payload.tag}`);
  const expected = recomp.digestHex(release.asset.digest);
  if (!expected) throw new Error("This release has no sha256 digest published — refusing an unverified download");

  const parent = await pickFolder(null, `Choose where to install ${release.asset.name}`);
  if (!parent) return null;
  const base = release.asset.name.replace(/\.zip$/i, "");
  let dest = path.join(parent, base);
  if (fs.existsSync(path.join(dest, recomp.MANIFEST_NAME))) {
    throw new Error(`A recomp is already extracted at ${dest}`);
  }

  const tmp = path.join(msp.xdgDataDir(), "recomp-downloads", `${Date.now()}-${release.tag.replace(/[^0-9a-z._-]/gi, "_")}`);
  fs.mkdirSync(tmp, { recursive: true });
  let downloaded;
  try {
    try {
      await downloadViaGopeed(release.asset.browserUrl, tmp, release.asset.name);
      const files = fs.readdirSync(tmp);
      downloaded = files.includes(release.asset.name)
        ? path.join(tmp, release.asset.name)
        : path.join(tmp, files.sort((a, b) => fs.statSync(path.join(tmp, b)).size - fs.statSync(path.join(tmp, a)).size)[0]);
    } catch {
      downloaded = path.join(tmp, release.asset.name);
      await downloadDirect(release.asset.browserUrl, downloaded);
    }
    const actual = await sha256File(downloaded);
    if (actual !== expected) {
      throw new Error(`Digest mismatch for ${release.asset.name}: expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…`);
    }
    await extractZipSafe(downloaded, dest);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // the manifest may sit at the root or inside a single top-level folder
  if (!fs.existsSync(path.join(dest, recomp.MANIFEST_NAME))) {
    const entries = fs.readdirSync(dest, { withFileTypes: true }).filter(e => e.isDirectory());
    const nested = entries.map(e => path.join(dest, e.name)).find(dir => fs.existsSync(path.join(dir, recomp.MANIFEST_NAME)));
    if (nested) dest = nested;
  }
  return {
    dest,
    tag: release.tag,
    asset: release.asset.name,
    sha256: expected,
    manifestFolder: fs.existsSync(path.join(dest, recomp.MANIFEST_NAME)) ? dest : null,
  };
}

function importManifest(_event, payload = {}) {
  const folder = payload.folder;
  const info = inspectFolder(folder);
  const manifest = recomp.readManifest(folder);
  const inputs = payload.inputs && typeof payload.inputs === "object" ? payload.inputs : {};
  const errors = [];
  for (const input of manifest.inputs) {
    const chosen = inputs[input.id];
    if (!chosen) {
      if (!input.optional) errors.push(`${input.label || input.id} is required`);
      continue;
    }
    const check = recomp.validateInput(chosen, input);
    if (!check.ok) errors.push(`${input.label || input.id}: ${check.message}`);
  }
  if (errors.length) throw new Error(errors.join(" · "));

  const launchConfig = recomp.buildLaunchConfig({
    manifest,
    folder,
    inputs,
    program: payload.program,
  });
  const db = msp.getDb();
  const name = (payload.name || manifest.name || path.basename(folder)).trim();
  const links = manifest.repo
    ? [{ kind: "database", url: `https://github.com/${manifest.repo}`, label: "GitHub" }]
    : [];
  const game = library.createGame(db, {
    name,
    notes: manifest.repo ? `Recomp · ${manifest.repo}` : "Recomp",
    tags: ["Recomp"],
    links,
    launchConfig,
  });
  return { gameId: game.id, name: game.name, executable: launchConfig.executable, inputs: info.inputs.length };
}

function registerHandlers() {
  ipcMain.handle("msp:recomp:catalog", (event, force) => catalog(event, Boolean(force)));
  ipcMain.handle("msp:recomp:inspect", (_event, folder) => inspectFolder(folder));
  ipcMain.handle("msp:recomp:pickFolder", (event, title) => pickFolder(event, title));
  ipcMain.handle("msp:recomp:releases", (event, repo) => releases(event, repo));
  ipcMain.handle("msp:recomp:install", (event, payload) => install(event, payload));
  ipcMain.handle("msp:recomp:import", (event, payload) => importManifest(event, payload));
}

module.exports = { registerHandlers, extractZipSafe };
