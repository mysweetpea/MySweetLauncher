/**
 * Electron glue for the library: `msp:library:*` IPC handlers, artwork files on disk
 * (copied into $XDG_DATA_HOME/MySweetLauncher/artwork/<gameId>/), and the
 * `msp-artwork://art/<gameId>/<kind>` protocol that serves them to the renderer.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("node:crypto");
const { execFile } = require("child_process");
const { ipcMain, dialog, protocol, shell, nativeImage } = require("electron");
const { getDialogOwner } = require("./window-identity");
const msp = require("./msp");
const library = require("./library");
const { steamAssets, steamItemNames } = require("./steam-assets");
const { openStoreTarget } = require("./store-open");
const { steamInstallStatus } = require("./library-import");
const dataHomes = require("../library/dataHomes");
const { copyGamePrefix, sweepStaleStaging } = require("./prefixCopy");
const { winePrefixFor, activeOwnPrefixRoot } = require("./prefixPaths");
const gameData = require("./gameData");
const goldberg = require("./goldberg");

const PROTOCOL = "msp-artwork";
const ARTWORK_KINDS = new Set(["cover", "background", "icon", "logo"]);
const EXT_BY_TYPE = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};
const TYPE_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};
const ARTWORK_EXTS = Object.keys(TYPE_BY_EXT);
const MAX_ARTWORK_BYTES = 15 * 1024 * 1024;
const MAX_DECODE_PIXELS = 80_000_000;
const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

function artworkRoot() {
  return path.join(msp.xdgDataDir(), "artwork");
}

function artworkDir(gameId) {
  if (!SAFE_ID.test(String(gameId || ""))) throw new Error("Invalid game id");
  return path.join(artworkRoot(), gameId);
}

function assertGameAndKind(db, gameId, kind) {
  if (!ARTWORK_KINDS.has(kind)) throw new Error("Unknown artwork kind");
  if (!db.prepare("SELECT id FROM games WHERE id = ?").get(gameId)) throw new Error("Game not found");
}

function removeKindFiles(dir, kind, keep = "") {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir)) {
    if (entry.startsWith(`${kind}.`) && entry !== keep) fs.rmSync(path.join(dir, entry), { force: true });
  }
}

// Stored artwork bounds: large sources are downscaled once (never upscaled) so the UI never
// decodes a 7680px image while keeping enough pixels for a 4K display — the detail banner is a
// 16:9 band up to full window width (~3789 device px on a 4K screen at 1.33 scaling).
const ARTWORK_MAX_SIZE = {
  background: { width: 3840, height: 2160 },
  cover: { width: 1200, height: 1800 },
  logo: { width: 1536, height: 1536 },
  icon: { width: 512, height: 512 },
};

/** Fit `dims` inside an artwork kind's bounds (never upscale); returns the stored pixel size. */
function artFit(dims, limit) {
  const scale = Math.min(1, limit.width / dims.width, limit.height / dims.height);
  return {
    width: Math.max(1, Math.round(dims.width * scale)),
    height: Math.max(1, Math.round(dims.height * scale)),
  };
}

function optimizeArtwork(kind, bytes, ext) {
  const limit = ARTWORK_MAX_SIZE[kind];
  if (!limit) return { bytes, ext };
  // Magic bytes beat the file name / Content-Type: a PNG served as image/jpeg must stay PNG,
  // else re-encoding flattens its transparency to black.
  const sniffed = sniffImageExt(bytes);
  const actualExt = sniffed || (ext === ".jpeg" ? ".jpg" : ext);
  if (actualExt !== ".jpg" && actualExt !== ".png") return { bytes, ext: actualExt };
  // PNG/JPEG headers always parse, so unknown dims mean a corrupt file: never decode those
  const dims = imageDimensions(bytes);
  if (!dims || !dims.width || !dims.height) return { bytes, ext: actualExt };
  assertDecodeBudget(dims);
  const fitHeader = artFit(dims, limit);
  // PNG headers (IHDR) are authoritative and carry no orientation tag: skip the decode when the
  // image already fits; JPEG headers can be swapped by EXIF rotation, so those decode below.
  if (actualExt === ".png" && fitHeader.width >= dims.width && fitHeader.height >= dims.height) {
    return { bytes, ext: actualExt };
  }
  try {
    // ponytail: synchronous resize on the main process; the pixel cap above stops giant decodes
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return { bytes, ext: actualExt };
    // Fit the DECODED size: an EXIF-rotated JPEG reports a swapped header box, and resize()
    // with both width and height does not preserve aspect by itself.
    const decoded = image.getSize();
    if (!decoded.width || !decoded.height) return { bytes, ext: actualExt };
    const fit = artFit(decoded, limit);
    if (fit.width >= decoded.width && fit.height >= decoded.height) return { bytes, ext: actualExt };
    const resized = image.resize({ width: fit.width, height: fit.height, quality: "best" });
    const keepPng = actualExt === ".png"; // PNG stays PNG so transparency never flattens to black
    const encoded = keepPng ? resized.toPNG() : resized.toJPEG(95);
    if (!encoded || !encoded.length) return { bytes, ext: actualExt };
    return { bytes: encoded, ext: keepPng ? ".png" : ".jpg" };
  } catch {
    return { bytes, ext: actualExt };
  }
}

/** Image dimensions from the file header — works for PNG/JPEG/GIF/WebP (nativeImage cannot decode WebP). */
function imageDimensions(bytes) {
  if (!bytes || bytes.length < 24) return null;
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
    const head = bytes.subarray(0, 4).toString("ascii");
    if (head.slice(0, 3) === "GIF") {
      return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 9 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        const marker = bytes[offset + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          offset += 2;
          continue;
        }
        const len = bytes.readUInt16BE(offset + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
        }
        offset += 2 + len;
      }
      return null;
    }
    if (head === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
      const fmt = bytes.subarray(12, 16).toString("ascii");
      if (fmt === "VP8X") {
        const width = 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
        const height = 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
        return { width, height };
      }
      if (fmt === "VP8 ") {
        return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
      }
      if (fmt === "VP8L") {
        const bits = bytes.readUInt32LE(21);
        return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Header-dimension guard shared by the artwork/icon paths: rejects unreadable or bomb images. */
function assertDecodeBudget(dims) {
  if (dims.width * dims.height > MAX_DECODE_PIXELS) {
    throw new Error(`Image is too large (max ${MAX_DECODE_PIXELS / 1_000_000} MP)`);
  }
}

function requireImageDimensions(bytes) {
  const dims = imageDimensions(bytes);
  if (!dims || !dims.width || !dims.height) throw new Error("That image could not be read");
  assertDecodeBudget(dims);
  return dims;
}

/** Reject artwork that would look wrong in the launcher (wrong aspect, too small for the zoom levels). */
function assertArtworkConstraints(bytes, constraints) {
  if (!constraints || typeof constraints !== "object") return;
  let dims = imageDimensions(bytes);
  if (!dims) {
    const image = nativeImage.createFromBuffer(bytes);
    if (!image.isEmpty()) dims = image.getSize();
  }
  if (!dims) throw new Error("Image could not be read");
  const { width, height } = dims;
  if (!width || !height) throw new Error("Image has no dimensions");
  const ratio = width / height;
  if (constraints.minWidth && width < Number(constraints.minWidth)) {
    throw new Error(`Image too small (${width}px wide)`);
  }
  if (constraints.minHeight && height < Number(constraints.minHeight)) {
    throw new Error(`Image too small (${height}px tall)`);
  }
  if (constraints.minRatio && ratio < Number(constraints.minRatio)) {
    throw new Error(`Image shape rejected (ratio ${ratio.toFixed(2)})`);
  }
  if (constraints.maxRatio && ratio > Number(constraints.maxRatio)) {
    throw new Error(`Image shape rejected (ratio ${ratio.toFixed(2)})`);
  }
}

/**
 * The stored image filename for (gameId, kind) that actually exists on disk — shared by the
 * protocol handler and artworkInfo so `<img>` and probes never disagree.
 * When media.file points at a missing file but another extension of the same kind is on disk
 * (e.g. background.png beside a background.jpg row), repoint media.file to the real file and
 * bump updatedAt (cache-buster). When no image file of that kind exists at all, drop the
 * dangling media row so callers see artwork as missing instead of serving a permanent 404.
 */
function resolveArtworkFile(db, gameId, kind) {
  if (!db || !SAFE_ID.test(String(gameId || "")) || !ARTWORK_KINDS.has(kind)) return null;
  const dir = artworkDir(gameId);
  const row = db.prepare("SELECT file FROM media WHERE game_id = ? AND kind = ?").get(gameId, kind);
  if (!row) return null;
  // Only ENOENT/ENOTDIR mean missing: transient I/O errors (EACCES, EMFILE, unmounted volume)
  // must propagate to callers rather than deleting a healthy media row.
  const isMissingError = error => Boolean(error && (error.code === "ENOENT" || error.code === "ENOTDIR"));
  const isImageFile = name => {
    if (!name || path.basename(name) !== name || !TYPE_BY_EXT[path.extname(name).toLowerCase()]) return false;
    try {
      const st = fs.statSync(path.join(dir, name));
      return st.isFile() && st.size > 0;
    } catch (error) {
      if (isMissingError(error)) return false;
      throw error;
    }
  };
  if (isImageFile(row.file)) return row.file;
  let sibling = null;
  try {
    sibling = fs.readdirSync(dir).filter(name => name.startsWith(`${kind}.`) && isImageFile(name)).sort()[0] || null;
  } catch (error) {
    if (!isMissingError(error)) throw error;
    sibling = null;
  }
  if (sibling) {
    db.prepare("UPDATE media SET file = ? WHERE game_id = ? AND kind = ?").run(sibling, gameId, kind);
    db.prepare("UPDATE games SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), gameId);
    return sibling;
  }
  try {
    library.clearMedia(db, gameId, kind, { automatic: true });
  } catch {
    // leave the row if a manual lock protects it; callers still get null (no 404 img src kept)
  }
  return null;
}

function artworkInfo(_event, gameId, kind) {
  if (!SAFE_ID.test(String(gameId || "")) || !ARTWORK_KINDS.has(kind)) return null;
  try {
    const file = resolveArtworkFile(msp.getDb(), gameId, kind);
    if (!file) return null;
    const dir = artworkDir(gameId);
    // a plain readability probe: the pixel cap belongs to download/import paths, not to stored files
    const dims = imageDimensions(fs.readFileSync(path.join(dir, file)));
    if (!dims || !dims.width || !dims.height) return null;
    return { kind, file, width: dims.width, height: dims.height };
  } catch {
    return null;
  }
}

function saveArtwork(db, gameId, kind, bytes, ext, options = {}) {
  // Decline before touching disk when an automatic save would replace manual artwork (same rule
  // as removeArtwork); a post-setMedia re-check below also guards a race.
  if (options && options.automatic === true && library.getManualEdits(db, gameId).art[kind]) {
    return { kind, file: null, skipped: true };
  }
  const dir = artworkDir(gameId);
  const result = optimizeArtwork(kind, bytes, ext);
  const finalBytes = result.bytes;
  const finalExt = result.ext;
  fs.mkdirSync(dir, { recursive: true });
  const file = `${kind}${finalExt}`;
  const target = path.join(dir, file);
  // Write next to the target and rename into place BEFORE removing the old kind files: a failed
  // write (disk full, permissions) must never leave the game without its existing artwork.
  const tmp = path.join(dir, `.${file}.${process.pid}.${Date.now()}.tmp`);
  const previous = path.join(dir, `.${file}.${process.pid}.${Date.now()}.old`);
  const hadPrevious = fs.existsSync(target);
  try {
    fs.writeFileSync(tmp, finalBytes);
    // Keep the same-extension previous file aside until the media row is written, so a DB failure
    // restores the old artwork exactly (other-extension siblings were never touched yet).
    if (hadPrevious) fs.renameSync(target, previous);
    fs.renameSync(tmp, target);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // ignore temp cleanup failure
    }
    if (hadPrevious && fs.existsSync(previous) && !fs.existsSync(target)) {
      try {
        fs.renameSync(previous, target);
      } catch {
        // best effort rollback
      }
    }
    throw error;
  }
  try {
    library.setMedia(db, gameId, kind, file, options);
    // setMedia can silently decline an automatic write (manual art lock): never delete the old
    // files unless the media row really points at `file` now and is not manual-locked.
    const recorded = db.prepare("SELECT file FROM media WHERE game_id = ? AND kind = ?").get(gameId, kind);
    const lockedNow = Boolean(options && options.automatic === true && library.getManualEdits(db, gameId).art[kind]);
    if (lockedNow || !recorded || recorded.file !== file) throw new Error("Artwork media row was not updated");
  } catch (error) {
    // The row still points at the previous file name — put the previous artwork back.
    try {
      fs.rmSync(target, { force: true });
      if (hadPrevious && fs.existsSync(previous)) fs.renameSync(previous, target);
    } catch {
      // best effort rollback
    }
    throw error;
  }
  try {
    fs.rmSync(previous, { force: true });
  } catch {
    // ignore backup cleanup failure
  }
  // The media row now points at `file` — drop same-kind siblings with other extensions.
  removeKindFiles(dir, kind, file);
  return { kind, file };
}

async function pickArtwork(_event, gameId, kind, options = {}) {
  const db = msp.getDb();
  assertGameAndKind(db, gameId, kind);
  const dialogOptions = {
    properties: ["openFile"],
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
  };
  const owner = getDialogOwner();
  const result = owner ? await dialog.showOpenDialog(owner, dialogOptions) : await dialog.showOpenDialog(dialogOptions);
  if (result.canceled || !result.filePaths.length) return null;
  const source = result.filePaths[0];
  const ext = path.extname(source).toLowerCase();
  if (!ARTWORK_EXTS.includes(ext)) throw new Error("Unsupported image type");
  const bytes = fs.readFileSync(source);
  if (bytes.length > MAX_ARTWORK_BYTES) throw new Error("Image is too large (max 15 MB)");
  return saveArtwork(db, gameId, kind, bytes, ext === ".jpeg" ? ".jpg" : ext, options);
}

/** Download an image with the system curl, returning its bytes and content type. */
function curlDownload(url, referer) {
  return new Promise((resolve, reject) => {
    const args = [
      "-fsSL",
      "--max-time",
      "20",
      "-A",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
      "-e",
      referer,
      "-H",
      "Accept: image/webp,image/jpeg,image/png,image/gif,image/*;q=0.8",
      "-w",
      "\n%{content_type}",
      url,
    ];
    execFile("curl", args, { encoding: "buffer", maxBuffer: MAX_ARTWORK_BYTES + 4096 }, (error, stdout, stderr) => {
      if (error) {
        const reason = stderr ? String(stderr).trim().split("\n").pop() : error.message;
        return reject(new Error(reason || "curl failed"));
      }
      const buf = Buffer.from(stdout || []);
      const cut = buf.lastIndexOf(0x0a);
      if (cut < 0) return reject(new Error("Empty image response"));
      const type = buf.subarray(cut + 1).toString().trim().split(";")[0].toLowerCase();
      resolve({ bytes: buf.subarray(0, cut), type });
    });
  });
}

/** Sniff the real image type from magic bytes (servers often lie in Content-Type). */
function sniffImageExt(buf) {
  if (!buf || buf.length < 12) return "";
  if (buf[0] === 0xff && buf[1] === 0xd8) return ".jpg";
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return ".png";
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  if (buf.subarray(0, 3).toString("ascii") === "GIF") return ".gif";
  return "";
}

const DATA_IMAGE_URL = /^data:(image\/(?:png|jpeg|webp|gif));base64,([\s\S]+)$/i;

/** Fetch an http(s) or data: image with browser-ish headers (referer retries + curl fallback) and sniff its real type. */
async function downloadImage(rawUrl, options = {}) {
  const input = String(rawUrl || "").trim();
  if (/^data:/i.test(input)) {
    const match = input.match(DATA_IMAGE_URL);
    if (!match) throw new Error("Image URL must start with http:// or https://");
    const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (!bytes.length) throw new Error("Image download was empty");
    if (bytes.length > MAX_ARTWORK_BYTES) throw new Error("Image is too large (max 15 MB)");
    const ext = sniffImageExt(bytes);
    if (!ext) throw new Error("URL is not a PNG, JPG, WebP or GIF image");
    return { bytes, ext };
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("Enter a valid image URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Image URL must start with http:// or https://");
  }
  // Many image hosts reject requests without browser headers (hotlink protection → HTTP 403).
  const hostReferer = `${parsed.protocol}//${parsed.host}/`;
  const referers = [];
  for (const value of [options && options.referer, hostReferer, "https://www.google.com/"]) {
    let normalized = "";
    if (value) {
      try {
        const url = new URL(String(value).trim());
        if (url.protocol === "http:" || url.protocol === "https:") normalized = url.href;
      } catch {
        // ignore malformed referer
      }
    }
    if (normalized && !referers.includes(normalized)) referers.push(normalized);
  }
  const headers = referer => ({
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    Accept: "image/webp,image/jpeg,image/png,image/gif,image/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    ...(referer ? { Referer: referer } : {}),
  });
  let response = null;
  let fetchError = "";
  // Try the source page first (search results carry it), then the host root and a search-engine
  // referer. Only 401/403 responses are retried — another referer cannot fix a 404/timeout.
  for (const referer of referers) {
    try {
      const attempt = await fetch(parsed, {
        redirect: "follow",
        headers: headers(referer),
        signal: AbortSignal.timeout(12000),
      });
      response = attempt;
      if (attempt.ok) break;
      if (attempt.status !== 401 && attempt.status !== 403) break;
    } catch (error) {
      fetchError = error && error.message ? error.message : String(error);
      response = null;
      break;
    }
  }
  let bytes = null;
  let type = "";
  if (response && response.ok) {
    type = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (Number(response.headers.get("content-length") || 0) > MAX_ARTWORK_BYTES) {
      throw new Error("Image is too large (max 15 MB)");
    }
    bytes = Buffer.from(await response.arrayBuffer());
  } else {
    // Electron's network stack is rejected by some hotlink-protected hosts (HTTP 403) where the
    // system curl (different TLS fingerprint) succeeds — try the page referer, then the host root.
    const curlReferers = [referers[0], hostReferer].filter((value, index, all) => value && all.indexOf(value) === index);
    for (const referer of curlReferers) {
      try {
        const out = await curlDownload(parsed.href, referer);
        bytes = out.bytes;
        type = out.type;
        break;
      } catch {
        // try the next referer
      }
    }
    if (!bytes) {
      if (response) throw new Error(`Image download failed (HTTP ${response.status})`);
      throw new Error(`Could not download the image: ${fetchError || "network error"}`);
    }
  }
  if (!bytes.length) throw new Error("Image download was empty");
  // Magic bytes beat the Content-Type header (servers often lie; sniffImageExt is the truth)
  const ext = sniffImageExt(bytes) || EXT_BY_TYPE[type];
  if (!ext) throw new Error("URL is not a PNG, JPG, WebP or GIF image");
  if (bytes.length > MAX_ARTWORK_BYTES) throw new Error("Image is too large (max 15 MB)");
  return { bytes, ext };
}

/** Validate that a picker image can actually be downloaded/decoded using the same path as saving. */
async function probeArtworkUrl(_event, rawUrl, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const { bytes, ext } = await downloadImage(rawUrl, { referer: opts.referer });
  const dims = requireImageDimensions(bytes);
  const result = {
    ok: true,
    width: dims.width,
    height: dims.height,
    type: TYPE_BY_EXT[ext] || "",
    bytes: bytes.length,
  };
  if (opts.includeData) {
    result.dataUrl = `data:${TYPE_BY_EXT[ext] || "image/png"};base64,${bytes.toString("base64")}`;
  }
  return result;
}

async function artworkFromUrl(_event, gameId, kind, rawUrl, constraints, options = {}) {
  const db = msp.getDb();
  assertGameAndKind(db, gameId, kind);
  const opts = options && typeof options === "object" ? options : {};
  // Decline before spending a download when an automatic save would replace manual artwork.
  if (opts.automatic === true && library.getManualEdits(db, gameId).art[kind]) {
    return { kind, file: null, skipped: true };
  }
  const { bytes, ext } = await downloadImage(rawUrl, { referer: opts.referer });
  assertArtworkConstraints(bytes, constraints);
  return saveArtwork(db, gameId, kind, bytes, ext, opts);
}

/** Fetch an image URL for a user-defined store icon: PNG fitted to 192px (aspect kept) — the renderer
 *  letterboxes it into the 96px square. nativeImage only decodes PNG/JPEG — WebP/GIF bytes are handed
 *  back as a data URL and the renderer fits them through a canvas. */
async function storeIconFromUrl(_event, rawUrl) {
  const { bytes, ext } = await downloadImage(rawUrl);
  // header dimensions cover PNG/JPEG/GIF/WebP: reject unreadable or decompression-bomb images
  // before anything decodes them (main or renderer)
  requireImageDimensions(bytes);
  if (ext === ".webp" || ext === ".gif") {
    return `data:${ext === ".webp" ? "image/webp" : "image/gif"};base64,${bytes.toString("base64")}`;
  }
  let image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) throw new Error("That image could not be read");
  const size = image.getSize();
  if (!size.width || !size.height) throw new Error("That image could not be read");
  // fit inside 192px keeping the aspect ratio (never upscaled): the renderer letterboxes it into the
  // 96px square so a wide wordmark is never centre-cropped
  const scale = Math.min(1, 192 / Math.max(size.width, size.height));
  image = image.resize({
    width: Math.max(1, Math.round(size.width * scale)),
    height: Math.max(1, Math.round(size.height * scale)),
  });
  return image.toDataURL();
}

function removeArtwork(_event, gameId, kind, options = {}) {
  const db = msp.getDb();
  assertGameAndKind(db, gameId, kind);
  const automatic = Boolean(options && options.automatic === true);
  if (automatic && library.getManualEdits(db, gameId).art[kind]) {
    return { kind, file: null, skipped: true };
  }
  try {
    removeKindFiles(artworkDir(gameId), kind);
  } catch (error) {
    if (!(error instanceof Error && error.message === "Invalid game id")) throw error;
  }
  library.clearMedia(db, gameId, kind, options);
  return { kind, file: null };
}

/**
 * Serve a pre-filtered Lanczos variant at `widthParam` (`?w=`) when the master is wider than needed.
 * Tiles and banners would otherwise downscale a 1062–3840px master 2–7× in software raster (bilinear
 * without mipmaps), which aliases fine grain into visible film-grain speckle and rough letter edges.
 * Variants apply only to PNG/JPEG masters (GIF/WebP pass through untouched so animation and alpha survive),
 * respect MAX_DECODE_PIXELS, are cached on disk keyed by master mtime/size (never upscaled; max 4 files per
 * game's .variants dir), and fall back to master bytes on any error.
 */
const VARIANT_MAX_BUILDS = 2;
let activeVariantBuilds = 0;

async function loadArtworkBytes(gameId, kind, file, widthParam) {
  const dir = artworkDir(gameId);
  const masterPath = path.join(dir, file);
  const masterExt = path.extname(file).toLowerCase();
  const masterType = TYPE_BY_EXT[masterExt] || "application/octet-stream";
  const requestedW = Math.round(Number(widthParam));
  const variantSupported = masterExt === ".png" || masterExt === ".jpg" || masterExt === ".jpeg";
  if (!variantSupported || !Number.isFinite(requestedW) || requestedW < 64 || requestedW > 3840) {
    return { bytes: await fs.promises.readFile(masterPath), type: masterType };
  }

  let st = null;
  try {
    st = await fs.promises.stat(masterPath);
  } catch {
    return { bytes: await fs.promises.readFile(masterPath), type: masterType };
  }
  const ext = masterExt === ".png" ? ".png" : ".jpg";
  const type = TYPE_BY_EXT[ext] || "image/jpeg";
  const variantDir = path.join(dir, ".variants");
  const variantPath = path.join(variantDir, `${kind}-w${requestedW}-${Math.round(st.mtimeMs)}-${st.size}${ext}`);

  // Fast path: variant already cached — never read the master file at all.
  try {
    return { bytes: await fs.promises.readFile(variantPath), type };
  } catch {
    // cache miss — build below
  }

  // ponytail: nativeImage decode/resize only runs in Electron's main process, so cap concurrent builds at
  // 2 and yield between phases instead of bursting many Skia resizes in one IPC tick.
  while (activeVariantBuilds >= VARIANT_MAX_BUILDS) {
    await new Promise(resolve => setTimeout(resolve, 12));
  }
  activeVariantBuilds += 1;
  try {
    await new Promise(resolve => setImmediate(resolve));
    const masterBytes = await fs.promises.readFile(masterPath);
    // Ensure bytes read match the stat we keyed variantPath by (avoid naming v2 bytes with v1's mtime).
    const stAfterRead = await fs.promises.stat(masterPath).catch(() => null);
    if (!stAfterRead || stAfterRead.ino !== st.ino || stAfterRead.mtimeMs !== st.mtimeMs || stAfterRead.size !== st.size) {
      return { bytes: masterBytes, type: masterType };
    }
    const dims = imageDimensions(masterBytes);
    if (!dims || !dims.width || !dims.height || dims.width <= requestedW || dims.width * dims.height > MAX_DECODE_PIXELS) {
      return { bytes: masterBytes, type: masterType };
    }
    await new Promise(resolve => setImmediate(resolve));
    const image = nativeImage.createFromBuffer(masterBytes);
    if (image.isEmpty()) return { bytes: masterBytes, type: masterType };
    const size = image.getSize();
    if (!size.width || !size.height || size.width <= requestedW) {
      return { bytes: masterBytes, type: masterType };
    }
    const targetH = Math.max(1, Math.round(size.height * (requestedW / size.width)));
    const resized = image.resize({ width: requestedW, height: targetH, quality: "best" });
    await new Promise(resolve => setImmediate(resolve));
    const encoded = ext === ".png" ? resized.toPNG() : resized.toJPEG(94);
    if (!encoded || !encoded.length) return { bytes: masterBytes, type: masterType };

    await fs.promises.mkdir(variantDir, { recursive: true });
    const tmp = path.join(variantDir, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
    try {
      await fs.promises.writeFile(tmp, encoded);
      await fs.promises.rename(tmp, variantPath);
    } catch {
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
    }

    // Keep at most 4 cached variants per game (current + recent widths) — never unbounded growth.
    const names = await fs.promises.readdir(variantDir);
    const entries = names.filter(name => !name.startsWith("."));
    const withMtime = await Promise.all(entries.map(async name => {
      const p = path.join(variantDir, name);
      try {
        return { p, mtime: (await fs.promises.stat(p)).mtimeMs };
      } catch {
        return { p, mtime: 0 };
      }
    }));
    withMtime.sort((a, b) => b.mtime - a.mtime);
    await Promise.all(withMtime.slice(4).map(old => fs.promises.rm(old.p, { force: true }).catch(() => {})));
    return { bytes: encoded, type };
  } catch {
    return { bytes: await fs.promises.readFile(masterPath), type: masterType };
  } finally {
    activeVariantBuilds -= 1;
  }
}

function registerArtworkProtocol() {
  protocol.handle(PROTOCOL, async request => {
    try {
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      const [gameId, kind] = parts;
      if (parts.length !== 2) return new Response("Not found", { status: 404 });
      if (url.hostname === "ach") {
        // achievement icons imported from the Playnite Achievements cache (Phase 9 extension import)
        if (!SAFE_ID.test(gameId || "") || !/^[A-Za-z0-9_.-]+$/.test(kind || "")) return new Response("Not found", { status: 404 });
        const bytes = await fs.promises.readFile(path.join(msp.xdgDataDir(), "achievement-icons", gameId, path.basename(kind)));
        const type = TYPE_BY_EXT[path.extname(kind).toLowerCase()] || "image/png";
        return new Response(bytes, { headers: { "content-type": type, "cache-control": "no-cache" } });
      }
      if (url.hostname === "achshot") {
        // unlock screenshots captured by the achievement watcher
        if (!SAFE_ID.test(gameId || "") || !/^[A-Za-z0-9_.-]+$/.test(kind || "")) return new Response("Not found", { status: 404 });
        const bytes = await fs.promises.readFile(path.join(msp.xdgDataDir(), "achievement-shots", gameId, path.basename(kind)));
        const type = TYPE_BY_EXT[path.extname(kind).toLowerCase()] || "image/png";
        return new Response(bytes, { headers: { "content-type": type, "cache-control": "no-cache" } });
      }
      if (url.hostname !== "art") return new Response("Not found", { status: 404 });
      if (!SAFE_ID.test(gameId || "") || !ARTWORK_KINDS.has(kind)) {
        return new Response("Not found", { status: 404 });
      }
      const db = msp.getDb();
      const file = resolveArtworkFile(db, gameId, kind);
      if (!file) return new Response("Not found", { status: 404 });
      const { bytes, type } = await loadArtworkBytes(gameId, kind, file, url.searchParams.get("w"));
      // Artwork URLs carry ?v=<updatedAt> (and variants embed mtime in filename), so versioned URLs
      // are immutable — letting Chromium cache them stops every tile remount during windowed scrolling,
      // collection entry/exit, and inline tray toggles from re-fetching cover bytes over IPC.
      const hasVersion = Boolean(url.searchParams.get("v"));
      return new Response(bytes, {
        headers: {
          "content-type": type,
          "cache-control": hasVersion ? "private, max-age=31536000, immutable" : "private, max-age=60",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

const prefixesDir = () => path.join(msp.xdgDataDir(), "prefixes");

/**
 * When data is copied into a game that already launches through the Goldberg loader (e.g. the
 * emulator was switched on before the data copy), re-read the newly copied emulator identity
 * (FLT/RUNE/CODEX/GSE) and carry it into Goldberg's config so the copied saves are the ones
 * the game opens.
 */
function syncGoldbergIdentity(gameId) {
  try {
    const game = library.getGame(msp.getDb(), gameId);
    const lc = (game && game.launchConfig) || {};
    const exe = String(lc.executable || "");
    if (!exe || !goldberg.isLoaderName(path.basename(exe))) return;
    const prefix = lc.prefix || activeOwnPrefixRoot({ prefixesDir: prefixesDir(), gameId, launchConfig: lc });
    goldberg.preserveIdentity({ gameDir: path.dirname(exe), prefix });
  } catch {
    // identity carry-over must never fail a data copy
  }
}

/**
 * Pull a "copy this data home into the game's own prefix" request out of a launchConfig payload.
 * `copyPrefix: true` asks for a copy of `prefixSource` into prefixes/<gameId>/pfx; the request flag
 * itself is never stored (prefix:"" + prefixSource + prefixCopiedAt describe the copied state).
 */
function normalizeCopyRequest(launchConfig) {
  if (!launchConfig || typeof launchConfig !== "object") return { launchConfig, source: "" };
  const next = { ...launchConfig };
  const wantsCopy = Boolean(next.copyPrefix);
  delete next.copyPrefix;
  if (!wantsCopy) return { launchConfig: next, source: "" };
  const source = String(next.prefixSource || "").trim();
  if (!winePrefixFor(source)) {
    throw new Error("The selected game data folder is no longer available — nothing was copied");
  }
  return { launchConfig: { ...next, prefix: "" }, source };
}

function registerHandlers() {
  // Quit-during-copy leftovers in the managed prefixes root are swept once at startup.
  sweepStaleStaging(prefixesDir()).catch(() => {});
  // Heal media rows that drifted from disk before the first library load renders cards.
  try {
    const db = msp.getDb();
    for (const row of db.prepare("SELECT game_id, kind FROM media").all()) {
      try {
        resolveArtworkFile(db, row.game_id, row.kind);
      } catch {
        // one unreadable row never blocks the rest of the sweep
      }
    }
  } catch (error) {
    console.warn(`[library] artwork reconciliation skipped: ${(error && error.message) || error}`);
  }
  registerArtworkProtocol();
  const db = () => msp.getDb();
  ipcMain.handle("msp:library:list", (_event, filters) => library.listGames(db(), filters || {}));
  ipcMain.handle("msp:library:get", (_event, id) => {
    const game = library.getGame(db(), id);
    if (game && game.launchConfig) {
      game.launchConfig.prefixPath = game.launchConfig.prefix || activeOwnPrefixRoot({
        prefixesDir: prefixesDir(),
        gameId: game.id,
        launchConfig: game.launchConfig,
      });
    }
    return game;
  });
  ipcMain.handle("msp:library:create", async (_event, input) => {
    const payload = { ...(input || {}) };
    const { launchConfig, source } = normalizeCopyRequest(payload.launchConfig);
    if (payload.launchConfig !== undefined) payload.launchConfig = launchConfig;
    if (source) {
      // the renderer may pass an id but it becomes a folder name: accept only a safe, unused one
      if (payload.id === undefined || payload.id === null || payload.id === "") {
        payload.id = crypto.randomUUID();
      } else if (typeof payload.id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(payload.id)) {
        payload.id = payload.id.toLowerCase();
      } else {
        throw new Error("Invalid game id");
      }
      if (db().prepare("SELECT id FROM games WHERE id = ?").get(payload.id)) {
        const error = new Error("Game already exists");
        error.code = "MSP_CONFLICT";
        throw error;
      }
      const pDir = prefixesDir();
      await gameData.copyOrReusePrefix({ db: db(), prefixesDir: pDir, gameId: payload.id, source });
      const copiedAt = new Date().toISOString();
      const lcBase = {
        ...payload.launchConfig,
        prefix: "",
        prefixSource: source,
        prefixCopiedAt: copiedAt,
      };
      payload.launchConfig = {
        ...lcBase,
        prefixSets: gameData.rememberActiveCopy({
          prefixesDir: pDir,
          gameId: payload.id,
          launchConfig: lcBase,
          source,
          copiedAt,
        }).prefixSets,
      };
    }
    let created;
    try {
      created = library.createGame(db(), payload);
    } catch (error) {
      if (source) await fs.promises.rm(path.join(prefixesDir(), String(payload.id)), { recursive: true, force: true });
      throw error;
    }
    require("./achievements-ipc").scheduleAutoRefresh("game-created");
    return created;
  });
  ipcMain.handle("msp:library:update", async (_event, id, patch, options) => {
    const next = { ...(patch || {}) };
    const { launchConfig, source } = normalizeCopyRequest(next.launchConfig);
    if (next.launchConfig !== undefined) next.launchConfig = launchConfig;
    if (source) {
      const prev = library.getGame(db(), id);
      if (!prev) throw new Error("Game not found");
      const prevLc = prev.launchConfig || {};
      const pDir = prefixesDir();
      const targetDir = activeOwnPrefixRoot({ prefixesDir: pDir, gameId: id, launchConfig: prevLc });
      await gameData.copyOrReusePrefix({ db: db(), prefixesDir: pDir, gameId: id, targetDir, source });
      const copiedAt = new Date().toISOString();
      next.launchConfig = gameData.rememberActiveCopy({
        prefixesDir: pDir,
        gameId: id,
        launchConfig: { ...next.launchConfig, prefixSets: prevLc.prefixSets },
        source,
        copiedAt,
      });
    } else if (next.launchConfig) {
      const lc = { ...next.launchConfig };
      if (lc.prefixSource && !lc.prefix) {
        if (!lc.prefixCopiedAt) {
          // keep the timestamp only when this exact source was really copied before — never invent one
          const prev = library.getGame(db(), id);
          const prevLc = (prev && prev.launchConfig) || {};
          lc.prefixCopiedAt =
            prevLc.prefixSource === lc.prefixSource && prevLc.prefixCopiedAt ? prevLc.prefixCopiedAt : "";
        }
      } else {
        lc.prefixCopiedAt = "";
      }
      next.launchConfig = lc;
    }
    const updated = library.updateGame(db(), id, next, options && typeof options === "object" ? options : {});
    if (source) syncGoldbergIdentity(id);
    return updated;
  });
  ipcMain.handle("msp:library:copyData", async (_event, payload) => {
    // one-click detach / refresh: copy a data home into the active MySweetLauncher game data set
    const input = payload || {};
    const gameId = typeof input.gameId === "string" ? input.gameId : "";
    if (!SAFE_ID.test(gameId)) throw new Error("Invalid game id");
    const game = library.getGame(db(), gameId);
    if (!game) throw new Error("Game not found");
    const lc = game.launchConfig || {};
    const pDir = prefixesDir();
    const targetDir = activeOwnPrefixRoot({ prefixesDir: pDir, gameId, launchConfig: lc });
    const source = String(input.sourcePath || lc.prefixSource || lc.prefix || "").trim();
    const resolved = winePrefixFor(source);
    if (!resolved) throw new Error("The source game data folder is no longer available");
    if (path.resolve(resolved) === path.resolve(targetDir, "pfx")) {
      throw new Error("This game already uses its own prefix");
    }
    await gameData.copyOrReusePrefix({ db: db(), prefixesDir: pDir, gameId, targetDir, source });
    const nextLc = gameData.rememberActiveCopy({
      prefixesDir: pDir,
      gameId,
      launchConfig: lc,
      source,
      copiedAt: new Date().toISOString(),
    });
    const updated = library.updateGame(db(), gameId, { launchConfig: nextLc });
    syncGoldbergIdentity(gameId);
    return updated;
  });
  ipcMain.handle("msp:library:dataInfo", (_event, payload) => {
    const gameId = typeof (payload && payload.gameId) === "string" ? payload.gameId : "";
    if (!SAFE_ID.test(gameId)) throw new Error("Invalid game id");
    const game = library.getGame(db(), gameId);
    if (!game) throw new Error("Game not found");
    return gameData.gameDataInfo({ prefixesDir: prefixesDir(), gameId, launchConfig: game.launchConfig || {} });
  });
  ipcMain.handle("msp:library:newData", (_event, payload) => {
    const gameId = typeof (payload && payload.gameId) === "string" ? payload.gameId : "";
    if (!SAFE_ID.test(gameId)) throw new Error("Invalid game id");
    const game = library.getGame(db(), gameId);
    if (!game) throw new Error("Game not found");
    const lc = gameData.newGameDataSet({ prefixesDir: prefixesDir(), gameId, launchConfig: game.launchConfig || {} });
    const updated = library.updateGame(db(), gameId, { launchConfig: lc });
    return { game: updated, setId: lc.prefixSets.active };
  });
  ipcMain.handle("msp:library:selectData", (_event, payload) => {
    const gameId = typeof (payload && payload.gameId) === "string" ? payload.gameId : "";
    const setId = typeof (payload && payload.setId) === "string" ? payload.setId : "";
    if (!SAFE_ID.test(gameId)) throw new Error("Invalid game id");
    const game = library.getGame(db(), gameId);
    if (!game) throw new Error("Game not found");
    const lc = gameData.selectGameDataSet({
      prefixesDir: prefixesDir(),
      gameId,
      launchConfig: game.launchConfig || {},
      setId,
    });
    const updated = library.updateGame(db(), gameId, { launchConfig: lc });
    return { game: updated, setId: lc.prefixSets.active };
  });
  ipcMain.handle("msp:library:deleteData", async (_event, payload) => {
    const gameId = typeof (payload && payload.gameId) === "string" ? payload.gameId : "";
    if (!SAFE_ID.test(gameId)) throw new Error("Invalid game id");
    const game = library.getGame(db(), gameId);
    if (!game) throw new Error("Game not found");
    const setId = typeof (payload && payload.setId) === "string" ? payload.setId : "";
    const out = await gameData.deleteGameDataSet({
      prefixesDir: prefixesDir(),
      gameId,
      launchConfig: game.launchConfig || {},
      setId,
      trashItem: target => shell.trashItem(target),
    });
    const updated = library.updateGame(db(), gameId, { launchConfig: out.launchConfig });
    return { game: updated, trashed: out.trashed, unlinked: Boolean(out.unlinked) };
  });
  ipcMain.handle("msp:library:delete", (_event, id) => {
    const ok = library.deleteGame(db(), id);
    if (ok && SAFE_ID.test(String(id))) {
      try {
        fs.rmSync(artworkDir(id), { recursive: true, force: true });
      } catch (error) {
        console.error(`[library] artwork cleanup failed for ${id}: ${error.message}`);
      }
    }
    return { ok };
  });
  ipcMain.handle("msp:library:lookups", () => library.lookups(db()));
  ipcMain.handle("msp:library:pickArtwork", pickArtwork);
  ipcMain.handle("msp:library:artworkFromUrl", artworkFromUrl);
  ipcMain.handle("msp:artwork:probeImage", probeArtworkUrl);
  ipcMain.handle("msp:library:storeIconFromUrl", storeIconFromUrl);
  ipcMain.handle("msp:library:artworkInfo", artworkInfo);
  ipcMain.handle("msp:library:removeArtwork", removeArtwork);
  ipcMain.handle("msp:library:related", (_event, id) => library.relatedGames(db(), id));
  ipcMain.handle("msp:library:verifyInstall", () => library.verifyInstallations(db()));
  // Owned-but-not-installed store games: every store that owns this game (so the detail page can
  // offer which store to install from). open = true opens the chosen store URL (or the first) in
  // main — steam:// and com.epicgames.launcher:// are not https, so they must not go through
  // msp:app:openExternal's http(s)-only guard.
  ipcMain.handle("msp:library:installTarget", async (_event, gameId, open, store) => {
    const rows = db()
      .prepare(
        `SELECT e.source AS source, e.external_id AS externalId, g.name AS name
         FROM external_entries e JOIN games g ON g.id = e.game_id
         WHERE e.game_id = ? ORDER BY e.installed DESC, e.id`
      )
      .all(String(gameId || ""));
    const targets = [];
    for (const row of rows) {
      const storeId = String(row.source || "").toLowerCase();
      if (targets.some(item => item.store === storeId)) continue;
      const id = String(row.externalId || "");
      let target = null;
      if (storeId === "steam" && /^\d+$/.test(id)) {
        target = { store: storeId, url: `steam://install/${id}`, label: "Install" };
      } else if (storeId === "epic" && id.split(":").length === 3) {
        target = {
          store: storeId,
          url: `com.epicgames.launcher://apps/${encodeURIComponent(id)}?action=install`,
          fallbackUrl: `https://store.epicgames.com/en-US/browse?q=${encodeURIComponent(row.name || "")}`,
          label: "Open store page",
        };
      } else if (storeId === "gog" && /^\d+$/.test(id)) {
        target = { store: storeId, url: `https://www.gog.com/account/gameDetails/${id}`, label: "Open store page" };
      }
      if (target) targets.push(target);
    }
    if (open === true && targets.length) {
      const wanted = String(store || "").toLowerCase();
      const chosen = targets.find(item => item.store === wanted) || targets[0];
      try {
        await openStoreTarget(chosen, { shell });
      } catch (error) {
        // openStoreTarget already tried the store-page fallback
        throw new Error(`Could not open the store (${error.message || "no handler"}). Check your store launcher and browser.`);
      }
    }
    return targets;
  });
  // Steam install progress for an owned-not-installed game: reads the appmanifest so the detail
  // page can show "Installing…" while Steam downloads and turn Play the moment it is complete —
  // at that point the external entry is flipped to installed right here (no Refresh needed).
  ipcMain.handle("msp:library:installStatus", (_event, gameId) => {
    const id = String(gameId || "");
    const row = db()
      .prepare("SELECT source, external_id FROM external_entries WHERE game_id = ? AND lower(source) = 'steam' ORDER BY id")
      .all(id)
      .find(entry => /^\d+$/.test(String(entry.external_id)));
    if (!row) return null;
    const status = steamInstallStatus(String(row.external_id));
    if (status.state === "installed") {
      db()
        .prepare(
          `UPDATE external_entries SET installed = 1,
             install_path = CASE WHEN install_path IS NULL OR install_path = '' THEN ? ELSE install_path END
           WHERE game_id = ? AND source = ? AND external_id = ?`
        )
        .run(status.installDir || "", id, row.source, row.external_id);
    }
    return { store: "steam", state: status.state };
  });
  ipcMain.handle("msp:library:yearReview", (_event, year, options) => library.yearReview(db(), year, options || {}));
  ipcMain.handle("msp:library:home", () => library.homeRows(db()));
  ipcMain.handle("msp:library:presets", () => library.listPresets(db()));
  ipcMain.handle("msp:library:explorer", () => library.explorer(db()));
  ipcMain.handle("msp:library:smartList", () => library.listSmartCollections(db()));
  ipcMain.handle("msp:library:smartSave", (_event, input) => library.saveSmartCollection(db(), input || {}));
  ipcMain.handle("msp:library:smartDelete", (_event, id) => library.deleteSmartCollection(db(), id));
  let activeSizeMeasure = null;
  ipcMain.handle("msp:library:measureSizes", (_event, options) => {
    // Only a force measurement may supersede a force measurement (and a background one may never
    // interrupt a force pass — its du is about to fill every row anyway). Otherwise a second
    // request cancels the first so two du scans never overlap and Cancel targets the newest run.
    const force = Boolean(options && options.force);
    if (activeSizeMeasure) {
      if (activeSizeMeasure.force && !force) return 0;
      activeSizeMeasure.cancelled = true;
    }
    const token = { cancelled: false, force };
    activeSizeMeasure = token;
    const opts = options && typeof options === "object" ? { ...options, isCancelled: () => token.cancelled } : { isCancelled: () => token.cancelled };
    return Promise.resolve(library.measureInstallSizes(db(), opts)).finally(() => {
      if (activeSizeMeasure === token) activeSizeMeasure = null;
    });
  });
  ipcMain.handle("msp:library:cancelSizes", () => {
    const active = activeSizeMeasure;
    if (!active) return { ok: false };
    active.cancelled = true;
    return { ok: true };
  });
  ipcMain.handle("msp:library:steamAssets", (_event, appid) => steamAssets(appid));
  ipcMain.handle("msp:library:steamAppNames", (_event, appids) =>
    steamItemNames(Array.isArray(appids) ? appids : [])
  );
  ipcMain.handle("msp:library:bulkUpdate", (_event, ids, patch) =>
    library.updateMany(db(), ids, patch || {})
  );
  ipcMain.handle("msp:library:bulkDelete", (_event, ids) => {
    const out = library.deleteMany(db(), ids);
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (typeof id === "string" && SAFE_ID.test(id)) {
          try {
            fs.rmSync(artworkDir(id), { recursive: true, force: true });
          } catch (error) {
            console.error(`[library] artwork cleanup failed for ${id}: ${error.message}`);
          }
        }
      }
    }
    return out;
  });
  ipcMain.handle("msp:library:duplicates", () => library.findDuplicates(db()));
  ipcMain.handle("msp:library:playtime", (_event, options) => library.playtimeOverview(db(), options || {}));
  ipcMain.handle("msp:library:timeline", () => library.timelineEvents(db()));
  ipcMain.handle("msp:library:gameActivity", (_event, id) => library.gameActivity(db(), id));
  ipcMain.handle("msp:library:setPlaytime", (_event, payload) => {
    const input = payload && typeof payload === "object" ? payload : {};
    if (typeof input.gameId !== "string" || !input.gameId) throw new Error("Game id is required");
    return library.setPlaytime(db(), input.gameId, input.seconds);
  });
  ipcMain.handle("msp:library:addPlaySession", (_event, payload) => {
    const input = payload && typeof payload === "object" ? payload : {};
    if (typeof input.gameId !== "string" || !input.gameId) throw new Error("Game id is required");
    return library.addPlaySession(db(), input.gameId, input);
  });
  ipcMain.handle("msp:library:dirSize", (_event, dir) => library.folderSize(dir));
  ipcMain.handle("msp:library:dataHomes", (_event, queries) => {
    const list = Array.isArray(queries) ? queries.slice(0, 60) : [];
    return dataHomes.detectDataHomes(list, {
      // whole-call deadline (discovery + size walks); a scanned batch gets a tighter slice
      budgetMs: list.length > 1 ? 300 : 800,
    });
  });
  ipcMain.handle("msp:app:openExternal", (_event, url) => {
    const text = String(url || "");
    if (!/^https?:\/\//.test(text)) throw new Error("Only http(s) links are allowed");
    return shell.openExternal(text);
  });
  ipcMain.handle("msp:app:openPath", (_event, target) => {
    const dir = String(target || "");
    try {
      if (!dir || !fs.statSync(dir).isDirectory()) throw new Error("not a folder");
    } catch {
      throw new Error("That folder no longer exists");
    }
    return shell.openPath(dir);
  });
}

module.exports = { registerHandlers, PROTOCOL, resolveArtworkFile, saveArtwork };
