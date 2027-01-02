import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  ChevronLeft,
  Clock,
  GripVertical,
  HardDrive,
  Layers,
  LayoutGrid,
  Pencil,
  Plus,
  Search,
  Sparkles,
} from "lucide-react";
import { ArtCross, ArtFan, reduceMotion, useArtCycle, useArtWarm } from "./ArtCycle.jsx";
import BannerStack from "./BannerStack.jsx";
import { cardKeyDown, cardShortcuts } from "./cardKeys.mjs";
import { COLLECTION_CYCLE_DEFAULT_SEC, COLLECTION_CYCLE_MIN_SEC, COLLECTION_CYCLE_MS, HOME_HERO_CYCLE_MS } from "./artCycle.mjs";
import { HUB_ZOOM, COVER_ZOOM, COVER_TILE_SCALE, COVER_TILE_GAP, coverVariantWidth } from "./libraryZoom.mjs";
import { prefetchGameDetail } from "./discoverApi.mjs";
import { resolveAppId } from "./gameDetail.mjs";
import { useSetting } from "./useSetting.js";
import { INLINE_TILE_CAPTION_HEIGHT, TILE_CAPTION_HEIGHT, inlineTrayPlacement, tileColumns, tileWindow } from "./tileWindow.mjs";
import StoreBanner from "./StoreBanner.jsx";
import { NEW_MARKS_EVENT, markCollectionSeen, newCountFor, readNewMarks } from "./newMarks.mjs";
import SmartCollectionModal from "./SmartCollectionModal.jsx";
import StoreEditor from "./StoreEditor.jsx";
import { customStoreByLabel, isFolderScanLabel, listCustomStores, storeMarkOf } from "./customStores.mjs";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import { CategoryIcon } from "./categoryIcons.jsx";
import { StoreLogo } from "./wizardIcons.jsx";
import { MODES } from "./categories.mjs";
import { COLLECTION_ORDER_EVENT, PINNED_TOP_ROW, hubViewKey, moveRow, orderCards, orderGames, readCardOrder, readCollectionOrder, readRowOrder, smartOrderScope, writeCardOrder, writeCollectionOrder, writeRowOrder } from "./hubOrder.mjs";
import { formatPlaytime, playtimeLabel } from "./playtimeFormat.mjs";
import { statusPeriod } from "./statuses.mjs";
import {
  UNCATEGORISED,
  artworkUrl,
  byPlaytime,
  collectionByKey,
  filterGames,
  formatBytes,
  smartRuleJoinLabel,
  smartRuleText,
} from "./smartCollections.mjs";

const coverUrl = (game, width) => artworkUrl(game, "cover", width);

/** Emulation (ROM scan) tiles: libretro box art is not always 2:3 (SNES wide, PS1 square). */
const isRomGame = game => /^rom:/i.test(String((game && game.source) || "")) || /^rom scan$/i.test(String((game && game.source) || ""));

/** Background art of a collection's best game (falls back to a cover), for the view's aura. */
function artOfList(games) {
  const withBackground = games.find(game => game.background);
  if (withBackground) return artworkUrl(withBackground, "background");
  const withCover = games.find(game => game.cover);
  return withCover ? coverUrl(withCover) : "";
}

/** Multiplayer sub-mode labels (Casual / Competitive) — the facets carry them for tile sub-lines. */
const MULTI_SUB_LABELS = new Set((MODES.find(mode => mode.id === "multiplayer")?.subs || []).map(sub => sub.label));

/** Under a cover: the game's genres — a multiplayer game (no genre bucket) shows how you play it. */
function subLine(game) {
  if (game.genres && game.genres.length) return game.genres.join(" · ");
  const modes = game.modes || [];
  const sub = modes.find(label => MULTI_SUB_LABELS.has(label));
  if (sub) return sub;
  if (modes.length) return modes.join(" · ");
  return UNCATEGORISED;
}

/** Card sub-line for a small collection: the names of the games inside ("Deadlock · THE FINALS"). */
function namesOf(games) {
  return games.length && games.length <= 4 ? games.map(game => game.name).join(" · ") : "";
}

/** Play time is missing: the tile still says so instead of leaving the meta row blank. */
const EMPTY_PLAYTIME = "No playtime recorded";

/** Tile meta line: the completion status when set (period only in the tooltip) + play time. */
function tileStatus(game) {
  const name = String(game.status || "");
  if (!name) return { label: "", full: "" };
  const period = statusPeriod(game);
  return { label: name, full: period ? `${name} · ${period}` : name };
}

const updateTitle = build =>
  build && build.version ? `Update available — v${build.version}` : `Update available — Build ${(build && build.buildId) || ""}`;

/**
 * Drag + keyboard reorder engine shared by hub cards and collection tiles: `scope` is the row or
 * collection key, `ids` the scope's ids in their current order. Grip props go on the drag source
 * (the card itself, or the tile's handle); cell props carry the drop / dragging state for CSS.
 */
function useReorderDrag(store, setStore, persist) {
  const [drag, setDrag] = useState(null); // { scope, id }
  const [drop, setDrop] = useState(null); // { scope, id, after }
  const commit = (scope, ids) => {
    const next = { ...store, [scope]: ids };
    setStore(next);
    persist(next);
  };
  const start = (scope, id, event) => {
    setDrag({ scope, id });
    setDrop(null);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      try {
        event.dataTransfer.setData("text/plain", id);
      } catch {
        // some drag sources refuse setData; the state still carries the item
      }
    }
  };
  const over = (scope, id, event) => {
    if (!drag || drag.scope !== scope || drag.id === id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    setDrop(prev => (prev && prev.scope === scope && prev.id === id && prev.after === after ? prev : { scope, id, after }));
  };
  const end = () => {
    setDrag(null);
    setDrop(null);
  };
  const dropOn = (scope, id, event, ids) => {
    event.preventDefault();
    if (drag && drag.scope === scope && drag.id !== id) {
      const rect = event.currentTarget.getBoundingClientRect();
      const after = drop && drop.scope === scope && drop.id === id ? drop.after : event.clientX > rect.left + rect.width / 2;
      commit(scope, moveRow(ids, drag.id, id, after));
    }
    end();
  };
  // ids = the full stored order (what gets committed); nudgeIds = what is on screen (arrow keys
  // step to the next VISIBLE neighbour, then the move is applied to the full order)
  const nudge = (scope, id, event, ids, nudgeIds = ids) => {
    // Shift/Ctrl + Arrow belong to range selection, never to reordering
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    const neighbours = nudgeIds.includes(id) ? nudgeIds : ids;
    const at = neighbours.indexOf(id);
    const to = neighbours[at + (event.key === "ArrowLeft" ? -1 : 1)];
    if (at < 0 || !to) return;
    commit(scope, moveRow(ids, id, to, event.key === "ArrowRight"));
  };
  const props = (scope, id, ids, nudgeIds) => {
    const target = drop && drop.scope === scope && drop.id === id ? drop : null;
    return {
      grip: {
        draggable: true,
        title: "Drag to reorder",
        "aria-keyshortcuts": "ArrowLeft ArrowRight",
        onDragStart: event => start(scope, id, event),
        onDragEnd: end,
        onKeyDown: event => nudge(scope, id, event, ids, nudgeIds),
      },
      cell: {
        // the drop target is the whole card / tile — only the drag source is the grip
        onDragOver: event => over(scope, id, event),
        onDrop: event => dropOn(scope, id, event, ids),
        "data-dragging": drag && drag.scope === scope && drag.id === id ? "true" : undefined,
        "data-drop": target ? (target.after ? "after" : "before") : undefined,
      },
    };
  };
  return { props, drag, drop };
}

/** Tiles that play the entrance stagger (the rest render at once — 600 animations at once was the cost). */
const GRID_ANIMATED_TILES = 24;

const sameUpdate = (a, b) => a === b || (Boolean(a) && Boolean(b) && a.buildId === b.buildId && a.version === b.version);

/**
 * One tile, memoised: a selection change or a parent re-render must not redraw hundreds of tiles.
 * `handlers` is a stable dispatcher (GameGrid keeps it in a ref) so the memo holds.
 */
const HubTile = memo(
  function HubTile({ game, lead, enter, selected, update, handlers, variantWidth }) {
    const status = tileStatus(game);
    const played = playtimeLabel(game);
    return (
      <button
        type="button"
        className={"hub-tile pnl-tile" + (isRomGame(game) ? " is-rom" : "") + (selected ? " selected" : "")}
        style={{ "--i": enter == null ? 0 : enter }}
        data-game-id={game.id}
        data-testid={`pnl-tile-${game.id}`}
        data-enter={enter == null ? undefined : ""}
        aria-pressed={selected}
        onPointerDown={event => {
          if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          const appId = game.steamAppId || resolveAppId(game);
          if (appId) prefetchGameDetail(appId);
        }}
        onClick={event => handlers.click(event, game)}
        onContextMenu={event => handlers.menu(event, game)}
      >
        <span className="hub-tile-art">
          {game.cover ? (
            <img src={coverUrl(game, variantWidth)} alt="" loading={lead ? "eager" : "lazy"} decoding="async" />
          ) : (
            <span className="pnl-tile-letter">{game.name.slice(0, 1)}</span>
          )}
          {update ? (
            <span className="hub-update-badge" data-testid={`hub-update-${game.id}`} title={updateTitle(update)}>
              Update
            </span>
          ) : null}
          {game.installed === false ? (
            <span className="hub-owned-badge" data-testid={`hub-owned-${game.id}`}>
              Not installed
            </span>
          ) : null}
          <span className="hub-tile-go" aria-hidden="true">
            <ArrowUpRight size={13} />
          </span>
        </span>
        <span className="hub-tile-name">{game.name}</span>
        <span className="hub-tile-sub">{subLine(game)}</span>
        <span className="hub-tile-meta">
          {status.label ? (
            <>
              <span className="hub-tile-status" data-testid={`hub-tile-status-${game.id}`} title={status.full}>
                <i className="gd-statusdot hub-tile-dot" data-status={game.status} aria-hidden="true" />
                <span>{status.label}</span>
              </span>
              <i className="hub-tile-metasep" aria-hidden="true" />
            </>
          ) : null}
          <span
            className={"hub-tile-played" + (played ? "" : " is-empty")}
            data-testid={`hub-tile-played-${game.id}`}
            title={played ? `${played} played` : EMPTY_PLAYTIME}
          >
            <Clock size={11} aria-hidden="true" />
            <span>{played || EMPTY_PLAYTIME}</span>
          </span>
        </span>
      </button>
    );
  },
  (prev, next) =>
    prev.game === next.game &&
    prev.lead === next.lead &&
    prev.enter === next.enter &&
    prev.selected === next.selected &&
    sameUpdate(prev.update, next.update) &&
    prev.handlers === next.handlers &&
    prev.variantWidth === next.variantWidth
);

/** Column count + unused right space of a CSS grid (positions the full-width inline view). */
function useGridColumns(ref) {
  const [grid, setGrid] = useState({ cols: 1, extra: 0, track: 0, gap: 18 });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const template = style.gridTemplateColumns;
    const tracks = template && template !== "none" ? template.split(" ").filter(Boolean).map(value => parseFloat(value) || 0) : [];
    const count = Math.max(1, tracks.length);
    const gap = parseFloat(style.columnGap) || 0;
    const used = tracks.reduce((sum, value) => sum + value, 0) + gap * Math.max(0, tracks.length - 1);
    const extra = Math.max(0, Math.round(el.clientWidth - used));
    const track = tracks[0] || 0;
    setGrid(prev =>
      prev.cols === count && prev.extra === extra && prev.track === track && prev.gap === gap
        ? prev
        : { cols: count, extra, track, gap }
    );
  }, [ref]);
  useLayoutEffect(measure);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [measure]);
  return grid;
}

/** Grid wrapper that can slot a full-width inline panel directly below a chosen card's row. */
function HubGrid({ entries, inlineKey, inlineNode, className = "hub-grid", ...rest }) {
  const ref = useRef(null);
  const { cols, extra, track, gap } = useGridColumns(ref);
  const at = inlineNode && inlineKey ? entries.findIndex(entry => entry.key === inlineKey) : -1;
  const insertAfter = at >= 0 ? Math.min(entries.length - 1, Math.ceil((at + 1) / cols) * cols - 1) : -1;
  const offset = at >= 0 ? Math.round((at % cols) * (track + gap)) : 0;
  const placeCaret = useCallback(() => {
    const el = ref.current;
    if (!el || at < 0) return;
    const panel = el.querySelector(".hub-inline-view");
    if (!panel) return;
    const gridRect = el.getBoundingClientRect();
    const panelWidth = panel.offsetWidth;
    if (!panelWidth) return;
    const { marginLeft, caret } = inlineTrayPlacement({
      offset,
      panelWidth,
      gridWidth: gridRect.width,
      track,
    });
    panel.style.marginLeft = `${marginLeft}px`;
    panel.style.setProperty("--inline-caret", `${caret}px`);
  }, [at, offset, track]);
  useLayoutEffect(() => {
    placeCaret();
  }, [placeCaret, cols, extra, gap, inlineKey]);
  useEffect(() => {
    const el = ref.current;
    const panel = el && el.querySelector(".hub-inline-view");
    if (!panel || typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(placeCaret);
    observer.observe(panel);
    observer.observe(el);
    return () => observer.disconnect();
  }, [placeCaret, inlineKey]);
  const children = [];
  entries.forEach((entry, index) => {
    children.push(<Fragment key={entry.key}>{entry.node}</Fragment>);
    if (index === insertAfter) {
      children.push(<Fragment key="hub-inline-collection">{inlineNode}</Fragment>);
    }
  });
  return (
    <div
      ref={ref}
      className={className}
      style={{ "--hub-grid-extra": `${extra}px` }}
      {...rest}
    >
      {children}
    </div>
  );
}

/**
 * Windowed tile grid: only the rows around the viewport are rendered (the grid keeps its scroll
 * height with padding). 600+ tiles → ~40 nodes, so scrolling stays smooth on weak machines too.
 * Rows are uniform (auto-fill tracks), so the window is pure maths on the .hub-scroll scroller.
 */
function useTileWindow(gridRef, count, zoom, captionHeight = TILE_CAPTION_HEIGHT) {
  const [win, setWin] = useState({ start: 0, end: 0, padTop: 0, padBottom: 0 });
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const scroller = grid ? grid.closest(".hub-scroll") : null;
    if (!grid || !scroller) return undefined;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const style = getComputedStyle(grid);
      const colGap = parseFloat(style.columnGap) || 0;
      const rowGap = parseFloat(style.rowGap) || 0;
      const width = grid.clientWidth;
      const track = Math.min(width, Math.max(1, zoom * COVER_TILE_SCALE));
      const columns = tileColumns(width, track, colGap);
      // Row pitch from the CSS constants (art 2:3 + the caption block) — deterministic, so the
      // padding, the scroll height and the window maths can never disagree across re-measures.
      const pitch = track * 1.5 + captionHeight + rowGap;
      const gridTop = grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const next = tileWindow({
        count,
        columns,
        pitch,
        rowGap,
        gridTop,
        scrollTop: scroller.scrollTop,
        viewport: scroller.clientHeight,
      });
      setWin(prev =>
        prev.start === next.start && prev.end === next.end && prev.padTop === next.padTop && prev.padBottom === next.padBottom
          ? prev
          : next
      );
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    if (observer) {
      observer.observe(scroller);
      observer.observe(grid);
    }
    return () => {
      if (raf) cancelAnimationFrame(raf);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (observer) observer.disconnect();
    };
  }, [gridRef, count, zoom, captionHeight]);
  return win;
}

function GameGrid({ games, selection, onTileClick, onMenu, zoom, updates, dragFor, inline = false }) {
  const gridRef = useRef(null);
  const listIds = useMemo(() => games.map(game => game.id), [games]);
  const win = useTileWindow(gridRef, games.length, zoom, inline ? INLINE_TILE_CAPTION_HEIGHT : TILE_CAPTION_HEIGHT);
  // Pre-filtered cover width sized to the tile track + DPR (~1.4x browser downscale instead of 2–5x software bilinear).
  // Track DPR changes (moving window between 1x and 2x monitors or changing OS scaling) so variants stay sharp.
  const [dpr, setDpr] = useState(() => (typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1));
  useEffect(() => {
    const updateDpr = () => setDpr(window.devicePixelRatio || 1);
    const mql = window.matchMedia?.(`(resolution: ${dpr}dppx)`);
    window.addEventListener("resize", updateDpr);
    mql?.addEventListener?.("change", updateDpr);
    return () => {
      window.removeEventListener("resize", updateDpr);
      mql?.removeEventListener?.("change", updateDpr);
    };
  }, [dpr]);
  const variantWidth = useMemo(() => coverVariantWidth(zoom, dpr), [zoom, dpr]);
  // Stable tile dispatchers: read the latest props through a ref so the memoised tiles never re-render
  // just because the parent created fresh closures.
  const live = useRef({});
  live.current = { onTileClick, onMenu, listIds };
  const handlers = useMemo(
    () => ({
      click: (event, game) => live.current.onTileClick(event, game, live.current.listIds),
      menu: (event, game) => live.current.onMenu(event, game, live.current.listIds),
    }),
    []
  );
  return (
    <div
      className="hub-tiles"
      ref={gridRef}
      style={{ "--pnl-tile": `${zoom}px`, "--tile-scale": COVER_TILE_SCALE, "--tile-gap": `${COVER_TILE_GAP}px`, paddingTop: win.padTop, paddingBottom: win.padBottom }}
    >
      {games.slice(win.start, win.end).map((game, offset) => {
        const index = win.start + offset;
        const tile = (
          <HubTile
            key={game.id}
            game={game}
            lead={index === 0}
            enter={index < GRID_ANIMATED_TILES ? Math.min(index, 16) : null}
            selected={selection.has(game.id)}
            update={(updates && updates.get(game.id)) || null}
            variantWidth={variantWidth}
            handlers={handlers}
          />
        );
        const drag = dragFor ? dragFor(game, listIds) : null;
        // the reorder handle is a sibling of the tile (a button cannot nest inside a button), so
        // mouse drags on the tile itself keep driving marquee multi-select
        if (!drag) return tile;
        return (
          <div className="hub-tile-cell" key={game.id} {...drag.cell}>
            {tile}
            <button
              type="button"
              className="hub-tile-grip"
              data-testid={`hub-tile-grip-${game.id}`}
              aria-label={`Reorder ${game.name} — drag, or press ArrowLeft / ArrowRight`}
              {...drag.grip}
            >
              <GripVertical size={13} aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Chips({ items, activeKey, onPick }) {
  const rowRef = useRef(null);
  const [indicator, setIndicator] = useState(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || !items.length) return;
    let frame = 0;
    let last = "";
    const measure = () => {
      frame = 0;
      const active = row.querySelector(".hub-chip.on");
      if (!active) {
        last = "";
        setIndicator(null);
        return;
      }
      const next = { x: active.offsetLeft + 11, width: Math.max(0, active.offsetWidth - 22) };
      const key = `${next.x}:${next.width}`;
      if (key === last) return;
      last = key;
      setIndicator(next);
    };
    // the indicator is a child of the scroll container, so it scrolls with the chips — no scroll
    // listener needed; resize + active change are the only things that can move the underline
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(row);
    window.addEventListener("resize", schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [activeKey, items.length]);
  if (!items.length) return null;
  return (
    <div className="hub-chips" role="tablist" aria-label="Collections" ref={rowRef}>
      {/* one underline that glides between the active tab (transform only) */}
      {indicator ? (
        <span
          className="hub-chip-ind"
          aria-hidden="true"
          style={{ transform: `translateX(${indicator.x}px) scaleX(${indicator.width})` }}
        />
      ) : null}
      {items.map(item => (
        <button
          key={item.key}
          type="button"
          role="tab"
          aria-selected={item.key === activeKey}
          className={"hub-chip" + (item.key === activeKey ? " on" : "")}
          data-testid={`hub-chip-${item.key}`}
          onClick={() => onPick(item.view)}
        >
          {item.title}
        </button>
      ))}
    </div>
  );
}

const BACK_TO_TOP_OFFSET = 600;
const EMPTY_ROWS = { multiplayer: [], singleplayer: [], local: [], completed: [], abandoned: [] };

/**
 * The hub-home "All games" banner: one full-width backdrop from the installed games, crossfading
 * through them on a slow cadence (hover / focus holds it). Its own component so the cycle tick and
 * hover state never re-render the rest of the hub; the next backdrop is decoded ahead.
 */
function HomeHero({ shots = [], total, ownedTotal, bytes, onOpen, onExpand, expanded = false, paused = false }) {
  const [held, setHeld] = useState(false);
  const index = useArtCycle(shots.length, HOME_HERO_CYCLE_MS, shots[0] || "", held || paused);
  const nextShot = useMemo(() => (shots.length < 2 ? [] : [shots[(index + 1) % shots.length]]), [index, shots]);
  useArtWarm(paused ? [] : nextShot);
  return (
    <button
      type="button"
      className="hub-hero"
      data-testid="hub-hero"
      aria-expanded={expanded}
      aria-keyshortcuts={cardShortcuts()}
      onClick={onExpand}
      onKeyDown={cardKeyDown(onOpen)}
      onContextMenu={event => {
        if (!onOpen) return;
        event.preventDefault();
        event.stopPropagation();
        onOpen();
      }}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className="hub-hero-art" aria-hidden="true">
        <span className="hub-hero-art-in">
          <ArtCross src={shots[index] || ""} loading="eager" fetchPriority="high" />
        </span>
      </span>
      <span className="hub-hero-text">
        <span className="hub-hero-title">All games</span>
        <span className="hub-hero-sub">
          <b>{total}</b> installed
          {ownedTotal > total ? (
            <>
              {" · "}
              <b>{ownedTotal - total}</b> owned, not installed
            </>
          ) : null}
          {bytes ? (
            <>
              {" · "}
              <b>{bytes}</b> on disk
            </>
          ) : null}
        </span>
        <span className="hub-hero-go">
          {ownedTotal > total ? "Show installed" : "Show all games"}{" "}
          <ArrowRight size={13} aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

/** One play-style row on the hub home: Multiplayer, Singleplayer or Local — a heading and its cards. */
const PlayStyleSection = memo(function PlayStyleSection({
  id,
  title,
  hint,
  cards,
  onView,
  grip,
  sectionProps,
  newCounts,
  dragFor,
  gameOrder,
  hasSavedOrder,
  cycleMs,
  expandedKey,
  onToggleExpand,
  inlineNode,
  paused = false,
}) {
  if (!cards.length) return null;
  const entries = cards.map(item => {
    // the card wears the collection's own order: its first game fronts the artwork
    const saved = hasSavedOrder(item.key);
    const games = saved ? orderGames(item.games, gameOrder[item.key]) : item.games;
    return {
      key: item.key,
      node: (
        <BannerStack
          paused={paused}
          testId={`hub-col-${item.key}`}
          title={item.title}
          rules={namesOf(games)}
          games={games}
          keepOrder={saved}
          cycleMs={cycleMs}
          bytes={item.bytes}
          newCount={(newCounts && newCounts.get(item.key)) || 0}
          expanded={expandedKey === item.key}
          onExpand={() => onToggleExpand(item.key)}
          onOpen={() => onView({ kind: "collection", key: item.key })}
          drag={dragFor ? dragFor(item) : undefined}
        />
      ),
    };
  });
  return (
    <section className="hub-sec hub-sec-row" data-sec={id} {...sectionProps}>
      <div className="hub-sec-head">
        <h2>{title}</h2>
        <span>{hint}</span>
        {grip}
      </div>
      <HubGrid entries={entries} inlineKey={expandedKey} inlineNode={inlineNode} />
    </section>
  );
});

/** Collection / smart / search header: an ambient band tinted by the collection's own art, with a
 * small fan of its covers on the right that cycles through the collection. The back pill sits
 * above the band (hub-backrow). */
function CollectionHero({ art, games = [], icon, iconClass = "", title, meta, action, keepOrder = false, cycleMs = COLLECTION_CYCLE_MS, paused = false }) {
  const hasFan = games.some(game => game.cover);
  return (
    <div className={"hub-cv-hero" + (hasFan ? " has-fan" : "")}>
      {art ? <span className="hub-cv-aura" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" /> : null}
      {hasFan ? <ArtFan games={games} className="hub-cv-fan" intervalMs={cycleMs} keepOrder={keepOrder} held={paused} /> : null}
      <div className="hub-cv-inner">
        <div className="hub-cv-row">
          <span className={"hub-cv-icon" + (iconClass ? ` ${iconClass}` : "")}>{icon}</span>
          <div className="hub-cv-text">
            <h1 className="hub-cv-title" data-testid="hub-view-title">
              {title}
            </h1>
            <span className="hub-cv-meta">{meta}</span>
          </div>
          <span className="hub-cv-sp" />
          {action || null}
        </div>
      </div>
    </div>
  );
}

/**
 * Library → Games section: the Collections hub.
 * Home shows All games, Smart collections, then one row per play style: Multiplayer (its Casual /
 * Competitive cards), Singleplayer and Local (genre cards inside each), and Store collections as
 * brand banners; opening a card shows its games as cover tiles.
 */
export default function LibraryHub({
  hub,
  updates,
  smartViews,
  query,
  view,
  onView,
  selection,
  onTileClick,
  onMenu,
  zoom,
  hubZoom = HUB_ZOOM.fallback,
  onBlankClick,
  onSaveSmart,
  onDeleteSmart,
  storeFilter = "all",
  onStoreFilterChange,
  storeQuery = "",
  onStoreQueryChange,
  onScrollTop,
  restoreScrollTop = 0,
  restoreViewKey = null,
  restoring = false,
  onRestoreApplied,
  initialPeekKey = null,
  onPeekChange,
  suspended = false,
}) {
  const [modal, setModal] = useState(null);
  const [storeDialog, setStoreDialog] = useState(null);
  const [storeRev, setStoreRev] = useState(0);
  // fallback when the parent does not own the filter (PlayniteLibrary always does)
  const [localFilter, setLocalFilter] = useState("all");
  const activeStoreFilter = onStoreFilterChange ? storeFilter : localFilter;
  const [localStoreQuery, setLocalStoreQuery] = useState("");
  const activeStoreQuery = onStoreQueryChange ? storeQuery : localStoreQuery;
  const pickStoreQuery = next => (onStoreQueryChange ? onStoreQueryChange(next) : setLocalStoreQuery(next));
  const scrollRef = useRef(null);
  const lastScrollTopRef = useRef(0);
  const wasSuspendedRef = useRef(suspended);
  const lastSuspendedViewKeyRef = useRef("");
  const [showTop, setShowTop] = useState(false);
  const closeModal = useCallback(() => setModal(null), []);
  const closeStoreDialog = useCallback(() => setStoreDialog(null), []);
  const backToTop = () => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    scroller.focus({ preventScroll: true });
    scroller.scrollTo({ top: 0, behavior: reduceMotion() ? "auto" : "smooth" });
  };
  // custom stores can also be created/renamed/removed in the wizard or another window
  useEffect(() => {
    const sync = () => setStoreRev(rev => rev + 1);
    window.addEventListener(LIBRARY_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(LIBRARY_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const q = query.trim();
  const ql = q.toLowerCase();
  const viewKey = hubViewKey(query, view);
  // the view this hub instance mounted with — a restore only belongs to that view, never to a
  // later view change (e.g. a card clicked while the retry loop is still settling)
  const mountViewRef = useRef(viewKey);

  // a new view starts at the top — unless the user is coming back from a game detail, in which
  // case restoring/restoreScrollTop (set by the parent in the same commit that mounts this hub)
  // puts them back where they were. Mount-only contract: these props are read for the view the hub
  // mounted with; a later viewKey change is always treated as a fresh view. The windowed grid
  // settles over a few frames, so a single assignment can clamp to 0 → retry until it sticks.
  useEffect(() => {
    if (suspended) {
      if (!wasSuspendedRef.current) lastSuspendedViewKeyRef.current = viewKey;
      wasSuspendedRef.current = true;
      return undefined;
    }
    const scroller = scrollRef.current;
    const unhiding = wasSuspendedRef.current && lastSuspendedViewKeyRef.current === viewKey;
    wasSuspendedRef.current = false;
    const targetTop = unhiding ? lastScrollTopRef.current : (restoreScrollTop || 0);
    const isRestoreView = unhiding || (restoring && (restoreViewKey ? restoreViewKey === viewKey : viewKey === mountViewRef.current));
    let rafId = 0;
    let cancelled = false;
    // a user wheel/touch/key while the retry is still settling wins over the restore
    const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);
    const onKey = event => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (SCROLL_KEYS.has(event.key)) stop();
    };
    const detach = () => {
      if (!scroller) return;
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", onKey);
    };
    const stop = () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      detach();
      onRestoreApplied?.();
    };
    if (scroller) {
      scroller.scrollTop = isRestoreView ? targetTop : 0;
      if (isRestoreView && targetTop > 0) {
        scroller.addEventListener("wheel", stop, { passive: true, once: true });
        scroller.addEventListener("touchstart", stop, { passive: true, once: true });
        window.addEventListener("keydown", onKey);
        let tries = 0;
        const apply = () => {
          if (cancelled || scrollRef.current !== scroller) {
            onRestoreApplied?.();
            return;
          }
          scroller.scrollTop = targetTop;
          if (Math.abs(scroller.scrollTop - targetTop) > 2 && tries < 20) {
            tries += 1;
            rafId = requestAnimationFrame(apply);
            return;
          }
          // only clear the parent's pending offset once the restore stuck (or ran out of retries)
          if (!cancelled) {
            detach();
            onRestoreApplied?.();
          }
        };
        apply();
      } else {
        onRestoreApplied?.();
      }
    }
    setShowTop(false);
    // restoring after a detail keeps the store filter/query the user had (the offset belongs to it)
    if (!isRestoreView) {
      setLocalFilter("all");
      onStoreFilterChange?.("all");
      setLocalStoreQuery("");
      onStoreQueryChange?.("");
    }
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      detach();
      // a view change abandons the restore: drop the pending offset so the next view starts at the
      // top instead of inheriting the old hub position
      if (isRestoreView) onRestoreApplied?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, suspended]);

  // report the mounted view + offset even when nothing scrolled (offset 0 fires no scroll event)
  useEffect(() => {
    if (!suspended) onScrollTop?.(scrollRef.current ? scrollRef.current.scrollTop : 0, viewKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey, suspended]);

  const searchGames = ql ? filterGames(hub.games, ql).sort(byPlaytime) : null;
  const activeSmart = view && view.kind === "smart" ? smartViews.find(item => item.id === view.id) || null : null;
  // a custom store exists in the Store row the moment it is saved, even with zero games: hub.stores
  // only lists stores some game is already categorised under
  const stores = useMemo(() => {
    const knownStoreTitles = new Set((hub.stores || []).map(item => String(item.title).toLowerCase()));
    const emptyStores = listCustomStores()
      .filter(entry => !isFolderScanLabel(entry.label) && !knownStoreTitles.has(entry.label.toLowerCase()))
      .map(entry => ({ key: `store:${entry.label}`, title: entry.label, icon: "", games: [], bytes: 0 }));
    return [...(hub.stores || []), ...emptyStores];
  }, [hub.stores, storeRev]); // eslint-disable-line react-hooks/exhaustive-deps
  const collection =
    view && view.kind === "collection"
      ? collectionByKey(hub, view.key) || stores.find(item => item.key === view.key) || null
      : null;
  let viewMode = "home";
  if (ql) viewMode = "search";
  else if (view && view.kind === "smart") viewMode = "smart";
  else if (collection) viewMode = "collection";

  // A view whose smart collection or store disappeared (deleted elsewhere, renamed, data reload)
  // must return to the hub instead of rendering the home body with the Library header hidden.
  useEffect(() => {
    if (!view || ql) return;
    const valid = view.kind === "smart" ? Boolean(activeSmart) : Boolean(collection);
    if (!valid) onView(null);
  }, [view, ql, activeSmart, collection, onView]);

  const handleSave = async input => {
    const saved = await onSaveSmart(input);
    setModal(null);
    // Creating a new smart collection opens it; editing from a hub card stays on the hub.
    if (saved && saved.id && !input.id) openView({ kind: "smart", id: saved.id });
  };

  const handleDelete = async id => {
    await onDeleteSmart(id);
    setModal(null);
    if (view && view.kind === "smart" && view.id === id) onView(null);
  };

  // Ordering: hub cards (per row) and collection tiles (per view) share one drag / keyboard engine.
  // Left half of the target = before it, right half = after; ArrowLeft / ArrowRight nudge a focused
  // handle. Without a saved order everything keeps its default order (collections: most playtime
  // first from deriveHub).
  const [cardOrder, setCardOrder] = useState(readCardOrder);
  const cardReorder = useReorderDrag(cardOrder, setCardOrder, writeCardOrder);
  const cardDragProps = (row, key, cards) => {
    const { grip, cell } = cardReorder.props(row, key, cards.map(card => card.key));
    return { ...grip, ...cell };
  };
  const [gameOrder, setGameOrder] = useState(readCollectionOrder);
  // Collection artwork cycle (Settings → General → Collection artwork); 0 ms turns the rotation off.
  const [collectionCycle] = useSetting("mspCollectionCycle", true);
  const [collectionCycleSec] = useSetting("mspCollectionCycleSec", COLLECTION_CYCLE_DEFAULT_SEC);
  const collectionCycleMs =
    collectionCycle === false
      ? 0
      : Math.max(COLLECTION_CYCLE_MIN_SEC, Number(collectionCycleSec) || COLLECTION_CYCLE_DEFAULT_SEC) * 1000;
  const hasSavedOrder = useCallback(key => Array.isArray(gameOrder[key]) && gameOrder[key].length > 0, [gameOrder]);
  // Looking inside a collection (inline or full view) clears its own "N new" badge only.
  const markSeenForKey = key => {
    if (!key || key === "all") return;
    if (key.startsWith("smart:")) {
      const smart = smartViews.find(item => item.id === key.slice("smart:".length));
      if (smart) markCollectionSeen(key, smart.games.map(game => game.id));
    } else {
      const found = collectionByKey(hub, key);
      if (found) markCollectionSeen(key, found.games.map(game => game.id));
    }
  };
  // Left-click a collection card: expand its games inline under the row; right-click opens it.
  const [peekKey, setPeekKey] = useState(() => initialPeekKey || null);
  // a tray restored after closing a detail keeps its place — skip the auto-reveal for that key
  // (keyed, not a one-shot flag: StrictMode runs mount effects twice in development)
  const restoredPeekRef = useRef(initialPeekKey || null);
  const togglePeekRef = useRef(null);
  togglePeekRef.current = key => {
    const closing = peekKey === key;
    setPeekKey(closing ? null : key);
    if (!closing) markSeenForKey(key);
  };
  const togglePeekStable = useCallback(key => togglePeekRef.current(key), []);
  const togglePeek = togglePeekStable;
  useEffect(() => {
    onPeekChange?.(peekKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peekKey]);
  // Right-click target (collection card key -> the same view object the full page uses).
  let inlineTarget = null;
  if (peekKey && peekKey.startsWith("smart:")) {
    inlineTarget = { kind: "smart", id: peekKey.slice("smart:".length) };
  } else if (peekKey) {
    inlineTarget = { kind: "collection", key: peekKey };
  }
  const inlineSmart = inlineTarget && inlineTarget.kind === "smart"
    ? smartViews.find(item => item.id === inlineTarget.id) || null
    : null;
  const inlineKind = inlineTarget ? inlineTarget.kind : "";
  const inlineKey = inlineTarget ? inlineTarget.key : null;
  const inlineCollection = useMemo(
    () =>
      inlineKind === "collection"
        ? collectionByKey(hub, inlineKey) || stores.find(item => item.key === inlineKey) || null
        : null,
    [inlineKind, inlineKey, hub, stores]
  );
  const smartScope = activeSmart ? smartOrderScope(activeSmart.id) : "";
  const orderedSmartGames = useMemo(
    () => (activeSmart ? orderGames(activeSmart.games, gameOrder[smartScope]) : []),
    [activeSmart, gameOrder, smartScope]
  );
  const orderedCollectionGames = useMemo(
    () => (collection ? orderGames(collection.games, gameOrder[collection.key]) : []),
    [collection, gameOrder]
  );
  const inlineSmartScope = inlineSmart ? smartOrderScope(inlineSmart.id) : "";
  const orderedInlineSmart = useMemo(
    () => (inlineSmart ? orderGames(inlineSmart.games, gameOrder[inlineSmartScope]) : []),
    [inlineSmart, gameOrder, inlineSmartScope]
  );
  const orderedInlineCollection = useMemo(
    () => (inlineCollection ? orderGames(inlineCollection.games, gameOrder[inlineCollection.key]) : []),
    [inlineCollection, gameOrder]
  );
  // hub-home banner: installed games' backdrop art, one at a time, crossfading on a slow cadence
  const heroShots = useMemo(
    () =>
      hub.all.games
        .map(game => (game.background ? artworkUrl(game, "background") : game.cover ? artworkUrl(game, "cover") : ""))
        .filter(Boolean),
    [hub.all.games]
  );
  const tileReorder = useReorderDrag(gameOrder, setGameOrder, writeCollectionOrder);
  const tileDragProps = (scope, id, ids, nudgeIds) => tileReorder.props(scope, id, ids, nudgeIds);

  // Game-art cards cycle through their own games (newest first), so the front art is no longer
  // de-duplicated across the rows; store banners show logos, not art. A smart collection that
  // matches nothing stays reachable through the chips row but takes no card.
  // memoised: newCounts below depends on this object, and it must not change every render
  const rows = useMemo(() => {
    const base = hub.rows || EMPTY_ROWS;
    return {
      multiplayer: orderCards(base.multiplayer, cardOrder.multiplayer),
      singleplayer: orderCards(base.singleplayer, cardOrder.singleplayer),
      local: orderCards(base.local, cardOrder.local),
      completed: orderCards(base.completed || [], cardOrder.completed),
      abandoned: orderCards(base.abandoned || [], cardOrder.abandoned),
    };
  }, [hub.rows, cardOrder]);
  const smartCards = useMemo(
    () => orderCards(smartViews.filter(smart => smart.games.length > 0).map(smart => ({ ...smart, key: `smart:${smart.id}` })), cardOrder.smart),
    [smartViews, cardOrder.smart]
  );
  const orderedStores = useMemo(() => orderCards(stores, cardOrder.store), [stores, cardOrder.store]);
  const { multiplayer: multiCards, singleplayer: singleCards, local: localCards, completed: completedCards, abandoned: abandonedCards } = rows;
  // The spotlight only applies while hub-home is actually rendering the tray for a card that exists
  // in one of the rendered rows (empty smart collections are filtered out of smartCards).
  const inlineOpen =
    viewMode === "home" &&
    Boolean(peekKey) &&
    (peekKey === "all" ||
      smartCards.some(card => card.key === peekKey) ||
      orderedStores.some(item => item.key === peekKey) ||
      Object.values(rows).some(list => (list || []).some(card => card.key === peekKey)));

  // "N new" badges: games added/imported since the user last opened each collection
  const [newMarks, setNewMarks] = useState(() => readNewMarks());
  useEffect(() => {
    const sync = () => setNewMarks(readNewMarks());
    window.addEventListener(NEW_MARKS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(NEW_MARKS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const newCounts = useMemo(() => {
    const map = new Map();
    const put = (key, games) => map.set(key, newCountFor(key, (games || []).map(game => game.id), newMarks));
    for (const smart of smartViews) put(`smart:${smart.id}`, smart.games);
    for (const scope of ["multiplayer", "singleplayer", "local", "completed", "abandoned"]) for (const item of rows[scope] || []) put(item.key, item.games);
    for (const item of stores) put(item.key, item.games);
    return map;
  }, [smartViews, rows, stores, newMarks]);
  // Opening a collection clears its own badge only — the same game in another collection stays marked there.
  const openViewRef = useRef(null);
  openViewRef.current = next => {
    setPeekKey(null);
    if (next && next.kind === "collection") markSeenForKey(next.key);
    else if (next && next.kind === "smart" && next.id) markSeenForKey(`smart:${next.id}`);
    onView(next);
  };
  const openViewStable = useCallback(next => openViewRef.current(next), []);
  const openView = openViewStable;

  // hub row order: drag the grip in a row's heading (or press ArrowUp / ArrowDown on it) to reorder
  const [rowOrder, setRowOrder] = useState(readRowOrder);
  useEffect(() => {
    // this window: the write carried the new map — other windows: re-read what landed in storage
    const onCollectionOrder = event => setGameOrder(event && event.detail ? event.detail : readCollectionOrder());
    const onStorage = () => {
      setGameOrder(readCollectionOrder());
      setCardOrder(readCardOrder());
      setRowOrder(readRowOrder());
    };
    window.addEventListener(COLLECTION_ORDER_EVENT, onCollectionOrder);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(COLLECTION_ORDER_EVENT, onCollectionOrder);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const [dragRow, setDragRow] = useState(null);
  const [dropAt, setDropAt] = useState(null);
  const commitOrder = next => {
    setRowOrder(next);
    writeRowOrder(next);
  };
  const rowHasContent = id => {
    if (id === "smart") return true;
    if (id === "multiplayer") return multiCards.length > 0;
    if (id === "singleplayer") return singleCards.length > 0;
    if (id === "local") return localCards.length > 0;
    if (id === "completed") return completedCards.length > 0;
    if (id === "abandoned") return abandonedCards.length > 0;
    if (id === "store") return true; // the New store card keeps the row alive even with no stores yet
    return false;
  };
  const startRowDrag = (id, event) => {
    setDragRow(id);
    setDropAt(null);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      try {
        event.dataTransfer.setData("text/plain", id);
      } catch {
        // some drag sources refuse setData; the state still carries the row id
      }
    }
  };
  const overRow = (id, event) => {
    if (!dragRow || dragRow === id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    // Smart collections is pinned first, so its section only ever accepts a drop below it
    const after = id === PINNED_TOP_ROW || event.clientY > rect.top + rect.height / 2;
    setDropAt(prev => (prev && prev.id === id && prev.after === after ? prev : { id, after }));
  };
  const endRowDrag = () => {
    setDragRow(null);
    setDropAt(null);
  };
  const dropRow = (event, id) => {
    event.preventDefault();
    if (dragRow && dragRow !== id) {
      const rect = event.currentTarget.getBoundingClientRect();
      const after = id === PINNED_TOP_ROW || (dropAt && dropAt.id === id ? dropAt.after : event.clientY > rect.top + rect.height / 2);
      const next = moveRow(rowOrder, dragRow, id, after);
      if (next !== rowOrder) commitOrder(next);
    }
    endRowDrag();
  };
  const nudgeRow = (id, event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const visible = rowOrder.filter(rowHasContent);
    const at = visible.indexOf(id);
    const to = visible[at + (event.key === "ArrowUp" ? -1 : 1)];
    if (at < 0 || !to) return;
    const next = moveRow(rowOrder, id, to, event.key === "ArrowDown");
    if (next !== rowOrder) commitOrder(next);
  };
  const rowGrip = (id, title) =>
    id === "smart" ? null : (
      <button
      type="button"
      className="hub-row-grip"
      draggable
      data-testid={`hub-grip-${id}`}
      aria-label={`Reorder the ${title} row — drag, or press ArrowUp / ArrowDown`}
      title="Drag to reorder"
      onDragStart={event => startRowDrag(id, event)}
      onDragEnd={endRowDrag}
        onKeyDown={event => nudgeRow(id, event)}
      >
        <GripVertical size={15} aria-hidden="true" />
      </button>
    );
  // a drop lands above the target when the pointer is in its top half, below in its bottom half
  const rowDropProps = id => {
    const target = dropAt && dropAt.id === id ? dropAt : null;
    return {
      onDragOver: event => overRow(id, event),
      onDrop: event => dropRow(event, id),
      "data-dragging": dragRow === id ? "true" : undefined,
      "data-drop": target ? (target.after ? "after" : "before") : undefined,
    };
  };

  // Reference-stable callbacks and row headers so memoised PlayStyleSection rows bail out unless
  // their own row was expanded/collapsed inline (instead of re-rendering every row on each inline toggle).
  const inlineRowId = useMemo(() => {
    if (!peekKey || viewMode !== "home") return "";
    if (peekKey === "all") return "hero";
    if (smartCards.some(c => c.key === peekKey)) return "smart";
    if (orderedStores.some(item => item.key === peekKey)) return "store";
    for (const id of ["multiplayer", "singleplayer", "local", "completed", "abandoned"]) {
      if (rows[id].some(c => c.key === peekKey)) return id;
    }
    return "";
  }, [peekKey, viewMode, smartCards, orderedStores, rows]);

  const rowsLiveRef = useRef(rows);
  rowsLiveRef.current = rows;
  const cardReorderLiveRef = useRef(cardReorder);
  cardReorderLiveRef.current = cardReorder;
  const stableDragFor = useMemo(() => {
    const map = {};
    for (const id of ["multiplayer", "singleplayer", "local", "completed", "abandoned"]) {
      map[id] = item => {
        const cards = rowsLiveRef.current[id] || [];
        const { grip, cell } = cardReorderLiveRef.current.props(id, item.key, cards.map(c => c.key));
        return { ...grip, ...cell };
      };
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuild closures when card drag/drop state changes so memoised rows refresh drag handlers
  }, [cardReorder.drag, cardReorder.drop]);

  const rowHandlersLiveRef = useRef(null);
  rowHandlersLiveRef.current = { startRowDrag, endRowDrag, nudgeRow, overRow, dropRow };
  const rowGrips = useMemo(() => {
    const make = (id, title) => (
      <button
        type="button"
        className="hub-row-grip"
        draggable
        data-testid={`hub-grip-${id}`}
        aria-label={`Reorder the ${title} row — drag, or press ArrowUp / ArrowDown`}
        title="Drag to reorder"
        onDragStart={event => rowHandlersLiveRef.current.startRowDrag(id, event)}
        onDragEnd={event => rowHandlersLiveRef.current.endRowDrag(event)}
        onKeyDown={event => rowHandlersLiveRef.current.nudgeRow(id, event)}
      >
        <GripVertical size={15} aria-hidden="true" />
      </button>
    );
    return {
      multiplayer: make("multiplayer", "Multiplayer"),
      singleplayer: make("singleplayer", "Singleplayer"),
      local: make("local", "Local"),
      completed: make("completed", "Completed"),
      abandoned: make("abandoned", "Abandoned"),
    };
  }, []);
  const rowSectionProps = useMemo(() => {
    const make = id => ({
      onDragOver: event => rowHandlersLiveRef.current.overRow(id, event),
      onDrop: event => rowHandlersLiveRef.current.dropRow(event, id),
      "data-dragging": dragRow === id ? "true" : undefined,
      "data-drop": dropAt && dropAt.id === id ? (dropAt.after ? "after" : "before") : undefined,
    });
    return {
      multiplayer: make("multiplayer"),
      singleplayer: make("singleplayer"),
      local: make("local"),
      completed: make("completed"),
      abandoned: make("abandoned"),
    };
  }, [dragRow, dropAt]);

  const allChips = [{ key: "all", title: "All games", view: { kind: "collection", key: "all" } }];
  const smartChips = smartViews.map(smart => ({
    key: `smart:${smart.id}`,
    title: smart.name,
    view: { kind: "smart", id: smart.id },
  }));
  // the chips mirror the hub's rows, so a scoped genre card's own chip is the active one; a title
  // that exists in both the Singleplayer and the Local row gets its row appended ("Action · Local")
  const rowEntries = [
    ...rows.multiplayer.map(item => ({ item, scope: "" })),
    ...rows.singleplayer.map(item => ({ item, scope: "Singleplayer" })),
    ...rows.local.map(item => ({ item, scope: "Local" })),
    ...rows.completed.map(item => ({ item, scope: "" })),
    ...rows.abandoned.map(item => ({ item, scope: "" })),
  ];
  const titleCount = new Map();
  for (const { item } of rowEntries) titleCount.set(item.title, (titleCount.get(item.title) || 0) + 1);
  const rowChips = rowEntries.map(({ item, scope }) => ({
    key: item.key,
    title: scope && titleCount.get(item.title) > 1 ? `${item.title} · ${scope}` : item.title,
    view: { kind: "collection", key: item.key },
  }));
  // games with no play-style category at all live only in the global Uncategorised collection —
  // a row's own uncat card covers just its play style, so keep the global chip unless they cover all
  const scopedUncatIds = new Set(
    [...rows.singleplayer, ...rows.local]
      .filter(item => String(item.key).startsWith("uncat:"))
      .flatMap(item => item.games.map(game => game.id))
  );
  const looseChips = hub.uncategorised.games.some(game => !scopedUncatIds.has(game.id))
    ? [{ key: "uncat", title: UNCATEGORISED, view: { kind: "collection", key: "uncat" } }]
    : [];
  const storeChips = orderedStores.map(item => ({ key: item.key, title: item.title, view: { kind: "collection", key: item.key } }));

  const backButton = (
    <button type="button" className="hub-back" data-testid="hub-back" onClick={() => onView(null)}>
      <ChevronLeft size={15} aria-hidden="true" /> Collections
    </button>
  );

  /** The inside-collection view, shared by the full page and the right-click inline expansion. */
  const renderCollectionView = (targetView, { inline = false, orderedGames } = {}) => {
    if (inline) {
      const renderInlineGrid = (games, scope, emptyTestId, emptyText) => {
        const ids = games.map(game => game.id);
        return games.length ? (
          <GameGrid
            games={games}
            selection={selection}
            onTileClick={onTileClick}
            onMenu={onMenu}
            zoom={zoom}
            updates={updates}
            dragFor={(game, visibleIds) => tileDragProps(scope, game.id, ids, visibleIds)}
            inline
          />
        ) : (
          <p className="hub-none" data-testid={emptyTestId}>{emptyText}</p>
        );
      };
      if (targetView && targetView.kind === "smart") {
        if (!inlineSmart) {
          return <p className="hub-none" data-testid="hub-smart-missing">That smart collection no longer exists.</p>;
        }
        const games = orderedGames ?? orderGames(inlineSmart.games, gameOrder[inlineSmartScope]);
        return renderInlineGrid(games, inlineSmartScope, "hub-smart-empty", "No games in this collection yet.");
      }
      if (!inlineCollection) {
        return <p className="hub-none" data-testid="hub-collection-missing">That collection no longer exists.</p>;
      }
      const games = orderedGames ?? orderGames(inlineCollection.games, gameOrder[inlineCollection.key]);
      return renderInlineGrid(games, inlineCollection.key, "hub-collection-empty", "No games in this collection yet.");
    }
    const close = () => onView(null);
    const viewBack = backButton;
    if (targetView && targetView.kind === "smart") {
      const smartItem = smartViews.find(item => item.id === targetView.id) || null;
      if (!smartItem) {
        return (
          <div className="hub-view">
            <p className="hub-none" data-testid="hub-smart-missing">
              That smart collection no longer exists.{" "}
              <button type="button" className="btn btn-sm" onClick={close}>
                Back to collections
              </button>
            </p>
          </div>
        );
      }
      const scope = smartOrderScope(smartItem.id);
      const games = orderedGames ?? orderGames(smartItem.games, gameOrder[scope]);
      const smartBytes = formatBytes(smartItem.games.reduce((sum, game) => sum + (game.sizeBytes || 0), 0));
      return (
        <div className="hub-view">
          <div className="hub-backrow">{viewBack}</div>
          <CollectionHero
          paused={suspended}
            art={artOfList(games)}
            games={games}
            keepOrder={hasSavedOrder(scope)}
            cycleMs={collectionCycleMs}
            icon={<Sparkles size={20} aria-hidden="true" />}
            iconClass="is-smart"
            title={smartItem.name}
            meta={`${smartItem.games.length} game${smartItem.games.length === 1 ? "" : "s"}${smartBytes ? ` · ${smartBytes}` : ""}`}
            action={
              <button
                type="button"
                className="btn btn-sm hub-edit"
                data-testid="hub-edit-rules"
                onClick={() => setModal({ smart: smartItem })}
              >
                <Pencil size={13} aria-hidden="true" /> Edit rules
              </button>
            }
          />
          <Chips items={[...allChips, ...smartChips]} activeKey={`smart:${smartItem.id}`} onPick={openView} />
          <div className="hub-rulechips" data-testid="hub-rule-chips">
            <span className="hub-rulelabel">Rules</span>
            {smartItem.rules.map((rule, index) => {
              const connector = smartRuleJoinLabel(rule, index, smartItem.match);
              return (
                <span className="hub-rule" key={index}>
                  {connector ? <span className="hub-rule-join">{connector}</span> : null}
                  {connector ? " " : ""}
                  {smartRuleText(rule)}
                </span>
              );
            })}
          </div>
          {smartItem.games.length ? (
            <GameGrid
              games={games}
              selection={selection}
              onTileClick={onTileClick}
              onMenu={onMenu}
              zoom={zoom}
              updates={updates}
              dragFor={(game, ids) => tileDragProps(scope, game.id, ids)}
            />
          ) : (
            <p className="hub-none" data-testid="hub-smart-empty">
              No games match these rules yet. Edit the rules to widen it.
            </p>
          )}
        </div>
      );
    }
    const coll = targetView && targetView.kind === "collection"
      ? collectionByKey(hub, targetView.key) || stores.find(item => item.key === targetView.key) || null
      : null;
    if (!coll) {
      return (
        <div className="hub-view">
          <p className="hub-none">That collection no longer exists.</p>
        </div>
      );
    }
    const games = orderedGames ?? orderGames(coll.games, gameOrder[coll.key]);
    let icon;
    let iconClass = "";
    if (coll.key === "all") {
      icon = <LayoutGrid size={20} aria-hidden="true" />;
      iconClass = "is-neutral";
    } else if (String(coll.key).startsWith("uncat")) {
      icon = <Layers size={20} aria-hidden="true" />;
      iconClass = "is-neutral";
    } else if (coll.key.startsWith("store:")) {
      const { id: storeId, image: storeImage } = storeMarkOf(coll.title);
      icon = (
        <StoreLogo
          id={storeId}
          image={storeImage}
          size={22}
          className={"hub-cv-storelogo" + (storeImage ? " is-img" : "")}
        />
      );
      iconClass = "is-store";
    } else {
      icon = <CategoryIcon icon={coll.icon} size={20} />;
    }
    const isStore = coll.key.startsWith("store:");
    const customStore = isStore ? customStoreByLabel(coll.title) : null;
    const meta = isStore
      ? `${coll.installedCount || 0} installed · ${coll.games.length} owned`
      : `${coll.games.length} game${coll.games.length === 1 ? "" : "s"}${
          formatBytes(coll.bytes) ? ` · ${formatBytes(coll.bytes)}` : ""
        }`;
    const storeSearch = isStore ? activeStoreQuery.trim() : "";
    const storeGames = storeSearch ? filterGames(games, storeSearch) : games;
    const storeSearchEmpty = Boolean(storeSearch) && !storeGames.length;
    const storeInstalled = isStore ? storeGames.filter(game => game.installed !== false) : [];
    const storeOwned = isStore ? storeGames.filter(game => game.installed === false) : [];
    const collectionIds = games.map(game => game.id);
    const gridProps = {
      selection,
      onTileClick,
      onMenu,
      zoom,
      updates,
      // always reorder against the FULL collection order: the split store grids pass only their
      // own subset and saving that would drop the other group's saved order
      dragFor: (game, visibleIds) => tileDragProps(coll.key, game.id, collectionIds, visibleIds),
    };
    const pickStoreFilter = next => (onStoreFilterChange ? onStoreFilterChange(next) : setLocalFilter(next));
    let collectionBody;
    if (!games.length) {
      collectionBody = (
        <p className="hub-none" data-testid="hub-collection-empty">
          No games in this collection yet.
        </p>
      );
    } else if (isStore) {
      collectionBody = (
        <>
          <div className="hub-tools" data-testid="hub-store-tools">
            <label className="hub-store-search">
              <Search size={15} aria-hidden="true" />
              <input
                type="search"
                placeholder={`Search ${coll.title}…`}
                value={activeStoreQuery}
                onChange={event => pickStoreQuery(event.target.value)}
                data-testid="hub-store-search"
                aria-label={`Search ${coll.title}`}
              />
            </label>
            {storeSearch ? (
              <span className="hub-store-count" data-testid="hub-store-search-count">
                {storeGames.length} of {games.length}
              </span>
            ) : null}
            <div className="hub-seg" role="tablist" aria-label="Installed filter" data-testid="hub-store-filter">
              {[
                ["all", "All"],
                ["installed", "Installed"],
                ["notinstalled", "Not installed"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={activeStoreFilter === key}
                  className={"hub-seg-btn" + (activeStoreFilter === key ? " on" : "")}
                  data-testid={`hub-store-filter-${key}`}
                  onClick={() => pickStoreFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {(activeStoreFilter === "all" || activeStoreFilter === "installed") &&
            (storeInstalled.length ? (
              <>
                <div className="hub-group-head" data-testid="hub-group-installed">
                  <b>Installed</b>
                  <span>{storeInstalled.length}</span>
                </div>
                <GameGrid {...gridProps} games={storeInstalled} />
              </>
            ) : activeStoreFilter === "installed" && !storeSearchEmpty ? (
              <p className="hub-none" data-testid="hub-store-installed-empty">
                {storeSearch
                  ? `No installed ${coll.title} game matches “${storeSearch}”.`
                  : "No installed games from this store yet."}
              </p>
            ) : null)}
          {(activeStoreFilter === "all" || activeStoreFilter === "notinstalled") &&
            (storeOwned.length ? (
              <>
                <div className="hub-group-head" data-testid="hub-group-owned">
                  <b>Not installed</b>
                  <span>{storeOwned.length}</span>
                </div>
                <GameGrid {...gridProps} games={storeOwned} />
              </>
            ) : activeStoreFilter === "notinstalled" && !storeSearchEmpty ? (
              <p className="hub-none" data-testid="hub-store-owned-empty">
                {storeSearch
                  ? `No not-installed ${coll.title} game matches “${storeSearch}”.`
                  : "No owned games waiting to be installed."}
              </p>
            ) : null)}
          {storeSearchEmpty ? (
            <p className="hub-none" data-testid="hub-store-search-none">
              No {coll.title} game matches “{storeSearch}”.
            </p>
          ) : null}
        </>
      );
    } else {
      collectionBody = <GameGrid {...gridProps} games={games} />;
    }
    return (
      <div className="hub-view">
        <div className="hub-backrow">{viewBack}</div>
        <CollectionHero
          paused={suspended}
          art={artOfList(games)}
          games={games}
          keepOrder={hasSavedOrder(coll.key)}
          cycleMs={collectionCycleMs}
          icon={icon}
          iconClass={iconClass}
          title={coll.title}
          meta={meta}
          action={
            customStore ? (
              <button
                type="button"
                className="btn btn-sm hub-edit"
                data-testid="hub-edit-store"
                onClick={() => setStoreDialog({ store: customStore })}
              >
                <Pencil size={13} aria-hidden="true" /> Edit store
              </button>
            ) : undefined
          }
        />
        <Chips
          items={[...allChips, ...smartChips, ...rowChips, ...looseChips, ...storeChips]}
          activeKey={coll.key}
          onPick={openView}
        />
        {collectionBody}
      </div>
    );
  };

  const inlineTitle = inlineTarget && inlineTarget.kind === "smart" ? inlineSmart && inlineSmart.name : inlineCollection && inlineCollection.title;
  const inlineGames = inlineTarget
    ? (inlineTarget.kind === "smart" ? orderedInlineSmart : orderedInlineCollection)
    : [];
  const inlineTileWidth = (Number(zoom) || COVER_ZOOM.fallback) * COVER_TILE_SCALE;
  const inlineNaturalWidth = Math.max(1, inlineGames.length) * inlineTileWidth + Math.max(0, inlineGames.length - 1) * COVER_TILE_GAP;
  const inlineNode = inlineTarget ? (
    <div
      className="hub-inline-view"
      role="region"
      aria-label={inlineTitle ? `${inlineTitle} games` : "Collection games"}
      data-testid="hub-inline-view"
      style={{ "--inline-width": `min(var(--inline-max), calc(${inlineNaturalWidth}px + var(--inline-chrome)))` }}
    >
      <span className="hub-inline-beam" aria-hidden="true" />
      {renderCollectionView(inlineTarget, {
        inline: true,
        orderedGames: inlineTarget.kind === "smart" ? orderedInlineSmart : orderedInlineCollection,
      })}
    </div>
  ) : null;
  useEffect(() => {
    if (!inlineOpen || suspended) return undefined;
    document.body.classList.add("has-inline-view");
    return () => document.body.classList.remove("has-inline-view");
  }, [inlineOpen, suspended]);
  useEffect(() => {
    if (!peekKey) {
      restoredPeekRef.current = null;
      return undefined;
    }
    if (restoredPeekRef.current === peekKey) return undefined;
    // revealed a different tray → the restored key is no longer "just restored"
    restoredPeekRef.current = null;
    const raf = requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      const panel = scroller?.querySelector(".hub-inline-view");
      if (!scroller || !panel) return;
      const origin = panel.previousElementSibling || panel;
      const rect = panel.getBoundingClientRect();
      const originRect = origin.getBoundingClientRect();
      const bounds = scroller.getBoundingClientRect();
      if (rect.bottom > bounds.bottom || originRect.top < bounds.top) {
        origin.scrollIntoView({ block: "start", behavior: reduceMotion() ? "auto" : "smooth" });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [peekKey]);

  let testId = "hub";
  let body;

  if (viewMode === "search") {
    testId = "hub-search";
    body = (
      <div className="hub-view">
        <CollectionHero
          paused={suspended}
          art={artOfList(searchGames)}
          games={searchGames}
          icon={<Search size={20} aria-hidden="true" />}
          iconClass="is-neutral"
          title={`Results for “${q}”`}
          meta={`${searchGames.length} game${searchGames.length === 1 ? "" : "s"}`}
        />
        {searchGames.length ? (
          <GameGrid games={searchGames} selection={selection} onTileClick={onTileClick} onMenu={onMenu} zoom={zoom} updates={updates} />
        ) : (
          <p className="hub-none" data-testid="hub-search-none">
            No game matches “{q}”.
          </p>
        )}
      </div>
    );
  } else if (viewMode === "smart") {
    testId = "hub-smart-view";
    body = renderCollectionView(view, { orderedGames: orderedSmartGames });
  } else if (viewMode === "collection") {
    testId = "hub-collection";
    body = renderCollectionView(view, { orderedGames: orderedCollectionGames });
  } else {
    const total = hub.all.games.length;
    const ownedTotal = hub.games.length;
    const sectionById = {
      smart: (
        <section className="hub-sec" data-sec="smart" {...rowDropProps("smart")}>
          <div className="hub-sec-head">
            <h2>Smart collections</h2>
            {rowGrip("smart", "Smart collections")}
          </div>
          <HubGrid
            inlineKey={peekKey}
            inlineNode={inlineNode}
            entries={[
              ...smartCards.map(smart => {
                const saved = smart.key && hasSavedOrder(smart.key);
                const games = saved ? orderGames(smart.games, gameOrder[smart.key]) : smart.games;
                return {
                  key: smart.key,
                  node: (
                    <div className="hub-smart-item">
                      <BannerStack
                        paused={suspended}
                        testId={`hub-smart-${smart.id}`}
                        title={smart.name}
                        smart
                        rules={smart.rulesText}
                        games={games}
                        keepOrder={saved}
                        cycleMs={collectionCycleMs}
                        newCount={newCounts.get(`smart:${smart.id}`) || 0}
                        expanded={peekKey === smart.key}
                        onExpand={() => togglePeek(smart.key)}
                        onOpen={() => openView({ kind: "smart", id: smart.id })}
                        drag={cardDragProps("smart", smart.key, smartCards)}
                      />
                      <button
                        type="button"
                        className="hub-card-edit"
                        aria-label={`Edit ${smart.name} smart collection`}
                        data-testid={`hub-smart-edit-${smart.id}`}
                        onClick={() => setModal({ smart })}
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                    </div>
                  ),
                };
              }),
              {
                key: "__new-smart",
                node: (
                  <button type="button" className="bstk bstk-new" data-testid="hub-new-smart" onClick={() => setModal({ smart: null })}>
                    <span className="bstk-plus" aria-hidden="true">
                      <Plus size={17} />
                    </span>
                    <b>New smart collection</b>
                    <span className="bstk-newsub">Games that match your rules</span>
                  </button>
                ),
              },
            ]}
          />
        </section>
      ),
      multiplayer: (
        <PlayStyleSection
          id="multiplayer"
          title="Multiplayer"
          hint="Casual or competitive, set per game"
          cards={multiCards}
          onView={openViewStable}
          newCounts={newCounts}
          dragFor={stableDragFor.multiplayer}
          grip={rowGrips.multiplayer}
          sectionProps={rowSectionProps.multiplayer}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={inlineRowId === "multiplayer" ? peekKey : null}
          onToggleExpand={togglePeekStable}
          inlineNode={inlineRowId === "multiplayer" ? inlineNode : null}
          paused={suspended}
        />
      ),
      singleplayer: (
        <PlayStyleSection
          id="singleplayer"
          title="Singleplayer"
          hint="Grouped by genre"
          cards={singleCards}
          onView={openViewStable}
          newCounts={newCounts}
          dragFor={stableDragFor.singleplayer}
          grip={rowGrips.singleplayer}
          sectionProps={rowSectionProps.singleplayer}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={inlineRowId === "singleplayer" ? peekKey : null}
          onToggleExpand={togglePeekStable}
          inlineNode={inlineRowId === "singleplayer" ? inlineNode : null}
          paused={suspended}
        />
      ),
      local: (
        <PlayStyleSection
          id="local"
          title="Local"
          hint="Grouped by genre"
          cards={localCards}
          onView={openViewStable}
          newCounts={newCounts}
          dragFor={stableDragFor.local}
          grip={rowGrips.local}
          sectionProps={rowSectionProps.local}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={inlineRowId === "local" ? peekKey : null}
          onToggleExpand={togglePeekStable}
          inlineNode={inlineRowId === "local" ? inlineNode : null}
          paused={suspended}
        />
      ),
      completed: (
        <PlayStyleSection
          id="completed"
          title="Completed"
          hint="By year and quarter"
          cards={completedCards}
          onView={openViewStable}
          newCounts={newCounts}
          dragFor={stableDragFor.completed}
          grip={rowGrips.completed}
          sectionProps={rowSectionProps.completed}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={inlineRowId === "completed" ? peekKey : null}
          onToggleExpand={togglePeekStable}
          inlineNode={inlineRowId === "completed" ? inlineNode : null}
          paused={suspended}
        />
      ),
      abandoned: (
        <PlayStyleSection
          id="abandoned"
          title="Abandoned"
          hint="Games you set aside"
          cards={abandonedCards}
          onView={openViewStable}
          newCounts={newCounts}
          dragFor={stableDragFor.abandoned}
          grip={rowGrips.abandoned}
          sectionProps={rowSectionProps.abandoned}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={inlineRowId === "abandoned" ? peekKey : null}
          onToggleExpand={togglePeekStable}
          inlineNode={inlineRowId === "abandoned" ? inlineNode : null}
          paused={suspended}
        />
      ),
      store: (
        <section className="hub-sec" data-sec="store" {...rowDropProps("store")}>
            <div className="hub-sec-head">
              <h2>Store</h2>
              <span>Where the games came from</span>
              {rowGrip("store", "Store")}
            </div>
            <HubGrid
              inlineKey={peekKey}
              inlineNode={inlineNode}
              entries={[
                ...orderedStores.map(item => {
                  const custom = customStoreByLabel(item.title);
                  return {
                    key: item.key,
                    node: (
                      <div className="hub-store-item">
                        <StoreBanner
                          testId={`hub-col-${item.key}`}
                          title={item.title}
                          games={item.games}
                          bytes={item.bytes}
                          installedCount={item.installedCount}
                          newCount={newCounts.get(item.key) || 0}
                          expanded={peekKey === item.key}
                          onExpand={() => togglePeek(item.key)}
                          onOpen={() => openView({ kind: "collection", key: item.key })}
                          drag={cardDragProps("store", item.key, orderedStores)}
                        />
                        {custom && (
                          <button
                            type="button"
                            className="hub-card-edit"
                            aria-label={`Edit ${item.title} store`}
                            data-testid={`hub-store-edit-${item.key}`}
                            onClick={() => setStoreDialog({ store: custom })}
                          >
                            <Pencil size={13} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    ),
                  };
                }),
                {
                  key: "__new-store",
                  node: (
                    <button type="button" className="bstk bstk-new" data-testid="hub-new-store" onClick={() => setStoreDialog({ store: null })}>
                      <span className="bstk-plus" aria-hidden="true">
                        <Plus size={17} />
                      </span>
                      <b>New store</b>
                      <span className="bstk-newsub">Your own store, name and image</span>
                    </button>
                  ),
                },
              ]}
            />
          </section>
      ),
    };
    body = (
      <div className={"hub" + (inlineOpen ? " has-inline" : "")} style={{ "--hub-tile": `${hubZoom}px` }}>
        <div className="hub-hero-wrap">
          <HomeHero
            paused={suspended}
            shots={heroShots}
            total={total}
            ownedTotal={ownedTotal}
            bytes={formatBytes(hub.totalBytes)}
            expanded={peekKey === "all"}
            onOpen={() => openView({ kind: "collection", key: "all" })}
            onExpand={() => togglePeek("all")}
          />
          {peekKey === "all" ? inlineNode : null}
        </div>

        {rowOrder.map(id => (sectionById[id] ? <Fragment key={id}>{sectionById[id]}</Fragment> : null))}

        <div className="hub-footnote">
          <HardDrive size={13} aria-hidden="true" />
          <span>Disk sizes are measured from each game’s install folder.</span>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="hub-scroll"
      data-testid={testId}
      tabIndex={-1}
      onScroll={event => {
        if (suspended) return;
        const top = event.currentTarget.scrollTop;
        lastScrollTopRef.current = top;
        const next = top > BACK_TO_TOP_OFFSET && viewMode !== "home";
        setShowTop(prev => (prev === next ? prev : next));
        onScrollTop?.(top, viewKey);
      }}
      onClick={event => {
        if (event.target.closest(".hub-inline-view, button, a, input, select, textarea")) return;
        onBlankClick?.();
      }}
    >
      {body}
      {showTop && viewMode !== "home" ? (
        <button type="button" className="hub-top-btn" data-testid="hub-back-to-top" onClick={backToTop}>
          <ArrowUp size={15} aria-hidden="true" />
          Back to top
        </button>
      ) : null}
      <SmartCollectionModal
        open={Boolean(modal)}
        initial={modal ? modal.smart : null}
        hub={hub}
        onClose={closeModal}
        onSave={handleSave}
        onDelete={handleDelete}
      />
      <StoreEditor open={Boolean(storeDialog)} store={storeDialog ? storeDialog.store : null} onClose={closeStoreDialog} />
    </div>
  );
}
