import assert from "node:assert/strict";

/** Pick an option from the custom Select listbox (click trigger, assert one match, click, wait close). */
export async function pickSelect(page, testid, label) {
  await page.click(`[data-testid="${testid}"]`);
  const options = page.locator(".msp-select-menu .msp-select-opt", { hasText: label });
  await options.first().waitFor({ timeout: 5000 });
  assert.equal(await options.count(), 1, `expected exactly one option matching "${label}" in ${testid}`);
  await options.click();
  await page.waitForFunction(() => !document.querySelector(".msp-select-menu"), null, { timeout: 3000 });
}
