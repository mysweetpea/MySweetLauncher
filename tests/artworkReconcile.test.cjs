const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") {
    return {
      ipcMain: { handle() {} },
      dialog: {},
      protocol: { handle() {} },
      shell: {},
      app: { getPath: () => os.tmpdir() },
      nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
    };
  }
  return realLoad.call(this, request, ...rest);
};

const mspDb = require("../electron/modules/core/msp-db");
const library = require("../electron/modules/core/library");
const { resolveArtworkFile, saveArtwork } = require("../electron/modules/core/library-ipc");
Module._load = realLoad;

// Minimal PNG header (signature + IHDR length/type/width/height): imageDimensions + sniffImageExt
// read these bytes without a full decode.
function pngHeaderBytes(width, height) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(13, 8);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[24] = 8;
  buf[25] = 2;
  return buf;
}

// Minimal JPEG header (SOI + SOF0) that imageDimensions and sniffImageExt both recognize.
function jpegHeaderBytes(width, height) {
  const buf = Buffer.alloc(20);
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xc0;
  buf.writeUInt16BE(17, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  return buf;
}

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-art-reconcile-"));
  const prevXdg = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = root;
  fs.mkdirSync(path.join(root, "MySweetLauncher"), { recursive: true });
  const db = mspDb.openDatabase(path.join(root, "MySweetLauncher", "test.db"), { autoBackup: false });
  t.after(() => {
    try { db.close(); } catch { /* already closed */ }
    if (prevXdg === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = prevXdg;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const game = library.createGame(db, { name: "Fixture Game" });
  const dir = path.join(root, "MySweetLauncher", "artwork", game.id);
  fs.mkdirSync(dir, { recursive: true });
  return { db, dir, gameId: game.id };
}

test("resolveArtworkFile repoints a stale extension pointer to the file on disk and heals updatedAt", t => {
  const { db, dir, gameId } = setup(t);
  fs.writeFileSync(path.join(dir, "background.png"), pngHeaderBytes(1438, 810));
  library.setMedia(db, gameId, "background", "background.jpg", { automatic: true });
  db.prepare("UPDATE games SET updated_at = ? WHERE id = ?").run("2026-12-26T00:00:00.000Z", gameId);

  const resolved = resolveArtworkFile(db, gameId, "background");
  assert.equal(resolved, "background.png");
  assert.equal(db.prepare("SELECT file FROM media WHERE game_id = ? AND kind = 'background'").get(gameId).file, "background.png");
  assert.notEqual(library.getGame(db, gameId).updatedAt, "2026-12-26T00:00:00.000Z");
  assert.equal(resolveArtworkFile(db, gameId, "background"), "background.png", "idempotent on second call");
});

test("resolveArtworkFile clears a dangling media row when no file exists and never resurrects unrowed files", t => {
  const { db, dir, gameId } = setup(t);
  library.setMedia(db, gameId, "cover", "cover.jpg", { automatic: true });
  assert.equal(resolveArtworkFile(db, gameId, "cover"), null, "missing file yields null");
  assert.equal(library.getGame(db, gameId).media.cover, null, "dangling row removed so enrichment sees it missing");

  // Unrecorded file on disk without a media row is not served (respects removeArtwork).
  fs.writeFileSync(path.join(dir, "icon.png"), pngHeaderBytes(128, 128));
  assert.equal(resolveArtworkFile(db, gameId, "icon"), null, "no media row = no artwork claimed");
});

test("saveArtwork never touches manual-locked artwork on either same or different extensions", t => {
  const { db, dir, gameId } = setup(t);
  const original = pngHeaderBytes(1438, 810);
  fs.writeFileSync(path.join(dir, "background.jpg"), original);
  library.setMedia(db, gameId, "background", "background.jpg");
  assert.equal(library.getManualEdits(db, gameId).art.background, "set", "manual artwork lock recorded");
  const updatedBefore = library.getGame(db, gameId).updatedAt;

  for (const ext of [".png", ".jpg"]) {
    const out = saveArtwork(db, gameId, "background", pngHeaderBytes(1920, 1080), ext, { automatic: true });
    assert.deepEqual(out, { kind: "background", file: null, skipped: true });
  }
  assert.ok(fs.existsSync(path.join(dir, "background.jpg")), "old background.jpg survives");
  assert.ok(!fs.existsSync(path.join(dir, "background.png")), "unrecorded background.png never written");
  assert.ok(fs.readFileSync(path.join(dir, "background.jpg")).equals(original), "manual bytes unchanged");
  assert.equal(library.getGame(db, gameId).updatedAt, updatedBefore);
});

test("saveArtwork rolls back files and restores previous bytes when setMedia does not record the file", t => {
  const { db, dir, gameId } = setup(t);
  const original = pngHeaderBytes(1438, 810);
  fs.writeFileSync(path.join(dir, "background.jpg"), original);
  library.setMedia(db, gameId, "background", "background.jpg", { automatic: true });

  const realSetMedia = library.setMedia;
  library.setMedia = () => { throw new Error("db write failed"); }; // simulated setMedia failure mid-save
  t.after(() => { library.setMedia = realSetMedia; });

  // Different extension: new file removed, untouched old sibling kept.
  assert.throws(() => saveArtwork(db, gameId, "background", pngHeaderBytes(1920, 1080), ".png", { automatic: true }), /db write failed/);
  assert.ok(!fs.existsSync(path.join(dir, "background.png")));
  assert.ok(fs.readFileSync(path.join(dir, "background.jpg")).equals(original));

  // Same extension (new payload sniffs as JPEG too): previous file restored byte-for-byte.
  const originalJpg = jpegHeaderBytes(1438, 810);
  fs.writeFileSync(path.join(dir, "background.jpg"), originalJpg);
  assert.throws(() => saveArtwork(db, gameId, "background", jpegHeaderBytes(1920, 1080), ".jpg", { automatic: true }), /db write failed/);
  assert.ok(fs.readFileSync(path.join(dir, "background.jpg")).equals(originalJpg), "same-name rollback restored original JPEG bytes");
});

test("resolveArtworkFile keeps media rows when filesystem checks fail with non-ENOENT errors", t => {
  const { db, gameId } = setup(t);
  library.setMedia(db, gameId, "cover", "cover.jpg", { automatic: true });
  const realStatSync = fs.statSync;
  fs.statSync = target => {
    if (String(target).endsWith("cover.jpg")) {
      const err = new Error("permission denied");
      err.code = "EACCES";
      throw err;
    }
    return realStatSync(target);
  };
  try {
    assert.throws(() => resolveArtworkFile(db, gameId, "cover"), /permission denied/);
  } finally {
    fs.statSync = realStatSync;
  }
  assert.equal(library.getGame(db, gameId).media.cover, "cover.jpg", "row survives transient I/O error");
});

test("saveArtwork replaces sibling extensions once the media row points at the new file", t => {
  const { db, dir, gameId } = setup(t);
  fs.writeFileSync(path.join(dir, "background.jpg"), pngHeaderBytes(1438, 810));
  library.setMedia(db, gameId, "background", "background.jpg", { automatic: true });

  const saved = saveArtwork(db, gameId, "background", pngHeaderBytes(1920, 1080), ".png", { automatic: true });
  assert.equal(saved.file, "background.png");
  assert.equal(db.prepare("SELECT file FROM media WHERE game_id = ? AND kind = 'background'").get(gameId).file, "background.png");
  assert.ok(fs.existsSync(path.join(dir, "background.png")));
  assert.ok(!fs.existsSync(path.join(dir, "background.jpg")), "old sibling removed only after row update");
});
