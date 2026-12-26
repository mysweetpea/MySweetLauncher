// Every relative require()/import in our runtime code must resolve to a file on disk.
// An upstream deletion (like electron/modules/compat/vodka.js) merges cleanly and only
// fails when the app boots — this catches it in the unit suite instead.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, out = []) {
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(js|cjs|mjs|jsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function resolves(fromFile, spec) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.js`,
    `${base}.cjs`,
    `${base}.mjs`,
    `${base}.jsx`,
    `${base}.json`,
    path.join(base, "index.js"),
    path.join(base, "index.jsx"),
  ];
  return candidates.some(candidate => {
    try {
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

test("relative require/import specifiers resolve on disk", () => {
  const files = [...walk(path.join(ROOT, "electron")), ...walk(path.join(ROOT, "src", "shell"))];
  assert.ok(files.length > 100, `expected runtime files, found ${files.length}`);
  const patterns = [
    /require\(\s*["'](\.[^"']+)["']\s*\)/g,
    /(?:from|import)\s*\(?\s*["'](\.[^"']+)["']\s*\)?/g,
  ];
  const dangling = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(text))) {
        const spec = match[1].split("?")[0];
        // config.prod.js is the optional private build config (required in try/catch — absent in source checkouts)
        if (/\/config\.prod(\.js)?$/.test(spec)) continue;
        if (!resolves(file, spec)) dangling.push(`${path.relative(ROOT, file)} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(dangling, [], `dangling relative specifiers:\n${dangling.join("\n")}`);
});
