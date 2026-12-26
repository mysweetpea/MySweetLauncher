const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const workflow = fs.readFileSync(
  path.join(__dirname, "../.github/workflows/msp-ci.yml"),
  "utf8"
);

test("main pushes and pull requests run the MySweetLauncher CI workflow", () => {
  assert.match(workflow, /push:\s*\n\s*branches:\s*\[main\]/);
  assert.match(workflow, /pull_request:/);
});

test("the CI job runs unit tests, the build and the shell smoke in order", () => {
  const testStep = workflow.indexOf("node --test");
  const buildStep = workflow.indexOf("run: yarn build");
  const e2eStep = workflow.indexOf("yarn test:e2e");

  assert.notEqual(testStep, -1, "the unit test gate must run");
  assert.notEqual(buildStep, -1, "yarn build must be a gate");
  assert.notEqual(e2eStep, -1, "the Playwright shell smoke must run in CI");
  assert.ok(testStep < buildStep, "tests run before the build");
  assert.ok(buildStep < e2eStep, "the build runs before the shell smoke");
});
