const test = require("node:test");
const assert = require("node:assert/strict");
const schema = require("../electron/modules/core/achievement-schema.js");

function kv() {
  const store = new Map();
  return {
    get: key => (store.has(key) ? store.get(key) : null),
    set: (key, value) => store.set(key, String(value)),
    remove: key => store.delete(key),
  };
}

test("schema gate: fresh appid waits for schema, ready releases, empty releases", () => {
  const k = kv();
  let result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: false });
  assert.equal(result.defer, true);
  assert.equal(result.reason, "pending-init");
  assert.equal(result.state.state, "pending");
  schema.recordSuccess(k, "g1", { appid: "123" });
  result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: true });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "ready");
  schema.recordSuccess(k, "g1", { appid: "123", empty: true });
  result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: false });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "empty");
});

test("schema gate: failure stays pending with backoff and falls back after the deadline", () => {
  const k = kv();
  const t0 = 1000000;
  schema.markPending(k, "g1", { appid: "123", now: t0 });
  const failed = schema.recordFailure(k, "g1", { appid: "123", error: "offline", now: t0 + 1000 });
  assert.equal(failed.state, "failed");
  assert.equal(failed.attempts, 1);
  assert.equal(failed.nextAt, t0 + 1000 + schema.SCHEMA_RETRY_MS[0]);
  let result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: false, now: t0 + 2000 });
  assert.equal(result.defer, true);
  result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: false, now: t0 + 2000 + schema.SCHEMA_FALLBACK_MS });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "fallback-timeout");
  const second = schema.recordFailure(k, "g1", { appid: "123", error: "offline", now: t0 + 700000 });
  assert.equal(second.attempts, 2);
  assert.equal(second.nextAt, t0 + 700000 + schema.SCHEMA_RETRY_MS[1]);
});

test("schema gate: appid change resets state; env kill switch bypasses; legacy meta works", () => {
  const k = kv();
  schema.recordSuccess(k, "g1", { appid: "111" });
  let result = schema.gate(k, { gameId: "g1", appid: "222", hasOfficialSchema: true });
  assert.equal(result.defer, true);
  assert.equal(result.state.state, "pending");
  assert.equal(result.state.appid, "222");
  schema.recordSuccess(k, "g2", { appid: "111" });
  result = schema.gate(k, { gameId: "g2", appid: "111", hasOfficialSchema: true, envDisabled: true });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "env-disabled");
  result = schema.gate(k, { gameId: "g3", appid: "111", hasOfficialSchema: true, metaAt: new Date().toISOString() });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "ready");
  result = schema.gate(k, { gameId: "g4", appid: "111", hasOfficialSchema: false, metaAt: new Date().toISOString() });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "legacy-empty");
});

test("schema gate: a failed refresh keeps a ready schema usable and carries retry backoff", () => {
  const k = kv();
  schema.recordSuccess(k, "g1", { appid: "123", now: 1000 });
  const failed = schema.recordFailure(k, "g1", { appid: "123", error: "timeout", now: 5000 });
  assert.equal(failed.state, "ready");
  assert.equal(failed.attempts, 1);
  assert.ok(failed.nextAt > 5000);
  const result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: true, now: 6000 });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "ready");
});

test("schema gate: no appid bypasses, ready without rows downgrades, legacy attempt seeds fallback", () => {
  const k = kv();
  let result = schema.gate(k, { gameId: "g1", appid: "", hasOfficialSchema: false });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "no-appid");
  schema.recordSuccess(k, "g1", { appid: "123" });
  result = schema.gate(k, { gameId: "g1", appid: "123", hasOfficialSchema: false });
  assert.equal(result.defer, true);
  assert.equal(result.reason, "ready-without-schema");
  const now = 1000000;
  result = schema.gate(k, { gameId: "g2", appid: "123", hasOfficialSchema: false, attemptAt: new Date(now).toISOString(), now: now + 1000 });
  assert.equal(result.defer, true);
  assert.equal(result.state.state, "failed");
  result = schema.gate(k, { gameId: "g2", appid: "123", hasOfficialSchema: false, now: now + schema.SCHEMA_FALLBACK_MS + 2000 });
  assert.equal(result.defer, false);
  assert.equal(result.reason, "fallback-timeout");
  assert.equal(result.state.state, "fallback");
  const failed = schema.recordFailure(k, "g2", { appid: "123", error: "offline", now: now + schema.SCHEMA_FALLBACK_MS + 3000 });
  assert.equal(failed.state, "fallback");
  assert.equal(failed.attempts, 2);
});
