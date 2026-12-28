import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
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
  X,
} from "lucide-react";
import { ArtCross, ArtFan, useArtCycle, useArtWarm } from "./ArtCycle.jsx";
import BannerStack from "./BannerStack.jsx";
import { COLLECTION_CYCLE_DEFAULT_SEC, COLLECTION_CYCLE_MIN_SEC, COLLECTION_CYCLE_MS, HOME_HERO_CYCLE_MS } from "./artCycle.mjs";
import { HUB_ZOOM } from "./libraryZoom.mjs";
import { useSetting } from "./useSetting.js";
import { TILE_CAPTION_HEIGHT, tileColumns, tileWindow } from "./tileWindow.mjs";
import StoreBanner from "./StoreBanner.jsx";
import { NEW_MARKS_EVENT, markCollectionSeen, newCountFor, readNewMarks } from "./newMarks.mjs";
import SmartCollectionModal from "./SmartCollectionModal.jsx";
import StoreEditor from "./StoreEditor.jsx";
import { customStoreByLabel, isFolderScanLabel, listCustomStores, storeMarkOf } from "./customStores.mjs";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import { CategoryIcon } from "./categoryIcons.jsx";
import { StoreLogo } from "./wizardIcons.jsx";
import { MODES } from "./categories.mjs";
import { COLLECTION_ORDER_EVENT, PINNED_TOP_ROW, moveRow, orderCards, orderGames, readCardOrder, readCollectionOrder, readRowOrder, smartOrderScope, writeCardOrder, writeCollectionOrder, writeRowOrder } from "./hubOrder.mjs";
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

const coverUrl = game => artworkUrl(game, "cover");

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
/** Shorter empty-playtime label for the narrow collection shelf cards. */
const EMPTY_PLAYTIME_COMPACT = "No playtime";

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
  return { props };
}

/** Tiles that play the entrance stagger (the rest render at once — 600 animations at once was the cost). */
const GRID_ANIMATED_TILES = 24;
/** Shared by the drawer's CSS grid-row transition and the unmount timer after close. */
const PEEK_REVEAL_MS = 340;
/** Rows rendered per page in a collection preview; more load as the list is scrolled. */
const PEEK_PAGE = 24;

const sameUpdate = (a, b) => a === b || (Boolean(a) && Boolean(b) && a.buildId === b.buildId && a.version === b.version);

/**
 * One tile, memoised: a selection change or a parent re-render must not redraw hundreds of tiles.
 * `handlers` is a stable dispatcher (GameGrid keeps it in a ref) so the memo holds.
 */
const HubTile = memo(
  function HubTile({ game, lead, enter, selected, update, handlers }) {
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
        onClick={event => handlers.click(event, game)}
        onContextMenu={event => handlers.menu(event, game)}
      >
        <span className="hub-tile-art">
          {game.cover ? (
            <img src={coverUrl(game)} alt="" loading={lead ? "eager" : "lazy"} decoding="async" />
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
    prev.handlers === next.handlers
);

/** Horizontal shelf inside a right-click preview attached directly under its collection card. */
function CollectionPeek({ title, games = [], onTileClick, onMenu, onClose }) {
  const noop = () => {};
  const [limit, setLimit] = useState(PEEK_PAGE);
  const [slider, setSlider] = useState({ left: 0, max: 0, visible: 0 });
  const [partialKey, setPartialKey] = useState("");
  const listRef = useRef(null);
  const trackRef = useRef(null);
  const rafRef = useRef(0);
  const dragCleanupRef = useRef(null);
  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (dragCleanupRef.current) dragCleanupRef.current();
  }, []);
  const ids = games.map(game => game.id);
  const shown = games.slice(0, limit);
  const syncSlider = el => {
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const visible = el.clientWidth;
    const left = Math.min(el.scrollLeft, max);
    setSlider(prev => (prev.left === left && prev.max === max && prev.visible === visible ? prev : { left, max, visible }));
    // Hide labels on cards clipped by either shelf edge so only a clean cover peeks in.
    const box = el.getBoundingClientRect();
    const from = box.left;
    const to = box.right;
    const cut = [];
    [...el.children].forEach((child, index) => {
      const rect = child.getBoundingClientRect();
      const clippedLeft = rect.left < from - 1;
      const clippedRight = rect.right > to + 1;
      if ((clippedLeft || clippedRight) && rect.right > from && rect.left < to) cut.push(index);
    });
    const nextKey = cut.join(",");
    setPartialKey(prev => (prev === nextKey ? prev : nextKey));
  };
  const partial = new Set(partialKey ? partialKey.split(",").map(Number) : []);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return undefined;
    syncSlider(el);
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(() => syncSlider(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [games, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  const onScroll = event => {
    const el = event.currentTarget;
    if (!rafRef.current) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = 0;
        syncSlider(el);
      });
    }
    if (limit < games.length && el.scrollLeft + el.clientWidth >= el.scrollWidth - 80) {
      setLimit(value => Math.min(games.length, value + PEEK_PAGE));
    }
  };
  const onKeyDown = event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const el = listRef.current;
    if (!el) return;
    event.preventDefault();
    el.scrollLeft += (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 330 : 110);
  };
  const onThumbDown = event => {
    event.preventDefault();
    event.stopPropagation();
    const list = listRef.current;
    const track = trackRef.current;
    if (!list || !track) return;
    const max = list.scrollWidth - list.clientWidth;
    if (max <= 0) return;
    const startX = event.clientX;
    const startLeft = list.scrollLeft;
    const usable = Math.max(1, track.clientWidth - event.currentTarget.getBoundingClientRect().width);
    const move = moveEvent => {
      list.scrollLeft = startLeft + ((moveEvent.clientX - startX) / usable) * max;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      dragCleanupRef.current = null;
    };
    if (dragCleanupRef.current) dragCleanupRef.current();
    dragCleanupRef.current = up;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };
  const onTrackDown = event => {
    if (event.target !== event.currentTarget) return;
    const list = listRef.current;
    if (!list) return;
    const max = list.scrollWidth - list.clientWidth;
    if (max <= 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    list.scrollLeft = fraction * max;
  };
  const atEnd = slider.max <= 1 || slider.left >= slider.max - 2;
  const thumbPct = slider.max > 0 ? Math.max(18, (slider.visible / (slider.visible + slider.max)) * 100) : 100;
  const thumbLeft = slider.max > 0 ? (slider.left / slider.max) * (100 - thumbPct) : 0;
  return (
    <div className="hub-peek" data-testid="hub-peek" role="region" aria-label={`${title} games`}>
      <div className="hub-peek-head">
        <span className="hub-peek-count">
          {games.length} game{games.length === 1 ? "" : "s"}
        </span>
        <button
          type="button"
          className="hub-peek-close"
          data-testid="hub-peek-close"
          aria-label="Close collection preview"
          onClick={onClose}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {games.length ? (
        <>
          <div className={"hub-peek-shelf" + (atEnd ? " is-end" : "")}>
            <div className="hub-peek-list" ref={listRef} onScroll={onScroll}>
              {shown.map((game, index) => {
                const played = playtimeLabel(game);
                const status = tileStatus(game);
                return (
                  <button
                    key={game.id}
                    type="button"
                    className={"hub-peek-game" + (partial.has(index) ? " is-partial" : "")}
                    data-testid={`peek-game-${game.id}`}
                    style={{ "--i": Math.min(index, 8) }}
                    title={game.name}
                    onClick={event => (onTileClick || noop)(event, game, ids)}
                    onContextMenu={event => (onMenu || noop)(event, game, ids)}
                  >
                    <span className="hub-peek-cover">
                      {game.cover ? (
                        <img src={coverUrl(game)} alt="" loading="lazy" decoding="async" />
                      ) : (
                        <span className="pnl-tile-letter">{game.name.slice(0, 1)}</span>
                      )}
                    </span>
                    <span className="hub-peek-info">
                      <span className="hub-peek-name">{game.name}</span>
                      <span className="hub-peek-meta">
                        {status.label ? (
                          <span className="hub-peek-status" data-testid={`peek-status-${game.id}`}>
                            <i className="gd-statusdot hub-peek-dot" data-status={game.status} aria-hidden="true" />
                            {status.label}
                          </span>
                        ) : null}
                        <span
                          className={"hub-peek-played" + (played ? "" : " is-empty")}
                          title={played ? `${played} played` : EMPTY_PLAYTIME_COMPACT}
                        >
                          <Clock size={10} aria-hidden="true" />
                          <span>{played || EMPTY_PLAYTIME_COMPACT}</span>
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          {slider.max > 1 ? (
            <div className="hub-peek-slider" data-testid="hub-peek-slider">
              <div
                className="hub-peek-track"
                ref={trackRef}
                role="scrollbar"
                aria-label="Scroll games"
                aria-orientation="horizontal"
                aria-valuemin={0}
                aria-valuemax={slider.max}
                aria-valuenow={slider.left}
                tabIndex={0}
                onPointerDown={onTrackDown}
                onKeyDown={onKeyDown}
              >
                <span
                  className="hub-peek-thumb"
                  style={{ width: `${thumbPct}%`, left: `${thumbLeft}%` }}
                  onPointerDown={onThumbDown}
                />
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <p className="hub-peek-empty">No games yet.</p>
      )}
    </div>
  );
}

/**
 * Accordion slot under a collection card: grid-template-rows 0fr ↔ 1fr grows/shrinks the row
 * smoothly (transitions-dev accordion pattern), keeping the last panel mounted for the close.
 */
function PeekSlot({ open, children }) {
  const [held, setHeld] = useState(false);
  const lastRef = useRef(null);
  const timerRef = useRef(null);
  useEffect(() => {
    clearTimeout(timerRef.current);
    if (open) {
      lastRef.current = children;
      setHeld(true);
      return undefined;
    }
    if (held) {
      timerRef.current = setTimeout(() => setHeld(false), PEEK_REVEAL_MS);
    }
    return () => clearTimeout(timerRef.current);
  }, [open, held, children]);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const body = open ? children : held ? lastRef.current : null;
  return (
    <div
      className="hub-peek-slot"
      style={{ "--peek-reveal": `${PEEK_REVEAL_MS}ms` }}
      data-open={open ? "true" : "false"}
      aria-hidden={open ? undefined : "true"}
      inert={open ? undefined : true}
    >
      <div className="hub-peek-clip">{body}</div>
    </div>
  );
}

/**
 * Windowed tile grid: only the rows around the viewport are rendered (the grid keeps its scroll
 * height with padding). 600+ tiles → ~40 nodes, so scrolling stays smooth on weak machines too.
 * Rows are uniform (auto-fill tracks), so the window is pure maths on the .hub-scroll scroller.
 */
function useTileWindow(gridRef, count, zoom) {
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
      const track = Math.min(width, Math.max(1, zoom * 1.25));
      const columns = tileColumns(width, track, colGap);
      // Row pitch from the CSS constants (art 2:3 + the caption block) — deterministic, so the
      // padding, the scroll height and the window maths can never disagree across re-measures.
      const pitch = track * 1.5 + TILE_CAPTION_HEIGHT + rowGap;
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
  }, [gridRef, count, zoom]);
  return win;
}

function GameGrid({ games, selection, onTileClick, onMenu, zoom, updates, dragFor }) {
  const gridRef = useRef(null);
  const listIds = useMemo(() => games.map(game => game.id), [games]);
  const win = useTileWindow(gridRef, games.length, zoom);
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
      style={{ "--pnl-tile": `${zoom}px`, paddingTop: win.padTop, paddingBottom: win.padBottom }}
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

const EMPTY_ROWS = { multiplayer: [], singleplayer: [], local: [], completed: [], abandoned: [] };

/**
 * The hub-home "All games" banner: one full-width backdrop from the installed games, crossfading
 * through them on a slow cadence (hover / focus holds it). Its own component so the cycle tick and
 * hover state never re-render the rest of the hub; the next backdrop is decoded ahead.
 */
function HomeHero({ shots = [], total, ownedTotal, bytes, onOpen, onContextMenu, expanded = false }) {
  const [held, setHeld] = useState(false);
  const index = useArtCycle(shots.length, HOME_HERO_CYCLE_MS, shots[0] || "", held);
  const nextShot = useMemo(() => (shots.length < 2 ? [] : [shots[(index + 1) % shots.length]]), [index, shots]);
  useArtWarm(nextShot);
  return (
    <button
      type="button"
      className="hub-hero"
      data-testid="hub-hero"
      aria-expanded={expanded}
      onClick={onOpen}
      onContextMenu={onContextMenu}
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
          {ownedTotal > total ? "View installed" : "View all titles"}{" "}
          <ArrowRight size={13} aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

/** One play-style row on the hub home: Multiplayer, Singleplayer or Local — a heading and its cards. */
function PlayStyleSection({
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
  renderPeek,
}) {
  if (!cards.length) return null;
  return (
    <section className="hub-sec hub-sec-row" data-sec={id} {...sectionProps}>
      <div className="hub-sec-head">
        <h2>{title}</h2>
        <span>{hint}</span>
        {grip}
      </div>
      <div className="hub-grid">
        {cards.map(item => {
          // the card wears the collection's own order: its first game fronts the artwork
          const saved = hasSavedOrder(item.key);
          const games = saved ? orderGames(item.games, gameOrder[item.key]) : item.games;
          const expanded = expandedKey === item.key;
          return (
            <div className="hub-col" key={item.key}>
              <BannerStack
                testId={`hub-col-${item.key}`}
                title={item.title}
                rules={namesOf(games)}
                games={games}
                keepOrder={saved}
                cycleMs={cycleMs}
                bytes={item.bytes}
                newCount={(newCounts && newCounts.get(item.key)) || 0}
                expanded={expanded}
                onExpand={() => onToggleExpand(item.key)}
                onOpen={() => onView({ kind: "collection", key: item.key })}
                drag={dragFor ? dragFor(item) : undefined}
              />
              <PeekSlot open={expanded}>
                {expanded ? renderPeek(item.key, item.title, games) : null}
              </PeekSlot>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** Collection / smart / search header: an ambient band tinted by the collection's own art, with a
 * small fan of its covers on the right that cycles through the collection. The back pill sits
 * above the band (hub-backrow). */
function CollectionHero({ art, games = [], icon, iconClass = "", title, meta, action, keepOrder = false, cycleMs = COLLECTION_CYCLE_MS }) {
  const hasFan = games.some(game => game.cover);
  return (
    <div className={"hub-cv-hero" + (hasFan ? " has-fan" : "")}>
      {art ? <span className="hub-cv-aura" style={{ backgroundImage: `url("${art}")` }} aria-hidden="true" /> : null}
      {hasFan ? <ArtFan games={games} className="hub-cv-fan" intervalMs={cycleMs} keepOrder={keepOrder} /> : null}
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
  const closeModal = useCallback(() => setModal(null), []);
  const closeStoreDialog = useCallback(() => setStoreDialog(null), []);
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
  const viewKey = ql ? `search:${ql}` : view ? `${view.kind}:${view.id || view.key}` : "hub";

  // a new view starts at the top — the hub may have been scrolled far down
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setLocalFilter("all");
    onStoreFilterChange?.("all");
    setLocalStoreQuery("");
    onStoreQueryChange?.("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewKey]);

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
    if (saved && saved.id) openView({ kind: "smart", id: saved.id });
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
  const arrange = (row, cards) => orderCards(cards, cardOrder[row]);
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
  const hasSavedOrder = key => Array.isArray(gameOrder[key]) && gameOrder[key].length > 0;
  const peekGames = (key, games) => (hasSavedOrder(key) ? orderGames(games, gameOrder[key]) : games);
  // Right-click a collection card: its games expand in a peek panel below the row; LMB still enters.
  const [peekKey, setPeekKey] = useState(null);
  const togglePeek = key => setPeekKey(prev => (prev === key ? null : key));
  const renderPeek = (key, title, games) => (
    <CollectionPeek
      key={key}
      title={title}
      games={games}
      onTileClick={onTileClick}
      onMenu={onMenu}
      onClose={() => setPeekKey(null)}
    />
  );
  useEffect(() => {
    const onKey = event => {
      if (event.key === "Escape") setPeekKey(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // hub-home banner: installed games' backdrop art, one at a time, crossfading on a slow cadence
  const heroShots = useMemo(
    () =>
      hub.all.games
        .map(game => (game.background ? artworkUrl(game, "background") : game.cover ? artworkUrl(game, "cover") : ""))
        .filter(Boolean),
    [hub.all.games]
  );
  // Ordered copies for the collection / smart views: memoised so the hero fan's decode-ahead memo
  // sees a stable array between renders.
  const smartScope = activeSmart ? smartOrderScope(activeSmart.id) : "";
  const smartGames = useMemo(
    () => (activeSmart ? orderGames(activeSmart.games, gameOrder[smartScope]) : []),
    [activeSmart, gameOrder, smartScope]
  );
  const collectionGames = useMemo(
    () => (collection ? orderGames(collection.games, gameOrder[collection.key]) : []),
    [collection, gameOrder]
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
  const smartCards = arrange(
    "smart",
    smartViews.filter(smart => smart.games.length > 0).map(smart => ({ ...smart, key: `smart:${smart.id}` }))
  );
  const orderedStores = arrange("store", stores);
  const { multiplayer: multiCards, singleplayer: singleCards, local: localCards, completed: completedCards, abandoned: abandonedCards } = rows;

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
  function openView(next) {
    setPeekKey(null);
    const clear = (key, games) => {
      if (key && Array.isArray(games)) markCollectionSeen(key, games.map(game => game.id));
    };
    if (next && next.kind === "collection" && next.key && next.key !== "all") {
      const found = collectionByKey(hub, next.key);
      if (found) clear(next.key, found.games);
    } else if (next && next.kind === "smart" && next.id) {
      const smart = smartViews.find(item => item.id === next.id);
      if (smart) clear(`smart:${smart.id}`, smart.games);
    }
    onView(next);
  }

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

  let testId = "hub";
  let body;

  if (ql) {
    testId = "hub-search";
    body = (
      <div className="hub-view">
        <CollectionHero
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
  } else if (view && view.kind === "smart") {
    testId = "hub-smart-view";
    if (!activeSmart) {
      body = (
        <div className="hub-view">
          <p className="hub-none" data-testid="hub-smart-missing">
            That smart collection no longer exists.{" "}
            <button type="button" className="btn btn-sm" onClick={() => onView(null)}>
              Back to collections
            </button>
          </p>
        </div>
      );
    } else {
      const smartBytes = formatBytes(activeSmart.games.reduce((sum, game) => sum + (game.sizeBytes || 0), 0));
      body = (
        <div className="hub-view">
          <div className="hub-backrow">{backButton}</div>
          <CollectionHero
            art={artOfList(smartGames)}
            games={smartGames}
            keepOrder={hasSavedOrder(smartScope)}
            cycleMs={collectionCycleMs}
            icon={<Sparkles size={20} aria-hidden="true" />}
            iconClass="is-smart"
            title={activeSmart.name}
            meta={`${activeSmart.games.length} game${activeSmart.games.length === 1 ? "" : "s"}${smartBytes ? ` · ${smartBytes}` : ""}`}
            action={
              <button
                type="button"
                className="btn btn-sm hub-edit"
                data-testid="hub-edit-rules"
                onClick={() => setModal({ smart: activeSmart })}
              >
                <Pencil size={13} aria-hidden="true" /> Edit rules
              </button>
            }
          />
          <Chips items={[...allChips, ...smartChips]} activeKey={`smart:${activeSmart.id}`} onPick={openView} />
          <div className="hub-rulechips" data-testid="hub-rule-chips">
            <span className="hub-rulelabel">Rules</span>
            {activeSmart.rules.map((rule, index) => {
              const connector = smartRuleJoinLabel(rule, index, activeSmart.match);
              return (
                <span className="hub-rule" key={index}>
                  {connector ? <span className="hub-rule-join">{connector}</span> : null}
                  {connector ? " " : ""}
                  {smartRuleText(rule)}
                </span>
              );
            })}
          </div>
          {activeSmart.games.length ? (
            <GameGrid
              games={smartGames}
              selection={selection}
              onTileClick={onTileClick}
              onMenu={onMenu}
              zoom={zoom}
              updates={updates}
              dragFor={(game, ids) => tileDragProps(smartScope, game.id, ids)}
            />
          ) : (
            <p className="hub-none" data-testid="hub-smart-empty">
              No games match these rules yet. Edit the rules to widen it.
            </p>
          )}
        </div>
      );
    }
  } else if (collection) {
    testId = "hub-collection";
    let icon;
    let iconClass = "";
    if (collection.key === "all") {
      icon = <LayoutGrid size={20} aria-hidden="true" />;
      iconClass = "is-neutral";
    } else if (String(collection.key).startsWith("uncat")) {
      icon = <Layers size={20} aria-hidden="true" />;
      iconClass = "is-neutral";
    } else if (collection.key.startsWith("store:")) {
      const { id: storeId, image: storeImage } = storeMarkOf(collection.title);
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
      icon = <CategoryIcon icon={collection.icon} size={20} />;
    }
    const isStore = collection.key.startsWith("store:");
    const meta = isStore
      ? `${collection.installedCount || 0} installed · ${collection.games.length} owned`
      : `${collection.games.length} game${collection.games.length === 1 ? "" : "s"}${
          formatBytes(collection.bytes) ? ` · ${formatBytes(collection.bytes)}` : ""
        }`;
    const storeSearch = isStore ? activeStoreQuery.trim() : "";
    const storeGames = storeSearch ? filterGames(collectionGames, storeSearch) : collectionGames;
    const storeSearchEmpty = Boolean(storeSearch) && !storeGames.length;
    const storeInstalled = isStore ? storeGames.filter(game => game.installed !== false) : [];
    const storeOwned = isStore ? storeGames.filter(game => game.installed === false) : [];
    const collectionIds = collectionGames.map(game => game.id);
    const gridProps = {
      selection,
      onTileClick,
      onMenu,
      zoom,
      updates,
      // always reorder against the FULL collection order: the split store grids pass only their
      // own subset and saving that would drop the other group's saved order
      dragFor: (game, visibleIds) => tileDragProps(collection.key, game.id, collectionIds, visibleIds),
    };
    const pickStoreFilter = next => (onStoreFilterChange ? onStoreFilterChange(next) : setLocalFilter(next));
    let collectionBody;
    if (!collectionGames.length) {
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
                placeholder={`Search ${collection.title}…`}
                value={activeStoreQuery}
                onChange={event => pickStoreQuery(event.target.value)}
                data-testid="hub-store-search"
                aria-label={`Search ${collection.title}`}
              />
            </label>
            {storeSearch ? (
              <span className="hub-store-count" data-testid="hub-store-search-count">
                {storeGames.length} of {collectionGames.length}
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
                  ? `No installed ${collection.title} game matches “${storeSearch}”.`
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
                  ? `No not-installed ${collection.title} game matches “${storeSearch}”.`
                  : "No owned games waiting to be installed."}
              </p>
            ) : null)}
          {storeSearchEmpty ? (
            <p className="hub-none" data-testid="hub-store-search-none">
              No {collection.title} game matches “{storeSearch}”.
            </p>
          ) : null}
        </>
      );
    } else {
      collectionBody = (
        <GameGrid {...gridProps} games={collectionGames} />
      );
    }
    body = (
      <div className="hub-view">
        <div className="hub-backrow">{backButton}</div>
        <CollectionHero
          art={artOfList(collectionGames)}
          games={collectionGames}
          keepOrder={hasSavedOrder(collection.key)}
          cycleMs={collectionCycleMs}
          icon={icon}
          iconClass={iconClass}
          title={collection.title}
          meta={meta}
        />
        <Chips
            items={[...allChips, ...smartChips, ...rowChips, ...looseChips, ...storeChips]}
            activeKey={collection.key}
            onPick={openView}
          />
        {collectionBody}
      </div>
    );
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
          <div className="hub-grid">
            {smartCards.map(smart => {
              const saved = smart.key && hasSavedOrder(smart.key);
              const games = saved ? orderGames(smart.games, gameOrder[smart.key]) : smart.games;
              const expanded = peekKey === smart.key;
              return (
                <div className="hub-col" key={smart.key}>
                  <BannerStack
                    testId={`hub-smart-${smart.id}`}
                    title={smart.name}
                    smart
                    rules={smart.rulesText}
                    games={games}
                    keepOrder={saved}
                    cycleMs={collectionCycleMs}
                    newCount={newCounts.get(`smart:${smart.id}`) || 0}
                    expanded={expanded}
                    onExpand={() => togglePeek(smart.key)}
                    onOpen={() => openView({ kind: "smart", id: smart.id })}
                    drag={cardDragProps("smart", smart.key, smartCards)}
                  />
                  <PeekSlot open={expanded}>
                    {expanded ? renderPeek(smart.key, smart.name, games) : null}
                  </PeekSlot>
                </div>
              );
            })}
            <button type="button" className="bstk bstk-new" data-testid="hub-new-smart" onClick={() => setModal({ smart: null })}>
              <span className="bstk-plus" aria-hidden="true">
                <Plus size={17} />
              </span>
              <b>New smart collection</b>
              <span className="bstk-newsub">Games that match your rules</span>
            </button>
          </div>
        </section>
      ),
      multiplayer: (
        <PlayStyleSection
          id="multiplayer"
          title="Multiplayer"
          hint="Casual or competitive, set per game"
          cards={multiCards}
          onView={openView}
          newCounts={newCounts}
          dragFor={item => cardDragProps("multiplayer", item.key, multiCards)}
          grip={rowGrip("multiplayer", "Multiplayer")}
          sectionProps={rowDropProps("multiplayer")}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={peekKey}
          onToggleExpand={togglePeek}
          renderPeek={renderPeek}
        />
      ),
      singleplayer: (
        <PlayStyleSection
          id="singleplayer"
          title="Singleplayer"
          hint="Grouped by genre"
          cards={singleCards}
          onView={openView}
          newCounts={newCounts}
          dragFor={item => cardDragProps("singleplayer", item.key, singleCards)}
          grip={rowGrip("singleplayer", "Singleplayer")}
          sectionProps={rowDropProps("singleplayer")}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={peekKey}
          onToggleExpand={togglePeek}
          renderPeek={renderPeek}
        />
      ),
      local: (
        <PlayStyleSection
          id="local"
          title="Local"
          hint="Grouped by genre"
          cards={localCards}
          onView={openView}
          newCounts={newCounts}
          dragFor={item => cardDragProps("local", item.key, localCards)}
          grip={rowGrip("local", "Local")}
          sectionProps={rowDropProps("local")}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={peekKey}
          onToggleExpand={togglePeek}
          renderPeek={renderPeek}
        />
      ),
      completed: (
        <PlayStyleSection
          id="completed"
          title="Completed"
          hint="By year and quarter"
          cards={completedCards}
          onView={openView}
          newCounts={newCounts}
          dragFor={item => cardDragProps("completed", item.key, completedCards)}
          grip={rowGrip("completed", "Completed")}
          sectionProps={rowDropProps("completed")}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={peekKey}
          onToggleExpand={togglePeek}
          renderPeek={renderPeek}
        />
      ),
      abandoned: (
        <PlayStyleSection
          id="abandoned"
          title="Abandoned"
          hint="Games you set aside"
          cards={abandonedCards}
          onView={openView}
          newCounts={newCounts}
          dragFor={item => cardDragProps("abandoned", item.key, abandonedCards)}
          grip={rowGrip("abandoned", "Abandoned")}
          sectionProps={rowDropProps("abandoned")}
          gameOrder={gameOrder}
          hasSavedOrder={hasSavedOrder}
          cycleMs={collectionCycleMs}
          expandedKey={peekKey}
          onToggleExpand={togglePeek}
          renderPeek={renderPeek}
        />
      ),
      store: (
        <section className="hub-sec" data-sec="store" {...rowDropProps("store")}>
            <div className="hub-sec-head">
              <h2>Store</h2>
              <span>Where the games came from</span>
              {rowGrip("store", "Store")}
            </div>
            <div className="hub-grid">
              {orderedStores.map(item => {
                const custom = customStoreByLabel(item.title);
                const expanded = peekKey === item.key;
                return (
                  <div className="hub-store-item hub-col" key={item.key}>
                    <StoreBanner
                      testId={`hub-col-${item.key}`}
                      title={item.title}
                      games={item.games}
                      bytes={item.bytes}
                      installedCount={item.installedCount}
                      newCount={newCounts.get(item.key) || 0}
                      expanded={expanded}
                      onExpand={() => togglePeek(item.key)}
                      onOpen={() => openView({ kind: "collection", key: item.key })}
                      drag={cardDragProps("store", item.key, orderedStores)}
                    />
                    {custom && (
                      <button
                        type="button"
                        className="hub-store-edit"
                        aria-label={`Edit ${item.title} store`}
                        data-testid={`hub-store-edit-${item.key}`}
                        onClick={() => setStoreDialog({ store: custom })}
                      >
                        <Pencil size={13} aria-hidden="true" />
                      </button>
                    )}
                    <PeekSlot open={expanded}>
                      {expanded ? renderPeek(item.key, item.title, peekGames(item.key, item.games)) : null}
                    </PeekSlot>
                  </div>
                );
              })}
              <button type="button" className="bstk bstk-new" data-testid="hub-new-store" onClick={() => setStoreDialog({ store: null })}>
                <span className="bstk-plus" aria-hidden="true">
                  <Plus size={17} />
                </span>
                <b>New store</b>
                <span className="bstk-newsub">Your own store, name and image</span>
              </button>
            </div>
          </section>
      ),
    };
    body = (
      <div className="hub" style={{ "--hub-tile": `${hubZoom}px` }}>
        <div className="hub-hero-wrap">
          <HomeHero
            shots={heroShots}
            total={total}
            ownedTotal={ownedTotal}
            bytes={formatBytes(hub.totalBytes)}
            expanded={peekKey === "all"}
            onOpen={() => openView({ kind: "collection", key: "all" })}
            onContextMenu={event => {
              event.preventDefault();
              event.stopPropagation();
              togglePeek("all");
            }}
          />
          <PeekSlot open={peekKey === "all"}>
            {peekKey === "all" ? renderPeek("all", hub.all.title, peekGames("all", hub.all.games)) : null}
          </PeekSlot>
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
      onClick={event => {
        if (event.target.closest(".hub-peek, button, a, input, select, textarea")) return;
        setPeekKey(null);
        onBlankClick?.();
      }}
    >
      {body}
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
