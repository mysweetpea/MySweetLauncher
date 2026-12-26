import {
  Bird,
  Car,
  Circle,
  Clapperboard,
  Crown,
  Flag,
  Flame,
  Gamepad2,
  Ghost,
  Globe,
  Handshake,
  Layers,
  Map as MapIcon,
  Package,
  Puzzle,
  Sofa,
  Sparkles,
  Sprout,
  Swords,
  Tent,
  Trash2,
  Trophy,
  User,
  Users,
  VenetianMask,
} from "lucide-react";

/** Category labels carry one emoji glyph each ("⚔️Combat⚔️" → Swords). Shared by the tree and the hub. */
export const CATEGORY_ICONS = {
  "🗑": Trash2,
  "👥": Users,
  "🔵": Circle,
  "📦": Package,
  "👤": User,
  "🌍": Globe,
  "🏆": Trophy,
  "🤝": Handshake,
  "🛋": Sofa,
  "🐉": Flame,
  "🐦": Bird,
  "👻": Ghost,
  "🏕": Tent,
  "🎬": Clapperboard,
  "♟": Crown,
  "🍄": Sprout,
  "🃏": Layers,
  "🧩": Puzzle,
  "🏎": Car,
  "⚔": Swords,
  "🥷": VenetianMask,
  "🗺": MapIcon,
  "🎮": Gamepad2,
  "🌀": Sparkles,
  "🏴": Flag,
};

export function CategoryIcon({ icon, size = 14 }) {
  if (!icon) return null;
  const first = [...icon][0];
  const Icon = CATEGORY_ICONS[first];
  if (Icon) return <Icon size={size} className="pnl-icon" aria-hidden="true" />;
  return (
    <span className="pnl-emoji" aria-hidden="true">
      {icon}
    </span>
  );
}
