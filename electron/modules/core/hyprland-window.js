/**
 * Hyprland window helpers for the overlay surfaces.
 *
 * On native Wayland a client cannot place its own toplevel — Hyprland centers every new floating
 * window and ignores x/y in BrowserWindow bounds, and a fullscreen game keeps input focus on its
 * own window so the overlay menu is visible but unclickable. Both are Hyprland-owned decisions,
 * so the overlay host asks the compositor directly: `hl.dispatch(hl.dsp.window.move(...))` for the
 * toast corner and `hl.dsp.focus(...)` for the menu. XWayland windows already honour Electron's
 * own positioning/focus, so both calls are skipped for them.
 *
 * The expected window title is passed in by the overlay host: the menu and the toast share this
 * module's compositor calls but have distinct titles, so a dying toast client can never be
 * matched in place of the opening menu.
 */
const hyprland = require("./hyprland-hotkey");

const CLIENT_WAIT_MS = 1500;
const CLIENT_POLL_MS = 45;
const EVAL_ATTEMPTS = 3;
const EVAL_RETRY_MS = 120;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let moveToken = 0;
let focusToken = 0;
const clientWaits = new Map(); // title -> { promise, until } (overlapping callers share one poll)
let lastMoveKey = "";
let generation = 0;

function runHyprctl(args) {
  return hyprland.runHyprctlAsync(args);
}

async function hyprEval(script) {
  const verdict = await hyprland.evalLuaAsync(script);
  return Boolean(verdict && verdict.ok);
}

function parseOverlayClient(out, title) {
  if (typeof out !== "string" || !title) return null;
  try {
    const list = JSON.parse(out);
    if (!Array.isArray(list)) return null;
    // Newest mapped match wins: a dying window with the same title can still be listed during a
    // swap, and an unmapped toplevel has not received the compositor's map-time placement yet.
    return list.filter(client => client && client.title === title && client.mapped !== false).pop() || null;
  } catch {
    return null;
  }
}

/**
 * Resolve once the compositor has mapped the overlay window with the expected title (show / load
 * are asynchronous). Overlapping callers share one poll, and a stale poll never clears a newer one.
 */
function waitForOverlayClient(title) {
  const existing = clientWaits.get(title);
  if (existing && Date.now() < existing.until) return existing.promise;
  const gen = generation;
  const poll = (async () => {
    try {
      const deadline = Date.now() + CLIENT_WAIT_MS;
      for (;;) {
        if (gen !== generation) return null;
        const client = parseOverlayClient(await runHyprctl(["-j", "clients"]), title);
        if (client) return client;
        if (Date.now() >= deadline || gen !== generation) return null;
        await sleep(CLIENT_POLL_MS);
      }
    } finally {
      if (clientWaits.get(title)?.promise === poll) clientWaits.delete(title);
    }
  })();
  clientWaits.set(title, { promise: poll, until: Date.now() + CLIENT_WAIT_MS + 200 });
  return poll;
}

function luaWindow(client) {
  return JSON.stringify(`address:${client.address}`);
}

function moveScript(client, x, y) {
  const px = Math.round(Number(x) || 0);
  const py = Math.round(Number(y) || 0);
  return `hl.dispatch(hl.dsp.window.move({x=${px},y=${py},window=${luaWindow(client)}}))`;
}

function focusScript(client) {
  return `hl.dispatch(hl.dsp.focus({window=${luaWindow(client)}}))`;
}

/** True when the compositor owns placement (native Wayland window, not XWayland). */
function isNativeWayland(client) {
  return Boolean(client) && client.xwayland === false;
}

/**
 * Move the overlay window with `title` to logical screen coordinates (x, y). Only the latest
 * request wins, so a burst of stack resizes converges on the final height. Returns false when
 * Hyprland is unavailable or the window is XWayland (Electron's setBounds already worked there).
 */
async function moveOverlay(x, y, title) {
  if (!hyprland.available() || !title) return false;
  const px = Math.round(Number(x) || 0);
  const py = Math.round(Number(y) || 0);
  const token = ++moveToken;
  const client = await waitForOverlayClient(title);
  if (!client || token !== moveToken || !isNativeWayland(client)) return false;
  const key = `${title}:${client.address}:${px}:${py}`;
  if (key === lastMoveKey) return true;
  // A fullscreen game launch can make Hyprland briefly drop a hyprctl eval; retry before giving
  // up so the toast does not stay in the compositor's default centre spot.
  for (let attempt = 0; attempt < EVAL_ATTEMPTS; attempt += 1) {
    if (token !== moveToken) return false;
    const ok = await hyprEval(moveScript(client, px, py));
    if (ok) {
      lastMoveKey = key;
      return true;
    }
    if (attempt < EVAL_ATTEMPTS - 1) await sleep(EVAL_RETRY_MS);
  }
  return false;
}

/** Ask Hyprland to focus the overlay window with `title` — Electron focus() is ignored over fullscreen. */
async function focusOverlay(title) {
  if (!hyprland.available() || !title) return false;
  const token = ++focusToken;
  const client = await waitForOverlayClient(title);
  if (!client || token !== focusToken || !isNativeWayland(client)) return false;
  for (let attempt = 0; attempt < EVAL_ATTEMPTS; attempt += 1) {
    if (token !== focusToken) return false;
    if (await hyprEval(focusScript(client))) return true;
    if (attempt < EVAL_ATTEMPTS - 1) await sleep(EVAL_RETRY_MS);
  }
  return false;
}

/** Cancel pending moves/focuses and drop the short-lived dedupe when the surface is torn down. */
function reset() {
  moveToken += 1;
  focusToken += 1;
  generation += 1;
  lastMoveKey = "";
  clientWaits.clear();
}

module.exports = {
  available: hyprland.available,
  moveOverlay,
  focusOverlay,
  reset,
  // exported for tests
  parseOverlayClient,
  isNativeWayland,
  moveScript,
  focusScript,
};
