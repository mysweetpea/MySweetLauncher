/** Shared DOM predicates for keyboard shortcuts. Only text-entry targets swallow typing shortcuts. */
const NON_TEXT_INPUT_TYPES = new Set([
  "button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit",
]);

export function isEditableTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag !== "INPUT") return false;
  const type = String(target.getAttribute?.("type") || target.type || "text").toLowerCase();
  return !NON_TEXT_INPUT_TYPES.has(type);
}

export function isFormTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function isMacPlatform(platformHint = "") {
  const raw = platformHint || globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || "";
  return /darwin|mac|iphone|ipad|ipod/i.test(raw);
}
