const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const gopeed = require("../electron/modules/core/gopeed.js");

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

test("gopeed: parseProxyUrl accepts socks5/socks5h/http/https and rejects junk", () => {
  assert.deepEqual(gopeed.parseProxyUrl("socks5h://127.0.0.1:9050"), {
    scheme: "socks5h",
    host: "127.0.0.1:9050",
    usr: "",
    pwd: "",
  });
  assert.deepEqual(gopeed.parseProxyUrl("socks5://user:pass@proxy.local:1080"), {
    scheme: "socks5",
    host: "proxy.local:1080",
    usr: "user",
    pwd: "pass",
  });
  assert.equal(gopeed.parseProxyUrl("http://10.0.0.5").host, "10.0.0.5:8080");
  assert.equal(gopeed.parseProxyUrl("https://proxy.example").scheme, "https");
  assert.throws(() => gopeed.parseProxyUrl(""), /Proxy URL is empty/);
  assert.throws(() => gopeed.parseProxyUrl("ftp://x:1"), /Unsupported proxy scheme/);
  assert.throws(() => gopeed.parseProxyUrl("not a url"), /Invalid proxy URL/);
});

test("gopeed: requestProxyFor maps profile urls to the engine proxy modes", () => {
  assert.deepEqual(gopeed.requestProxyFor(""), { mode: "none" });
  assert.deepEqual(gopeed.requestProxyFor("none"), { mode: "none" });
  assert.deepEqual(gopeed.requestProxyFor("follow"), { mode: "follow" });
  assert.deepEqual(gopeed.requestProxyFor("socks5://127.0.0.1:9050"), {
    mode: "custom",
    scheme: "socks5",
    host: "127.0.0.1:9050",
    usr: "",
    pwd: "",
  });
});

test("gopeed: client unwraps envelopes, sends the token and maps errors", async () => {
  const calls = [];
  const client = new gopeed.GopeedClient({
    baseUrl: "http://127.0.0.1:9999/",
    token: "tok",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/api/v1/info")) return jsonResponse({ code: 0, msg: "", data: { version: "2.0.0" } });
      if (url.endsWith("/api/v1/tasks/bad")) return jsonResponse({ code: 1000, msg: "task not found", data: null });
      if (url.includes("/api/v1/resolve")) return jsonResponse({ code: 0, msg: "", data: { id: "rid-1", res: { files: [] } } });
      return jsonResponse({ code: 0, msg: "", data: null });
    },
  });
  assert.equal((await client.info()).version, "2.0.0");
  assert.equal(calls[0].init.headers.Authorization, "Bearer tok");
  await assert.rejects(() => client.task("bad"), /task not found/);
  const resolved = await client.resolve({ url: "http://x/f" });
  assert.equal(resolved.id, "rid-1");
  assert.equal(calls.at(-1).init.method, "POST");
  assert.equal(calls.at(-1).init.body, JSON.stringify({ req: { url: "http://x/f" } }));

  // 401 → token error; transport failure → unreachable
  const unauth = new gopeed.GopeedClient({ baseUrl: "http://x", token: "t", fetchImpl: async () => jsonResponse({}, 401) });
  await assert.rejects(() => unauth.info(), /rejected the API token/);
  const dead = new gopeed.GopeedClient({ baseUrl: "http://x", token: "t", fetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  await assert.rejects(() => dead.info(), /unreachable/);
});

test("gopeed: createPayload carries rid or url + proxy and per-task auto-extract", () => {
  const viaRid = gopeed.createPayload({ rid: "r1", name: "game.zip", dir: "/d", autoExtract: true });
  assert.equal(viaRid.rid, "r1");
  assert.equal(viaRid.opts.path, "/d");
  assert.equal(viaRid.opts.skipAutoCategorize, true);
  assert.deepEqual(viaRid.opts.extra, { autoExtract: true, deleteAfterExtract: false, archivePassword: "" });

  const viaUrl = gopeed.createPayload({ url: "magnet:?xt=urn:btih:x", proxyUrl: "socks5h://127.0.0.1:9050", dir: "/d" });
  assert.equal(viaUrl.req.url, "magnet:?xt=urn:btih:x");
  assert.equal(viaUrl.req.proxy.mode, "custom");
  assert.equal(viaUrl.req.proxy.scheme, "socks5h");
  assert.throws(() => gopeed.createPayload({ dir: "/d" }), /link is required/i);
});

test("gopeed: summarizeTask maps statuses, progress, proxy and errors", () => {
  const done = gopeed.summarizeTask({
    id: "t1", name: "game.zip", status: "done",
    meta: { res: { size: 1000, files: [{ name: "game.zip" }] }, opts: { path: "/d" }, req: { rawUrl: "http://h/f", proxy: { mode: "custom", scheme: "http", host: "127.0.0.1:8888" } } },
    progress: { downloaded: 1000, speed: 0, extractStatus: "done", extractProgress: 100 },
  });
  assert.equal(done.status, "done");
  assert.equal(done.percent, 100);
  assert.equal(done.extractStatus, "done");
  assert.equal(done.proxy, "http://127.0.0.1:8888");
  assert.equal(done.dir, "/d");

  const live = gopeed.summarizeTask({ id: "t2", name: "x", status: "running", meta: { res: { size: 4000 } }, progress: { downloaded: 1000, speed: 500 } });
  assert.equal(live.status, "downloading");
  assert.equal(live.percent, 25);
  assert.equal(live.speed, 500);

  assert.equal(gopeed.summarizeTask({ id: "t3", status: "pause", progress: {} }).status, "paused");
  assert.equal(gopeed.summarizeTask({ id: "t4", status: "wait", progress: {} }).status, "queued");
  const failed = gopeed.summarizeTask({ id: "t5", status: "error", progress: {}, error: "404" });
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "404");
});

test("gopeed: cleanGameName strips archive suffixes and tidies separators", () => {
  assert.equal(gopeed.cleanGameName("My_Game.zip"), "My Game");
  assert.equal(gopeed.cleanGameName("Game.part1.rar"), "Game");
  assert.equal(gopeed.cleanGameName("Cool Game [Repack].7z"), "Cool Game [Repack]");
  assert.equal(gopeed.cleanGameName(""), "Downloaded game");
});

test("gopeed: proposeEntry detects a Windows exe, installer and Linux binary", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-gopeed-test-"));
  try {
    // Windows layout: exe in a subfolder
    const winDir = path.join(root, "win");
    fs.mkdirSync(path.join(winDir, "Game Folder"), { recursive: true });
    fs.writeFileSync(path.join(winDir, "Game Folder", "AdventureGame.exe"), Buffer.alloc(4096, 1));
    fs.writeFileSync(path.join(winDir, "Game Folder", "readme.txt"), "hi");
    let proposal = gopeed.proposeEntry({ dir: winDir, fallbackName: "Adventure_Game.zip" });
    assert.equal(proposal.name, "Adventure Game");
    assert.equal(proposal.executable.endsWith("AdventureGame.exe"), true);
    assert.equal(proposal.runner, "proton");
    assert.ok(proposal.candidates.some(c => c.kind === "windows"));

    // Linux ELF layout: no exe → native
    const linuxDir = path.join(root, "linux");
    fs.mkdirSync(linuxDir, { recursive: true });
    const elf = Buffer.concat([Buffer.from("\x7fELF"), Buffer.alloc(2048)]);
    fs.writeFileSync(path.join(linuxDir, "game"), elf);
    fs.chmodSync(path.join(linuxDir, "game"), 0o755);
    proposal = gopeed.proposeEntry({ dir: linuxDir, fallbackName: "game" });
    assert.equal(proposal.runner, "native");
    assert.equal(path.basename(proposal.executable), "game");

    // installer only
    const instDir = path.join(root, "installer");
    fs.mkdirSync(instDir, { recursive: true });
    fs.writeFileSync(path.join(instDir, "setup.exe"), Buffer.alloc(1024, 2));
    proposal = gopeed.proposeEntry({ dir: instDir, fallbackName: "Setup Game" });
    assert.equal(proposal.runner, "proton");
    assert.equal(path.basename(proposal.executable), "setup.exe");
    assert.equal(path.basename(proposal.installer), "setup.exe");

    // empty folder → no executable
    const emptyDir = path.join(root, "empty");
    fs.mkdirSync(emptyDir, { recursive: true });
    proposal = gopeed.proposeEntry({ dir: emptyDir, fallbackName: "x" });
    assert.equal(proposal.executable, null);
    assert.equal(proposal.runner, "");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
