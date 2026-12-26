const test = require("node:test");
const assert = require("node:assert/strict");

let dom;

test.before(async () => {
  dom = await import("../src/utils/dom.js");
});

test("isEditableTarget only treats text-entry targets as editable", () => {
  const el = (tagName, props = {}) => ({
    tagName,
    isContentEditable: false,
    getAttribute: name => (name === "type" ? props.type ?? null : null),
    type: props.type,
    ...props,
  });

  assert.equal(dom.isEditableTarget(null), false);
  assert.equal(dom.isEditableTarget(undefined), false);
  assert.equal(dom.isEditableTarget(el("DIV")), false);
  assert.equal(dom.isEditableTarget(el("SELECT")), false);
  assert.equal(dom.isEditableTarget(el("INPUT")), true);
  assert.equal(dom.isEditableTarget(el("INPUT", { type: "text" })), true);
  assert.equal(dom.isEditableTarget(el("INPUT", { type: "email" })), true);
  assert.equal(dom.isEditableTarget(el("INPUT", { type: "search" })), true);
  assert.equal(dom.isEditableTarget(el("TEXTAREA")), true);
  assert.equal(dom.isEditableTarget(el("DIV", { isContentEditable: true })), true);
  for (const type of ["button", "checkbox", "radio", "range", "file", "color", "hidden", "submit", "reset", "image"]) {
    assert.equal(dom.isEditableTarget(el("INPUT", { type })), false, `${type} input is not text entry`);
  }
});

test("isFormTarget covers every form control plus contenteditable", () => {
  const el = (tagName, props = {}) => ({ tagName, isContentEditable: false, ...props });
  assert.equal(dom.isFormTarget(null), false);
  assert.equal(dom.isFormTarget(el("DIV")), false);
  assert.equal(dom.isFormTarget(el("INPUT", { type: "checkbox" })), true);
  assert.equal(dom.isFormTarget(el("TEXTAREA")), true);
  assert.equal(dom.isFormTarget(el("SELECT")), true);
  assert.equal(dom.isFormTarget(el("SPAN", { isContentEditable: true })), true);
});

test("isMacPlatform reads the bridge hint, navigator platform, or defaults to non-mac", () => {
  assert.equal(dom.isMacPlatform("darwin"), true);
  assert.equal(dom.isMacPlatform("win32"), false);
  assert.equal(dom.isMacPlatform("linux"), false);
  assert.equal(typeof dom.isMacPlatform(), "boolean");
});
