/**
 * Per-game achievement schema state machine.
 *
 * Keeps the watcher from reading emulator state files before the official Steam schema arrives
 * (fresh imports used to create lowercase unlock-only ghost rows seconds before the real schema).
 * State: pending -> ready | empty | failed -> (retry) | fallback.
 */
const SCHEMA_FALLBACK_MS = 5 * 60 * 1000; // after this long unresolved, let the watcher fall back
const SCHEMA_RETRY_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];

function schemaKey(gameId) {
  return `achievement_schema:${gameId}`;
}

function readSchemaState(kv, gameId) {
  try {
    const raw = kv.get(schemaKey(gameId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSchemaState(kv, gameId, state) {
  try {
    kv.set(schemaKey(gameId), JSON.stringify(state));
  } catch {
    // best effort — a state-write failure must not break the watcher
  }
  return state;
}

function retryDelayMs(attempts) {
  const index = Math.min(Math.max(Number(attempts) || 1, 1) - 1, SCHEMA_RETRY_MS.length - 1);
  return SCHEMA_RETRY_MS[index];
}

function markPending(kv, gameId, { appid = "", now = Date.now() } = {}) {
  return writeSchemaState(kv, gameId, {
    state: "pending",
    appid: String(appid || ""),
    since: now,
    at: new Date(now).toISOString(),
    attempts: 0,
    nextAt: 0,
    reason: "",
  });
}

function recordSuccess(kv, gameId, { appid = "", empty = false, now = Date.now() } = {}) {
  return writeSchemaState(kv, gameId, {
    state: empty ? "empty" : "ready",
    appid: String(appid || ""),
    since: 0,
    at: new Date(now).toISOString(),
    attempts: 0,
    nextAt: 0,
    reason: empty ? "no-schema" : "",
  });
}

function recordFailure(kv, gameId, { appid = "", error = "", now = Date.now() } = {}) {
  const prev = readSchemaState(kv, gameId);
  const sameAppid = prev && String(prev.appid || "") === String(appid || "");
  const attempts = sameAppid ? (Number(prev.attempts) || 0) + 1 : 1;
  const base = {
    appid: String(appid || ""),
    at: new Date(now).toISOString(),
    attempts,
    nextAt: now + retryDelayMs(attempts),
    reason: String(error || "").slice(0, 240),
  };
  // A failed refresh of an already-loaded schema must not hide the definitions we still have.
  if (sameAppid && (prev.state === "ready" || prev.state === "empty" || prev.state === "fallback")) {
    return writeSchemaState(kv, gameId, { ...prev, ...base });
  }
  const since = sameAppid && Number(prev.since) ? Number(prev.since) : now;
  return writeSchemaState(kv, gameId, { state: "failed", since, ...base });
}

/**
 * Gate for the watcher: should this entry's emulator state files wait for the schema?
 * envDisabled is the MSP_DISABLE_AUTO_ACH test/operator kill switch; it bypasses the gate.
 */
function gate(kv, { gameId, appid = "", hasOfficialSchema = false, envDisabled = false, metaAt = "", attemptAt = "", now = Date.now() } = {}) {
  if (envDisabled) return { defer: false, state: null, reason: "env-disabled" };
  const cleanAppid = String(appid || "");
  if (!cleanAppid) return { defer: false, state: null, reason: "no-appid" };
  let state = readSchemaState(kv, gameId);
  if (state && state.appid && String(state.appid) !== cleanAppid) {
    state = markPending(kv, gameId, { appid: cleanAppid, now });
  }
  if (!state) {
    if (hasOfficialSchema) {
      state = recordSuccess(kv, gameId, { appid: cleanAppid, now });
    } else if (metaAt) {
      state = recordSuccess(kv, gameId, { appid: cleanAppid, empty: true, now });
      return { defer: false, state, reason: "legacy-empty" };
    } else if (attemptAt) {
      const at = Date.parse(attemptAt) || now;
      state = writeSchemaState(kv, gameId, {
        state: "failed",
        appid: cleanAppid,
        since: at,
        at: new Date(at).toISOString(),
        attempts: 1,
        nextAt: at + SCHEMA_RETRY_MS[0],
        reason: "legacy-attempt",
      });
    } else {
      state = markPending(kv, gameId, { appid: cleanAppid, now });
      return { defer: true, state, reason: "pending-init" };
    }
  }
  if (state.state === "ready") {
    if (hasOfficialSchema) return { defer: false, state, reason: "ready" };
    const pending = markPending(kv, gameId, { appid: cleanAppid, now });
    return { defer: true, state: pending, reason: "ready-without-schema" };
  }
  if (state.state === "empty") return { defer: false, state, reason: "empty" };
  if (state.state === "fallback") return { defer: false, state, reason: "fallback" };
  const since = Number(state.since) || Date.parse(state.at) || now;
  if (now - since >= SCHEMA_FALLBACK_MS) {
    state = writeSchemaState(kv, gameId, { ...state, state: "fallback", fallbackAt: new Date(now).toISOString() });
    return { defer: false, state, reason: "fallback-timeout" };
  }
  return { defer: true, state, reason: state.state };
}

module.exports = {
  SCHEMA_FALLBACK_MS,
  SCHEMA_RETRY_MS,
  schemaKey,
  readSchemaState,
  writeSchemaState,
  retryDelayMs,
  markPending,
  recordSuccess,
  recordFailure,
  gate,
};
