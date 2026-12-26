const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const security = require("../electron/modules/core/security.js");
const local = require("../electron/modules/core/local-server-security.js");

test("static file resolver only serves the allowlisted build paths and blocks traversal", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-sec-root-"));
  fs.mkdirSync(path.join(root, "assets"), { recursive: true });
  fs.writeFileSync(path.join(root, "index.html"), "ok");
  fs.writeFileSync(path.join(root, "assets", "app.js"), "js");
  fs.writeFileSync(path.join(root, "secret.json"), "{}");
  fs.mkdirSync(path.join(root, "electron"), { recursive: true });
  fs.writeFileSync(path.join(root, "electron", "secret.txt"), "no");

  assert.ok(local.resolvePublicFile(root, "/").endsWith(path.join(root, "index.html")));
  assert.ok(local.resolvePublicFile(root, "/assets/app.js").endsWith(path.join(root, "assets", "app.js")));
  for (const bad of [
    "/secret.json",
    "/electron/secret.txt",
    "/assets/../secret.json",
    "/assets/%2e%2e/secret.json",
    "/assets/..%5c..%5csecret.json",
    "/assets/app.js\0",
    "assets/app.js",
    "/assets/C:/x.js",
  ]) {
    assert.equal(local.resolvePublicFile(root, bad), null, `must reject ${JSON.stringify(bad)}`);
  }
});

test("isSafeExternalUrl allows only http(s) without credentials", () => {
  assert.equal(security.isSafeExternalUrl("https://example.com/x"), true);
  assert.equal(security.isSafeExternalUrl("http://example.com"), true);
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "smb://host/share", "https://user:pass@example.com", "data:text/html,x", ""]) {
    assert.equal(security.isSafeExternalUrl(bad), false, `must reject ${bad}`);
  }
});

test("app navigation stays on the app origins; auth popups are allowlisted https only", () => {
  assert.equal(security.isAllowedAppNavigation("http://localhost:46870/#/library"), true);
  assert.equal(security.isAllowedAppNavigation("http://127.0.0.1:5173/"), true);
  assert.equal(security.isAllowedAppNavigation("https://evil.example/"), false);
  assert.equal(security.isAllowedAppNavigation("file:///tmp/x.html"), false);
  assert.equal(security.isAllowedAppNavigation("http://localhost:46870@evil.example/"), false);

  assert.equal(security.isAllowedAuthPopup("https://accounts.google.com/o/oauth2"), true);
  assert.equal(security.isAllowedAuthPopup("https://myapp.firebaseapp.com/x"), true);
  assert.equal(security.isAllowedAuthPopup("http://accounts.google.com/"), false);
  assert.equal(security.isAllowedAuthPopup("https://evil.example/?accounts.google.com"), false);
  assert.equal(security.isAllowedAuthPopup("https://accounts.google.com:8443/"), false);
});

test("IPC guard rejects a handler call from an untrusted sender and passes a trusted one", () => {
  const wc = { id: 1, _url: "http://localhost:46870/#/settings" };
  wc.mainFrame = { url: wc._url, origin: "http://localhost:46870" };
  security.registerTrustedWebContents(wc, "http://localhost:46870");

  const handlers = new Map();
  const fakeIpc = {
    handle: (channel, listener) => handlers.set(channel, listener),
    handleOnce: (channel, listener) => handlers.set(channel, listener),
  };
  security.installIpcMainGuard(fakeIpc);
  fakeIpc.handle("msp:test:echo", (event, x) => ({ ok: true, x }));

  const guarded = handlers.get("msp:test:echo");
  const good = { sender: wc, senderFrame: wc.mainFrame };
  assert.deepEqual(guarded(good, 41), { ok: true, x: 41 });

  const evilFrames = [
    { sender: { mainFrame: { url: "https://evil.example", origin: "https://evil.example" } }, senderFrame: { url: "https://evil.example", origin: "https://evil.example" } },
    { sender: wc, senderFrame: { url: "https://evil.example", origin: "https://evil.example" } }, // subframe / other origin
    { sender: wc, senderFrame: undefined },
    { sender: wc, senderFrame: { url: "http://localhost:46870/x", origin: "http://localhost:5173" } },
  ];
  for (const event of evilFrames) {
    assert.throws(() => guarded(event, 1), /Blocked IPC channel/, "untrusted sender must be blocked");
  }
});

test("internal overlay trust is limited to the exact file URL and channel allowlist", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "msp-internal-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "msp-internal-outside-"));
  const { pathToFileURL } = require("node:url");
  const pagePath = path.join(root, "overlay-page.html");
  fs.writeFileSync(pagePath, "<!doctype html>");
  fs.writeFileSync(path.join(root, "other.html"), "<!doctype html>");
  fs.writeFileSync(path.join(outside, "secret.html"), "<!doctype html>");
  let linkedPage = false;
  try {
    fs.symlinkSync(path.join(outside, "secret.html"), path.join(root, "linked.html"));
    linkedPage = true;
  } catch {
    // Windows without developer mode cannot create links; the lexical containment checks still run.
  }
  try {
    const url = pathToFileURL(pagePath).href;
    const wc = { id: 2, _url: url };
    wc.mainFrame = { url, origin: "null" };
    security.registerTrustedInternalWebContents(wc, url, ["overlay:menu-action", "msp:achievements:state"], root);
    const event = { sender: wc, senderFrame: wc.mainFrame };
    assert.equal(security.isTrustedIpcSender(event, "overlay:menu-action"), true);
    assert.equal(security.isTrustedIpcSender(event, "msp:achievements:state"), true);
    assert.equal(security.isTrustedIpcSender(event, "clear-cache"), false);
    assert.equal(security.isTrustedIpcSender(event), false);

    const other = { id: 3, _url: pathToFileURL(path.join(root, "other.html")).href };
    other.mainFrame = { url: other._url, origin: "null" };
    security.registerTrustedInternalWebContents(other, url, ["overlay:menu-action"], root);
    assert.equal(security.isTrustedIpcSender({ sender: other, senderFrame: other.mainFrame }, "overlay:menu-action"), false);

    // Guarded handlers must forward the channel through to the internal allowlist check.
    const handlers = new Map();
    const fakeIpc = {
      handle: (channel, listener) => handlers.set(channel, listener),
      handleOnce: (channel, listener) => handlers.set(channel, listener),
    };
    security.installIpcMainGuard(fakeIpc);
    fakeIpc.handle("overlay:menu-action", (event, action) => ({ ok: Boolean(event), action }));
    fakeIpc.handle("msp:test:other", () => ({ ok: true }));
    assert.deepEqual(handlers.get("overlay:menu-action")(event, "close"), { ok: true, action: "close" });
    assert.throws(() => handlers.get("msp:test:other")(event), /Blocked IPC channel/);
    assert.throws(
      () => handlers.get("overlay:menu-action")({ sender: wc, senderFrame: { url, origin: "null" } }),
      /Blocked IPC channel/,
      "sub-frame must not inherit internal trust"
    );

    assert.throws(() => security.registerTrustedInternalWebContents({}, "http://localhost/overlay.html", ["x"], root), /file: URL/);
    assert.throws(() => security.registerTrustedInternalWebContents({}, url, [], root), /channel allowlist/);
    assert.throws(() => security.registerTrustedInternalWebContents({}, url, [""], root), /channel allowlist/);
    assert.throws(() => security.registerTrustedInternalWebContents({}, url, ["x"], outside), /allowed directory/);
    assert.throws(() => security.registerTrustedInternalWebContents({}, pathToFileURL(path.join(outside, "secret.html")).href, ["x"], root), /allowed directory/);
    assert.throws(() => security.registerTrustedInternalWebContents({}, "file://server/share/x.html", ["x"], root), /UNC host/);
    if (linkedPage) {
      assert.throws(
        () => security.registerTrustedInternalWebContents({}, pathToFileURL(path.join(root, "linked.html")).href, ["x"], root),
        /allowed directory/,
        "a symlink resolving outside the allowed root must be rejected"
      );
    }
    let aliasParent = null;
    let aliasRoot = null;
    try {
      try {
        aliasParent = fs.mkdtempSync(path.join(os.tmpdir(), "msp-internal-alias-"));
        aliasRoot = path.join(aliasParent, "root-link");
        fs.symlinkSync(root, aliasRoot, "dir");
      } catch (error) {
        aliasRoot = null;
        t.diagnostic("symlinked-root case skipped: " + (error && error.message));
      }
      if (aliasRoot) {
        const aliasWc = { id: 4, _url: pathToFileURL(path.join(aliasRoot, "overlay-page.html")).href };
        aliasWc.mainFrame = { url: aliasWc._url, origin: "null" };
        security.registerTrustedInternalWebContents(aliasWc, aliasWc._url, ["overlay:menu-action"], aliasRoot);
        assert.equal(
          security.isTrustedIpcSender({ sender: aliasWc, senderFrame: aliasWc.mainFrame }, "overlay:menu-action"),
          true,
          "a symlinked root must still admit the real file inside it"
        );
      }
    } finally {
      if (aliasParent) fs.rmSync(aliasParent, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
