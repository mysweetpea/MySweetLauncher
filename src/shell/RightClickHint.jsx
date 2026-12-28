/**
 * Right-click hint for collection cards: a tiny mouse glyph with the right button lit, shown in
 * the card's top-right corner on hover (shifted left when an edit pencil shares the corner).
 * Deliberately glyph-only — no label, no Games pill.
 */
export default function RightClickHint() {
  return (
    <span className="card-rmb" aria-hidden="true">
      <svg viewBox="0 0 20 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="2" width="14" height="20" rx="7" />
        <path d="M10 2v8M3 10h14" />
        <path d="M11.4 3.4a6.2 6.2 0 0 1 4.9 6v.9h-4.9V3.4Z" fill="var(--accent)" stroke="none" />
      </svg>
    </span>
  );
}
