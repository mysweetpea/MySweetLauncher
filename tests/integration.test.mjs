import test from "node:test";
import assert from "node:assert/strict";
import { integrationStart, integrationUpdate, integrationEnd, subscribeIntegration } from "../src/shell/integration.mjs";

test("integration tasks merge, prefer counted work, and clean up", () => {
  const seen = [];
  const unsubscribe = subscribeIntegration(state => seen.push(state));
  integrationStart("launcher-scan", { label: "Scanning official launchers" });
  integrationStart("metadata-enrich", { label: "Integrating games", total: 5, done: 0 });
  assert.equal(seen.at(-1).active, true);
  assert.equal(seen.at(-1).primary.label, "Integrating games", "counted task wins over indeterminate one");
  integrationUpdate("metadata-enrich", { done: 2, detail: "Avatar Legends" });
  assert.equal(seen.at(-1).primary.done, 2);
  integrationEnd("metadata-enrich");
  assert.equal(seen.at(-1).active, true, "launcher scan keeps bar alive");
  assert.equal(seen.at(-1).primary.id, "launcher-scan");
  integrationEnd("launcher-scan");
  assert.equal(seen.at(-1).active, false);
  unsubscribe();
});

test("foreground activities show only after the delay and clean up on end", async () => {
  const { beginActivity, integrationSnapshot } = await import("../src/shell/integration.mjs");
  const quick = beginActivity("act-quick", "Quick save…", { delay: 30 });
  quick.end();
  assert.equal(integrationSnapshot().active, false, "instant work never flashes the indicator");
  const slow = beginActivity("act-slow", "Saving artwork…", { detail: "Game", delay: 10 });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(integrationSnapshot().active, true);
  assert.equal(integrationSnapshot().primary.label, "Saving artwork…");
  assert.equal(integrationSnapshot().primary.detail, "Game");
  slow.update({ detail: "Game — cover" });
  assert.equal(integrationSnapshot().primary.detail, "Game — cover");
  slow.end();
  assert.equal(integrationSnapshot().active, false);
  const early = beginActivity("act-early", "Updating metadata…", { delay: 1000 });
  early.update({ detail: "Game name" });
  assert.equal(integrationSnapshot().active, true, "explicit progress updates show immediately");
  early.end();
});
