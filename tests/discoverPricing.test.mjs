import test from "node:test";
import assert from "node:assert/strict";
import { bestPriceKey, signOf, steamMoney, storeMoney } from "../src/shell/discoverPricing.mjs";

test("steamMoney derives the discount and keeps an unknown currency unlabelled", () => {
  const usd = steamMoney({ currency: "USD", initial: 2499, final: 624 });
  assert.equal(usd.final, "$6.24");
  assert.equal(usd.base, "$24.99");
  assert.equal(usd.discount, 75);
  assert.equal(usd.currency, "USD");

  const bare = steamMoney({ final: 624 });
  assert.equal(bare.final, "6.24");
  assert.equal(bare.base, null);
  assert.equal(bare.discount, 0);
  assert.equal(bare.currency, null);
});

test("storeMoney parses string amounts and never guesses USD", () => {
  const gog = storeMoney({ price: { amount: "12.49", base: "24.99", currency: "USD" } });
  assert.equal(gog.final, "$12.49");
  assert.equal(gog.base, "$24.99");
  assert.equal(gog.discount, 50);

  const bare = storeMoney({ price: { amount: "12.49" } });
  assert.equal(bare.final, "12.49");
  assert.equal(bare.currency, null);
  assert.equal(signOf(null), "");
  assert.equal(signOf("JPY"), "JPY ");
});

test("explicit discountPercent wins; malformed amounts fall back to null", () => {
  const steam = steamMoney({ currency: "USD", initial: 1000, final: 800, discountPercent: 25 });
  assert.equal(steam.discount, 25, "steamMoney prefers discountPercent");
  assert.equal(steamMoney({ currency: "USD", final: NaN }), null);
  assert.equal(steamMoney({ currency: "USD", final: Infinity }), null);

  const gog = storeMoney({ price: { amount: "12.49", base: "24.99", currency: "USD", discountPercent: 55 } });
  assert.equal(gog.discount, 55, "storeMoney prefers discountPercent");
  assert.equal(storeMoney({ price: { amount: "not-a-number" } }), null);
  assert.equal(storeMoney({ price: { amount: "" } }), null);
  assert.equal(storeMoney({ price: { amount: null } }), null);
  assert.equal(storeMoney(null), null);
});

test("bestPriceKey tolerates a missing prices object", () => {
  assert.equal(bestPriceKey(), null);
  assert.equal(bestPriceKey({}), null);
  assert.equal(bestPriceKey(null), null);
});

test("signOf falls back to the raw code for prototype keys", () => {
  assert.equal(signOf("constructor"), "constructor ");
  assert.equal(signOf("toString"), "toString ");
});

test("steamMoney ignores a non-finite base price", () => {
  const huge = steamMoney({ currency: "USD", initial: Infinity, final: 800 });
  assert.equal(huge.base, null);
  assert.equal(huge.discount, 0);
  assert.equal(huge.final, "$8.00");
});

test("bestPriceKey needs two priced stores in the same known currency", () => {
  const usd = { currency: "USD", initial: 2499, final: 624 };
  assert.equal(bestPriceKey({ steam: usd, gog: { price: { amount: "12.49", currency: "USD" } } }), "steam");
  // mixed currencies never earn the badge
  assert.equal(bestPriceKey({ steam: usd, gog: { price: { amount: "12.49", currency: "EUR" } } }), null);
  // a missing currency is unknown, not USD
  assert.equal(bestPriceKey({ steam: usd, gog: { price: { amount: "12.49" } } }), null);
  assert.equal(bestPriceKey({ steam: { final: 624 }, gog: { price: { amount: "12.49" } } }), null);
  // only one priced store: nothing to compare
  assert.equal(bestPriceKey({ steam: usd, gog: null, epic: null }), null);
  // tie: no single winner
  assert.equal(
    bestPriceKey({ steam: usd, gog: { price: { amount: "6.24", currency: "USD" } } }),
    null,
  );
});
