import {
  Bird,
  Blocks,
  Car,
  Castle,
  Clapperboard,
  Dices,
  FlaskConical,
  Compass,
  Crosshair,
  Crown,
  Flame,
  FolderSearch,
  Ghost,
  Globe,
  Handshake,
  Heart,
  Layers,
  Map as MapIcon,
  Music,
  Package,
  PartyPopper,
  Puzzle,
  Skull,
  Sofa,
  Sparkles,
  Sprout,
  Sword,
  Swords,
  Tag,
  Tent,
  Trophy,
  User,
  Users,
  VenetianMask,
  Wand2,
  Wrench,
} from "lucide-react";
import { GENRES } from "./categories.mjs";
import { STORE_LOGO_PATHS } from "./storeLogos.mjs";

const BUCKET_ICONS = {
  shooter: Crosshair,
  fighting: Swords,
  soulslike: Skull,
  hackslash: Sword,
  actionadventure: Compass,
  rpg: Wand2,
  story: Clapperboard,
  strategy: Crown,
  simulation: FlaskConical,
  openworld: Globe,
  platformers: Sprout,
  deckbuilders: Layers,
  puzzle: Puzzle,
  horror: Ghost,
  survival: Tent,
  stealth: VenetianMask,
  adventure: MapIcon,
  racing: Car,
  pokemon: Sparkles,
  music: Music,
  sports: Trophy,
  party: PartyPopper,
  roguelike: Dices,
  sandbox: Blocks,
  towerdefense: Crown,
  roguelikedeckbuilder: Layers,
  metroidvania: Sprout,
  moba: Castle,
  adult: Heart,
  software: Wrench,
};

const MODE_ICONS = { singleplayer: User, multiplayer: Users, local: Handshake };
const SUB_ICONS = { casual: Flame, competitive: Bird, coop: Sofa };

// Steam genre names that don't map onto a curated bucket label get a sensible glyph
const GENRE_ALIASES = {
  action: "actionadventure",
  rpg: "rpg",
  "role-playing (rpg)": "rpg",
  indie: "adventure",
  simulation: "simulation",
  "extraction shooter": "shooter",
  "tactical shooter": "shooter",
  "hero shooter": "shooter",
  "looter shooter": "shooter",
  "battle royale": "shooter",
  "roguelike deckbuilder": "deckbuilders",
  "souls-like": "soulslike",
  metroidvania: "platformers",
  "tower defense": "strategy",
  "physics brawler": "fighting",
  "party brawler": "party",
  utilities: "software",
  "animation & modeling": "software",
  "video production": "software",
  "web publishing": "software",
  moba: "moba",
};

/** Lucide glyph for a curated genre bucket id or a genre label (Steam / IGN). */
export function GenreGlyph({ id, label, size = 14 }) {
  let bucket =
    (id && BUCKET_ICONS[id] && id) ||
    (label &&
      (GENRES.find(g => g.label.toLowerCase() === String(label).toLowerCase() || g.id === String(label).toLowerCase())?.id)) ||
    GENRE_ALIASES[String(label || "").trim().toLowerCase()];
  const Icon = (bucket && BUCKET_ICONS[bucket]) || Tag;
  return <Icon size={size} className="wz-glyph" aria-hidden="true" />;
}

export function ModeGlyph({ id, size = 18 }) {
  const Icon = MODE_ICONS[id] || User;
  return <Icon size={size} className="wz-glyph" aria-hidden="true" />;
}

export function SubGlyph({ id, size = 13 }) {
  const Icon = SUB_ICONS[id] || Sparkles;
  return <Icon size={size} className="wz-glyph" aria-hidden="true" />;
}

/** Real store logo (single-path SVG from Simple Icons); generic package icon for "other".
 *  A custom store passes its own image (data URL) through `image` (STORES[].icon is an emoji). */
export function StoreLogo({ id, size = 18, className = "", image = "" }) {
  if (image) {
    return (
      <img
        className={"wz-store-logo wz-store-img " + className}
        src={image}
        width={size}
        height={size}
        alt=""
        aria-hidden="true"
      />
    );
  }
  if (id === "folder-scan") return <FolderSearch size={size} className={className} aria-hidden="true" />;
  const path = STORE_LOGO_PATHS[id];
  if (!path) return <Package size={size} className={className} aria-hidden="true" />;
  return (
    <svg
      className={"wz-store-logo " + className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
