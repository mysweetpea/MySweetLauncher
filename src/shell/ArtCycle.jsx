import { useEffect, useMemo, useRef, useState } from "react";
import { HERO_CYCLE_MS, artOrder } from "./artCycle.mjs";
import { artworkUrl } from "./smartCollections.mjs";

/** Longer than the slowest crossfade (stagger delay + .85s fade) — the old picture lingers that long. */
const ART_FADE_MS = 1400;

/** Motion-safe: the OS reduce-motion setting and the app's own Reduce effects toggle both stop the cycle. */
export function reduceMotion() {
  if (document.documentElement.dataset.reduceMotion === "true") return true;
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * An artwork <img> that crossfades when `src` changes: the outgoing picture stays underneath
 * while the new one fades in over it (.art-in), then unmounts. Two absolutely positioned images
 * (sized by the parent: .bstk-layer img / .fan-slot img), so the swap never flashes empty. The
 * first picture renders as-is — no fade on mount, so the hero cover is not held back.
 */
export function ArtCross({ src, loading = "lazy", fetchPriority }) {
  const [pair, setPair] = useState({ cur: src, prev: "" });
  const [readyCur, setReadyCur] = useState("");
  const [failedCur, setFailedCur] = useState("");
  if (pair.cur !== src) {
    // Never carry a failed URL into `prev`; a revisited src always gets a fresh attempt.
    setPair({ cur: src, prev: failedCur && failedCur === pair.cur ? pair.prev : pair.cur });
    setFailedCur("");
  }
  const curFailed = Boolean(failedCur) && failedCur === pair.cur;
  const curReady = !curFailed && readyCur === pair.cur;
  useEffect(() => {
    if (!pair.prev || !curReady) return undefined;
    const timer = setTimeout(() => setPair(now => (now.prev ? { cur: now.cur, prev: "" } : now)), ART_FADE_MS);
    return () => clearTimeout(timer);
  }, [pair, curReady]);
  // Keep the last good picture on screen if a swap fails; never show a broken-image icon.
  if (!src || (curFailed && !pair.prev)) return null;
  return (
    <>
      {pair.prev ? (
        <img
          className="art-prev"
          src={pair.prev}
          alt=""
          draggable="false"
          decoding="async"
          onError={() => setPair(now => (now.prev ? { ...now, prev: "" } : now))}
        />
      ) : null}
      {curFailed ? null : (
        <img
          key={pair.cur}
          className={"art-cur" + (pair.prev ? (curReady ? " art-in" : " art-wait") : "")}
          src={pair.cur}
          alt=""
          loading={loading}
          fetchPriority={fetchPriority}
          decoding="async"
          draggable="false"
          onLoad={() => setReadyCur(pair.cur)}
          onError={() => setFailedCur(pair.cur)}
        />
      )}
    </>
  );
}

/**
 * Decode-ahead: warm the given image URLs in the cache so the next crossfade never stalls on a
 * decode. The ref keeps the detached images referenced until the next call (a local would be GC'd).
 */
export function useArtWarm(urls = []) {
  const warmRef = useRef([]);
  const key = JSON.stringify(urls);
  useEffect(() => {
    const warm = [];
    for (const url of urls) {
      if (!url) continue;
      const img = new Image();
      img.decoding = "async";
      img.src = url;
      warm.push(img);
    }
    warmRef.current = warm;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the URL list itself
  }, [key]);
  useEffect(() => () => { warmRef.current = []; }, []);
}

/**
 * Which artwork is on show: starts on the newest game (index 0) and moves on every interval.
 * `held` pauses the timer (hover / focus); a new lead game (a fresh entry) resets the rotation
 * and the interval, so that game shows first for a full turn. A hidden window skips ticks
 * instead of piling them up.
 */
export function useArtCycle(total, intervalMs, lead = "", held = false) {
  const [state, setState] = useState({ step: 0, lead });
  if (state.lead !== lead) setState({ step: 0, lead });
  useEffect(() => {
    if (held || total < 2 || !(intervalMs > 0)) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden" || reduceMotion()) return;
      setState(now => (now.lead === lead ? { step: now.step + 1, lead: now.lead } : now));
    }, intervalMs);
    return () => clearInterval(timer);
  }, [held, total, intervalMs, lead]);
  return total > 0 ? state.step % total : 0;
}

/** A fan of up to four covers that cycles through `games` (newest first; `keepOrder` = as given). */
export function ArtFan({ games = [], intervalMs = HERO_CYCLE_MS, className = "hub-hero-fan", keepOrder = false, held = false }) {
  const covers = useMemo(() => (keepOrder ? games : artOrder(games)).filter(game => game.cover), [games, keepOrder]);
  const index = useArtCycle(covers.length, intervalMs, covers[0] ? covers[0].id : "", held);
  const slots = Math.min(covers.length, 4);
  // Decode-ahead the next fan pictures so the crossfade never stalls on a decode.
  const nextUrls = useMemo(
    () =>
      Array.from({ length: slots }, (_, slot) => {
        const next = covers[(index + slots + slot) % covers.length];
        return next ? artworkUrl(next, "cover", 360) : "";
      }).filter(Boolean),
    [index, covers, slots]
  );
  useArtWarm(held ? [] : nextUrls);
  if (!covers.length) return null;
  return (
    <span className={className} aria-hidden="true">
      {Array.from({ length: slots }, (_, slot) => (
        <span className="fan-slot" key={slot}>
          <ArtCross
            src={artworkUrl(covers[(index + slot) % covers.length], "cover", 360)}
            loading={slot === 0 ? "eager" : "lazy"}
            fetchPriority={slot === 0 ? "high" : undefined}
          />
        </span>
      ))}
    </span>
  );
}
