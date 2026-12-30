/**
 * Pure price helpers for Discover (search cards, detail price rows, best-price badge).
 * Kept free of React/DOM so the currency rules are unit-testable.
 */

const SIGN = { USD: "$", EUR: "€", GBP: "£" };

/** Currency prefix; unknown codes fall back to the code itself, a missing currency adds no symbol. */
export function signOf(currency) {
  if (!currency) return "";
  return Object.hasOwn(SIGN, currency) ? SIGN[currency] : `${currency} `;
}

/** Steam's catalogue price: cents + optional discountPercent. */
export function steamMoney(price) {
  if (!price || typeof price.final !== "number" || !Number.isFinite(price.final)) return null;
  const currency = price.currency || null;
  const sign = signOf(currency);
  const initial = typeof price.initial === "number" ? price.initial : null;
  const derived = initial && initial > price.final ? Math.round((1 - price.final / initial) * 100) : 0;
  return {
    final: `${sign}${(price.final / 100).toFixed(2)}`,
    base: initial && initial > price.final ? `${sign}${(initial / 100).toFixed(2)}` : null,
    discount: price.discountPercent || derived,
    currency,
  };
}

/** GOG / Epic store snapshot entry: { price: { amount, base?, currency, discountPercent? } }. */
export function storeMoney(entry) {
  const price = entry && entry.price;
  if (!price || price.amount === undefined || price.amount === null) return null;
  const currency = price.currency || null;
  const sign = signOf(currency);
  if (typeof price.amount === "string" && price.amount.trim() === "") return null; // empty string is not $0.00
  const final = Number(price.amount);
  if (!Number.isFinite(final)) return null; // malformed snapshot amount (NaN, garbage)
  const base = Number(price.base);
  return {
    final: `${sign}${final.toFixed(2)}`,
    base: Number.isFinite(base) && base > final ? `${sign}${base.toFixed(2)}` : null,
    discount: price.discountPercent || (Number.isFinite(base) && base > final ? Math.round((1 - final / base) * 100) : 0),
    currency,
  };
}

/**
 * Cheapest listed store across Steam, Epic and GOG.
 * Only returns a winner when every priced row reports the same, known currency:
 * unknown or mixed currencies never earn a "Best price" badge.
 */
export function bestPriceKey(prices = {}) {
  const rows = [
    {
      key: "steam",
      amount: prices.steam && typeof prices.steam.final === "number" ? prices.steam.final / 100 : null,
      currency: prices.steam?.currency || null,
    },
    {
      key: "epic",
      amount: prices.epic?.price?.amount != null ? Number(prices.epic.price.amount) : null,
      currency: prices.epic?.price?.currency || null,
    },
    {
      key: "gog",
      amount: prices.gog?.price?.amount != null ? Number(prices.gog.price.amount) : null,
      currency: prices.gog?.price?.currency || null,
    },
  ].filter(row => Number.isFinite(row.amount) && row.amount > 0);
  if (rows.length < 2) return null;
  if (rows.some(row => !row.currency)) return null;
  if (new Set(rows.map(row => row.currency)).size > 1) return null;
  const min = Math.min(...rows.map(row => row.amount));
  const winners = rows.filter(row => row.amount === min);
  return winners.length === 1 ? winners[0].key : null;
}
