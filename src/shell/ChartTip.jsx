import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

/**
 * One document-level chart tooltip. Any element carrying `data-tip` (title line) and optionally
 * `data-tip-sub` (secondary line) shows it while hovered or focused; it hides on leave, scroll
 * and window blur. The tooltip is pointer-events: none so it never steals the hover.
 */
export default function ChartTip() {
  const [tip, setTip] = useState(null);

  useEffect(() => {
    const show = event => {
      const target = event.target instanceof Element ? event.target.closest("[data-tip]") : null;
      if (!target) {
        setTip(null);
        return;
      }
      const rect = target.getBoundingClientRect();
      const title = target.getAttribute("data-tip") || "";
      const sub = target.getAttribute("data-tip-sub") || "";
      // .pnl-tip (shell.css) is up to 260px wide and sits 10px above its anchor, so keep the anchor
      // far enough from the window edges: 130px sideways, 72px from the top for a two-line tip.
      const margin = 130;
      const x = Math.min(Math.max(rect.left + rect.width / 2, margin), Math.max(margin, window.innerWidth - margin));
      const y = Math.max(rect.top, 72);
      setTip(prev => (prev && prev.title === title && prev.sub === sub && prev.x === x && prev.y === y ? prev : { title, sub, x, y }));
    };
    const hide = () => setTip(null);
    const out = event => {
      if (!(event.relatedTarget instanceof Element) || !event.relatedTarget.closest("[data-tip]")) hide();
    };
    document.addEventListener("mouseover", show);
    document.addEventListener("mouseout", out);
    document.addEventListener("focusin", show);
    document.addEventListener("focusout", hide);
    document.addEventListener("scroll", hide, true);
    window.addEventListener("blur", hide);
    return () => {
      document.removeEventListener("mouseover", show);
      document.removeEventListener("mouseout", out);
      document.removeEventListener("focusin", show);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("scroll", hide, true);
      window.removeEventListener("blur", hide);
    };
  }, []);

  if (!tip) return null;
  return createPortal(
    <div className="pnl-tip chart-tip" style={{ left: tip.x, top: tip.y }} role="tooltip" data-testid="chart-tip">
      <b>{tip.title}</b>
      {tip.sub ? <span>{tip.sub}</span> : null}
    </div>,
    document.body
  );
}
