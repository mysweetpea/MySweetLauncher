import { useEffect, useRef, useState } from "react";

/** Space kept between the sticky jump strip and a jumped-to section head (also the spy's slack). */
export const SECTION_GAP = 20;

/**
 * Sticky in-page jump strip shared by Playtime and Achievements. The scroll-spy marks the last
 * section whose head passed under the strip; jumpTo lands a section head SECTION_GAP below it and
 * holds the spy locked until the scroller arrives so the pill never chases the smooth scroll.
 *
 * The strip's sticky offset and height are published on `rootRef` (--pt-secnav-top, --pt-secnav-h,
 * --pt-sec-gap) because a sticky child of .content resolves `top` against the area BELOW .content's
 * padding (measured: top: 0 sticks 18px low with content bleeding above the strip).
 */
export function useSectionNav({ sections, idPrefix, enabled = true, rootRef }) {
  const idsKey = sections.map(([id]) => id).join(",");
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const [section, setSection] = useState(sections[0] ? sections[0][0] : "");
  // The lock holds the jump's target scrollTop and frees the spy once the scroller arrives (or a
  // fallback timer fires if the move never starts).
  const spyRef = useRef({ jump: null, timer: 0, measure: null });

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !enabled) return undefined;
    const scroller = root.closest(".content");
    if (!scroller) return undefined;
    const spy = spyRef.current;
    let frame = 0;
    const syncStickyTop = () => {
      const pad = parseFloat(window.getComputedStyle(scroller).paddingTop) || 0;
      root.style.setProperty("--pt-secnav-top", `${-pad}px`);
      const nav = root.querySelector(".pt-secnav");
      if (nav) root.style.setProperty("--pt-secnav-h", `${Math.round(nav.getBoundingClientRect().height)}px`);
      root.style.setProperty("--pt-sec-gap", `${SECTION_GAP}px`);
    };
    const measure = () => {
      frame = 0;
      if (spy.jump) {
        // still travelling: an interrupted or in-flight smooth scroll must not move the pill
        if (Math.abs(scroller.scrollTop - spy.jump.top) > 2) return;
        spy.jump = null;
        window.clearTimeout(spy.timer);
      }
      const items = sectionsRef.current;
      if (!items.length) return;
      const nav = root.querySelector(".pt-secnav");
      const floor = nav ? nav.getBoundingClientRect().bottom + SECTION_GAP + 1 : scroller.getBoundingClientRect().top + 40;
      let next = items[0][0];
      for (const [id] of items) {
        const el = root.querySelector(`#${idPrefix}${id}`);
        if (el && el.getBoundingClientRect().top <= floor) next = id;
      }
      // Bottom of a scrollable page means the last section; when everything already fits the
      // page never scrolled, so the first section stays the honest answer.
      const scrollable = scroller.scrollHeight > scroller.clientHeight + 8;
      if (scrollable && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4) next = items[items.length - 1][0];
      setSection(prev => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const onResize = () => {
      syncStickyTop();
      schedule();
    };
    spy.measure = () => {
      spy.jump = null;
      measure();
    };
    syncStickyTop();
    measure();
    scroller.addEventListener("scroll", schedule, { passive: true });
    scroller.addEventListener("scrollend", schedule);
    window.addEventListener("resize", onResize);
    const observer = new ResizeObserver(onResize);
    observer.observe(root);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      scroller.removeEventListener("scrollend", schedule);
      window.removeEventListener("resize", onResize);
      observer.disconnect();
      spy.jump = null;
      window.clearTimeout(spy.timer);
      spy.measure = null;
    };
  }, [enabled, idsKey, idPrefix, rootRef]);

  /**
   * Jump to a section: the first section is the top of the page; every other section lands its
   * head SECTION_GAP below the sticky strip, clamped to the scrollable range so the arrival test
   * also holds for bottom-hugging sections.
   */
  const jumpTo = id => {
    setSection(id);
    const root = rootRef.current;
    const scroller = root?.closest(".content");
    const target = root?.querySelector(`#${idPrefix}${id}`);
    if (!root || !scroller || !target) return;
    const first = sectionsRef.current[0];
    let top = 0;
    if (!first || first[0] !== id) {
      const nav = root.querySelector(".pt-secnav");
      const navHeight = nav ? nav.getBoundingClientRect().height : 0;
      const wanted = Math.round(
        target.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - navHeight - SECTION_GAP
      );
      top = Math.max(0, Math.min(wanted, scroller.scrollHeight - scroller.clientHeight));
    }
    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.reduceMotion === "true";
    if (reduce || Math.abs(scroller.scrollTop - top) < 2) {
      scroller.scrollTop = top;
      window.clearTimeout(spyRef.current.timer);
      spyRef.current.jump = null;
      spyRef.current.measure?.();
      return;
    }
    spyRef.current.jump = { top };
    window.clearTimeout(spyRef.current.timer);
    // the spy releases itself when the scroller arrives; the timer covers a move that never starts
    spyRef.current.timer = window.setTimeout(() => {
      spyRef.current.jump = null;
      spyRef.current.measure?.();
    }, 1000);
    scroller.scrollTo({ top, behavior: "smooth" });
  };

  const active = sections.some(([id]) => id === section) ? section : sections[0] ? sections[0][0] : "";
  return { section: active, jumpTo };
}

/** The sticky strip itself; styled by the .pt-secnav block in shell.css. */
export function SectionNav({ sections, active, onJump, label, testid }) {
  return (
    <nav className="pt-secnav" aria-label={label} data-testid={testid}>
      <div className="pt-secnav-in">
        {sections.map(([id, itemLabel]) => (
          <button
            key={id}
            type="button"
            className={"pt-secnav-btn" + (active === id ? " on" : "")}
            aria-current={active === id ? "true" : undefined}
            data-testid={`${testid}-${id}`}
            onClick={() => onJump(id)}
          >
            {itemLabel}
          </button>
        ))}
      </div>
    </nav>
  );
}


/** Band heading above a section: title, one-line description, right-side meta. */
export function BandHead({ title, desc, meta }) {
  return (
    <div className="pt-band-head">
      <div className="pt-band-text">
        <h2 className="pt-band-title">{title}</h2>
        {desc ? <p className="pt-band-desc">{desc}</p> : null}
      </div>
      {meta ? <span className="pt-band-meta">{meta}</span> : null}
    </div>
  );
}
