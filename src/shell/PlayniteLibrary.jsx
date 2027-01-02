import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Circle, CircleSlash, LayoutGrid, Pause, Pin, Plus, RefreshCw, Search, Trophy, X } from "lucide-react";
import { useSetting } from "./useSetting.js";
import {
  getLibraryNotice,
  LIBRARY_CHANGED_EVENT,
  LIBRARY_NOTICE_EVENT,
  refreshLibrary,
  setLibraryNotice,
} from "./launchers.mjs";
import {
  QUARTER_LABELS,
  completionYearOptions,
  currentPeriod,
  recentQuarters,
  statusChoices as statusNamesFor,
  statusSlug,
} from "./statuses.mjs";
import { cleanError } from "./GameForm.jsx";
import { beginActivity } from "./integration.mjs";
import PlayniteDetail from "./PlayniteDetail.jsx";
import AddGameWizard from "./AddGameWizard.jsx";
import { EmulationPage } from "./Emulation.jsx";
import RecompImport from "./RecompImport.jsx";
import { filterLayers } from "./layers.mjs";
import Select from "./Select.jsx";
import { YearPicker } from "./YearPicker.jsx";
import LibraryHub from "./LibraryHub.jsx";
import { COVER_ZOOM, HUB_ZOOM, RECOMP_ZOOM, clampZoom } from "./libraryZoom.mjs";
import { COLLECTION_ORDER_EVENT, hubViewKey, orderGames, readCollectionOrder, smartOrderScope } from "./hubOrder.mjs";
import { artworkUrl, byPlaytime, collectionByKey, deriveHub, filterGames, normalizeSmartMatch, smartGames, smartPool, smartRulesText } from "./smartCollections.mjs";
import { customStoreKeyExists, listCustomStores, storeCategoryFor } from "./customStores.mjs";
import { STORES, isStoreCategory, storeCategory } from "./categories.mjs";
import { isFormTarget } from "../utils/dom.js";
import { nextGridIndex, rangeIds, rectFromPoints, tilesInMarquee } from "./gameSelection.mjs";
import { markNewGames } from "./newMarks.mjs";
import { getBuilds } from "./discoverApi.mjs";
import { compareBuilds } from "./gameDetail.mjs";

const SECTIONS = [
  { id: "games", label: "Games", to: "/library", placeholder: "Search games…" },
  { id: "emulation", label: "Emulation", to: "/library/emulation", placeholder: "Search consoles…" },
  { id: "recomp", label: "Recomps", to: "/library/recomp", placeholder: "Search recomp games…" },
  { id: "layers", label: "Translation layers", to: "/library/layers", placeholder: "Search translation layers…" },
];

const api = () => window.electron?.msp?.library;

/** Comma-separated tag text → deduped trimmed tag list (max 20 per bulk action). */
function parseBulkTags(text) {
  return [...new Set(String(text || "").split(",").map(part => part.trim()).filter(Boolean))].slice(0, 20);
}

/** Monochrome glyph per canonical status; custom statuses fall back to the hollow circle. */
const STATUS_ICONS = new Map([
  ["Plan to Play", Pin],
  ["On Hold", Pause],
  ["Completed", Trophy],
  ["Abandoned", CircleSlash],
]);

/** Slightly longer than the .pnl-refresh spin animation (.6s) in shell.css. */
const REFRESH_SPIN_MS = 640;

const DRAG_IGNORE_SELECTOR =
  "input, textarea, select, a, .pnl-head, .pnl-foot, .pnl-bulk, .pnl-ctx, .pnl-tip, .modal-backdrop, .hub-sec-head, .hub-chips, .hub-backrow, .hub-cv-hero, .hub-hero, .bstk, .hub-tile-grip";

// Clicks inside portalled overlays bubble through React to .pnl-split even though their DOM target
// is outside .pnd; keep them from clearing the selected game (which closes the detail pane).
const SPLIT_CLICK_GUARD =
  "button, a, input, select, textarea, .pnd, .msp-select-menu, .modal-backdrop, .artp-lb, .gd-lightbox, .gd-sheet-layer, .gd-menu";

function collectTileRects() {
  return [...document.querySelectorAll(".pnl-tile[data-game-id]")].map(node => {
    const rect = node.getBoundingClientRect();
    return { id: node.dataset.gameId, left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  });
}

/**
 * Library page. The Games section is the Collections hub (hero + smart collections + play-style and
 * store banner stacks); opening a collection shows its games as cover tiles and a tile click opens
 * the detail page full-width. Recomps keeps the tree-less split list. Selection: plain click opens
 * the detail; Ctrl/⌘+click toggles, Shift+click selects a range, drag a marquee over tiles to
 * highlight several, arrow keys move the highlight (Shift+arrows extend), Enter opens details,
 * Del deletes (press again to confirm), Ctrl+A selects every game shown, Esc backs out. With 2+
 * games selected a bulk bar edits or deletes them together.
 */
export default function PlayniteLibraryPage({ section = "games" } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [smart, setSmart] = useState([]);
  const [view, setView] = useState(null);
  // Store views split Installed / Not installed; the filter lives here so selection + keyboard
  // actions only ever touch what is on screen.
  const [storeFilter, setStoreFilter] = useState("all");
  // Store-scoped search: like the filter it lives here so selection / keyboard only touch what is shown.
  const [storeQuery, setStoreQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const hubScrollRef = useRef({ top: 0, section: "" });
  const homeHubScrollRef = useRef(0); // last scroll offset of the non-search hub home (survives opening a Store/Collection)
  const [pendingRestore, setPendingRestore] = useState(null); // null = none, number (incl. 0) = offset
  const [restoreViewKey, setRestoreViewKey] = useState(null); // optional explicit target key (in-place hub view Back)
  const peekRef = useRef(null);
  // Remember how far down the hub was scrolled (LibraryHub reports its .hub-scroll offset + view)
  // and which inline tray was open, so closing a detail returns the user exactly where they were.
  // Close handlers call queueReturnRestore() before clearing selectedId; pending stays until
  // LibraryHub actually mounts (it may be waiting on data/refresh) and reports back applied.
  const queueReturnRestore = () => {
    const viewKey = hubViewKey(query, view);
    const saved = hubScrollRef.current;
    setRestoreViewKey(null);
    setPendingRestore(section === "games" && saved.section === section && saved.viewKey === viewKey ? saved.top : null);
  };
  // Back from a Store/Collection/smart full view to hub home restores where hub home was scrolled
  // (LibraryHub stays mounted here, so it needs an explicit target viewKey for the restore).
  const handleHubViewChange = next => {
    const backToHome = !next && Boolean(view) && !query.trim();
    setPendingRestore(backToHome ? homeHubScrollRef.current : null);
    setRestoreViewKey(backToHome ? "hub" : null);
    setView(next);
  };
  const restoring = pendingRestore !== null;
  const restoreScrollTop = pendingRestore || 0;
  useEffect(() => {
    if (selectedId) setPendingRestore(null);
  }, [selectedId]);
  const prevSectionRef = useRef(section);
  useEffect(() => {
    if (prevSectionRef.current === section) return; // mount: keep the viewKey LibraryHub just reported
    prevSectionRef.current = section;
    setPendingRestore(null);
    setRestoreViewKey(null);
    // a section entered fresh is at the top; old offsets must not leak into its detail returns
    hubScrollRef.current = { top: 0, section };
  }, [section]);
  const [selection, setSelection] = useState(() => new Set());
  const [anchorId, setAnchorId] = useState("");
  const [focusMode, setFocusMode] = useState(false);
  const [tip, setTip] = useState(null);
  const [query, setQuery] = useState("");
  const [zoom, setZoom] = useSetting("mspLibraryZoom", COVER_ZOOM.fallback);
  const [hubZoom, setHubZoom] = useSetting("mspLibraryHubZoom", HUB_ZOOM.fallback);
  const [reloadKey, setReloadKey] = useState(0);
  const [adding, setAdding] = useState(false);
  const [statuses, setStatuses] = useState(null);
  const [bulkStatus, setBulkStatus] = useState("");
  const [bulkMoreOpen, setBulkMoreOpen] = useState(false);
  const [bulkStore, setBulkStore] = useState("");
  const [bulkTagText, setBulkTagText] = useState("");
  const [bulkPlatform, setBulkPlatform] = useState("");
  const [bulkCategoryText, setBulkCategoryText] = useState("");
  const [bulkLookups, setBulkLookups] = useState(null);
  const [bulkNotice, setBulkNotice] = useState("");
  const [bulkError, setBulkError] = useState("");
  const bulkRoRef = useRef(null);
  const bulkMoreBtnRef = useRef(null);
  const bulkPanelRef = useRef(null);
  const [bulkPeriod, setBulkPeriod] = useState(currentPeriod);
  const [ctxPeriod, setCtxPeriod] = useState(currentPeriod);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const selectionRef = useRef(selection);
  const dragRef = useRef(null);
  const deleteBusyRef = useRef(false);
  const deleteGamesByIdRef = useRef(null);
  const [recomps, setRecomps] = useState(null);
  const [recompOpen, setRecompOpen] = useState(false);
  const [menu, setMenu] = useState(null);
  const [builds, setBuilds] = useState({});
  const [editRequest, setEditRequest] = useState(null);
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);
  useEffect(() => {
    setPendingDelete(null);
  }, [selection]);
  useEffect(() => () => dragRef.current?.controller?.abort(), []);
  // the edit request is a one-shot token: null it when the detail closes too
  useEffect(() => {
    if (!selectedId) setEditRequest(null);
  }, [selectedId]);
  const [spin, setSpin] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState("");
  const [refreshNotice, setRefreshNotice] = useState(() => getLibraryNotice());
  const refreshingRef = useRef(false);
  const refreshAbortRef = useRef(null);
  useEffect(() => {
    setRefreshError("");
  }, [section, selectedId]);
  // Switch between Games / Emulation / Recomps / Translation layers without remounting (the shared
  // search query must survive): drop any open detail, selection or collection view from the previous
  // section BEFORE the new section commits, so the old detail never renders (or fires IPC) inside it.
  const [prevSection, setPrevSection] = useState(section);
  if (prevSection !== section) {
    setPrevSection(section);
    setView(null);
    setSelectedId("");
    setSelection(new Set());
    setAnchorId("");
    setFocusMode(false);
    setMenu(null);
    setTip(null);
    setStoreFilter("all");
    setStoreQuery("");
  }
  useEffect(() => {
    peekRef.current = null;
  }, [section]);
  useEffect(() => () => refreshAbortRef.current?.abort(), []);
  useEffect(() => {
    setRefreshNotice(getLibraryNotice());
    const onNotice = event => setRefreshNotice((event && event.detail && event.detail.message) || "");
    window.addEventListener(LIBRARY_NOTICE_EVENT, onNotice);
    return () => window.removeEventListener(LIBRARY_NOTICE_EVENT, onNotice);
  }, []);
  const spinRaf = useRef(0);
  const searchRef = useRef(null);

  useEffect(() => {
    const onChanged = () => setReloadKey(key => key + 1);
    window.addEventListener(LIBRARY_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(LIBRARY_CHANGED_EVENT, onChanged);
  }, []);

  // "/" jumps to the library search — not while typing, inside a dialog/menu, or with the header hidden
  useEffect(() => {
    const onKey = event => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target;
      if (isFormTarget(target)) return;
      if (document.querySelector('[role="dialog"], .modal-backdrop, .pnl-ctx')) return;
      const input = searchRef.current;
      if (!input || !input.offsetParent) return; // header hidden in focus mode
      event.preventDefault();
      input.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // the refresh icon spins once per click; the timer (not animationend) ends it so reduced motion,
  // hidden tabs and unmounts cannot leave the state stuck
  useEffect(() => {
    if (!spin) return undefined;
    const id = setTimeout(() => setSpin(false), REFRESH_SPIN_MS);
    return () => clearTimeout(id);
  }, [spin]);
  useEffect(() => () => cancelAnimationFrame(spinRaf.current), []);
  const pulseRefresh = () => {
    setSpin(false);
    cancelAnimationFrame(spinRaf.current);
    spinRaf.current = requestAnimationFrame(() => setSpin(true));
  };

  useEffect(() => {
    let alive = true;
    api()
      ?.explorer?.()
      .then(result => {
        if (!alive) return;
        setData(result);
        setError("");
      })
      .catch(e => alive && setError(cleanError(e)));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  // Smart collections ride along with every library reload. Promise.resolve keeps a preload without
  // these handlers (a stale dev main process) from throwing on a missing .then.
  useEffect(() => {
    let alive = true;
    Promise.resolve(api()?.smartList?.())
      .then(list => alive && setSmart(Array.isArray(list) ? list : []))
      .catch(error => console.warn("smart collections failed to load:", error));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  // Measure install-folder sizes that were never recorded (one `du` call in main). Re-checked on
  // every reload so games added later get a size too; it resolves 0 at once when nothing is missing.
  const sizingRef = useRef(false);
  useEffect(() => {
    if (section !== "games" || !data || sizingRef.current) return;
    sizingRef.current = true;
    const task = beginActivity("measure-sizes", "Measuring game sizes…", { detail: "Checking installed folders on disk" });
    Promise.resolve(api()?.measureSizes?.())
      .then(count => {
        sizingRef.current = false;
        if (count > 0) setReloadKey(k => k + 1);
      })
      .catch(() => {
        sizingRef.current = false;
      })
      .finally(() => task.end());
  }, [section, data]);

  const q = query.trim().toLowerCase();

  // Latest Steam build/version per linked appid: used only for "update available" badges.
  useEffect(() => {
    if (section !== "games" || !data) return undefined;
    const ids = [
      ...new Set(
        (data.categories || [])
          .flatMap(category => (category.games || []).map(game => game.steamAppId))
          .filter(Boolean)
      ),
    ];
    if (!ids.length) {
      setBuilds({});
      return undefined;
    }
    let alive = true;
    getBuilds(ids)
      .then(map => {
        if (alive) setBuilds(map || {});
      })
      .catch(() => {
        // offline / service hiccup: keep the last known badges quietly
      });
    return () => {
      alive = false;
    };
  }, [data, section]);

  const hub = useMemo(() => deriveHub(data), [data]);
  const updateMap = useMemo(() => {
    const map = new Map();
    for (const game of hub.games || []) {
      const build = game.steamAppId ? builds[game.steamAppId] : null;
      if (build && compareBuilds(game.version, build).state === "outdated") map.set(game.id, build);
    }
    return map;
  }, [hub, builds]);
  const smartViews = useMemo(
    () =>
      smart.map(entry => {
        const match = normalizeSmartMatch(entry.match);
        return {
          ...entry,
          match,
          games: smartGames(smartPool(hub, entry.rules), entry.rules, { match }),
          rulesText: smartRulesText(entry.rules, { match }),
        };
      }),
    [smart, hub]
  );

  // Recomps section: library games whose source is the RecompLauncher importer
  useEffect(() => {
    if (section !== "recomp") return undefined;
    let alive = true;
    api()
      ?.list?.({})
      .then(list => alive && setRecomps(list.filter(game => String(game.source || "").toLowerCase() === "recomp")))
      .catch(e => alive && setError(cleanError(e)));
    return () => {
      alive = false;
    };
  }, [section, reloadKey]);

  // Load completion statuses, platforms and categories lazily when bulk bar or tile menu first needs them
  useEffect(() => {
    if ((selection.size > 1 || menu) && (!statuses || !bulkLookups)) {
      api()
        ?.lookups?.()
        .then(result => {
          setStatuses((result && result.completionStatuses) || []);
          setBulkLookups(result || { platforms: [], categories: [] });
        })
        .catch(() => {
          setStatuses([]);
          setBulkLookups({ platforms: [], categories: [] });
        });
    }
  }, [selection.size, statuses, bulkLookups, menu]);

  // Collapse the More fields panel and clear bulk feedback when multi-selection ends
  useEffect(() => {
    if (selection.size < 2) {
      setBulkMoreOpen(false);
      setBulkNotice("");
      setBulkError("");
    }
  }, [selection.size]);

  // Callback ref re-attaches the bar height observer on EVERY bar mount (bar unmounts for Delete confirm etc.)
  const attachBulkBar = useCallback(node => {
    if (bulkRoRef.current) {
      bulkRoRef.current.disconnect();
      bulkRoRef.current = null;
    }
    if (!node) return;
    const sync = () => node.style.setProperty("--pnl-bulk-bar-h", `${node.offsetHeight}px`);
    sync();
    bulkRoRef.current = new ResizeObserver(sync);
    bulkRoRef.current.observe(node);
  }, []);
  useEffect(() => () => bulkRoRef.current?.disconnect(), []);

  // Close More fields on outside pointer or Escape (without clearing the selection; leave open Select menus alone)
  useEffect(() => {
    if (!bulkMoreOpen) return undefined;
    const onPointer = event => {
      if (bulkPanelRef.current?.contains(event.target) || bulkMoreBtnRef.current?.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest(".msp-select-menu")) return;
      setBulkMoreOpen(false);
    };
    const onKey = event => {
      if (event.key !== "Escape" || document.querySelector(".msp-select-menu")) return;
      event.stopPropagation();
      setBulkMoreOpen(false);
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [bulkMoreOpen]);

  // Games on screen right now — the Ctrl+A target (search results, the open collection, recomp list)
  const recompGames = useMemo(() => (recomps || []).filter(game => !q || game.name.toLowerCase().includes(q)), [recomps, q]);
  const recompIds = useMemo(() => recompGames.map(game => game.id), [recompGames]);
  const activeSmart = view && view.kind === "smart" ? smartViews.find(entry => entry.id === view.id) : null;
  const activeCollection = view && view.kind === "collection" ? collectionByKey(hub, view.key) : null;
  // manual collection order (drag on a tile's grip) — re-read whenever it is written
  const [collectionOrder, setCollectionOrder] = useState(() => readCollectionOrder());
  useEffect(() => {
    const onOrder = event => setCollectionOrder(event && event.detail ? event.detail : readCollectionOrder());
    const onStorage = () => setCollectionOrder(readCollectionOrder());
    window.addEventListener(COLLECTION_ORDER_EVENT, onOrder);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(COLLECTION_ORDER_EVENT, onOrder);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const visibleIds = useMemo(() => {
    if (section === "recomp") return recompIds;
    if (section !== "games") return [];
    if (q) return filterGames(hub.games, q).sort(byPlaytime).map(game => game.id);
    if (activeSmart) return orderGames(activeSmart.games, collectionOrder[smartOrderScope(activeSmart.id)]).map(game => game.id);
    if (activeCollection) {
      const ordered = orderGames(activeCollection.games, collectionOrder[activeCollection.key]);
      const isStoreView = view && view.kind === "collection" && String(view.key || activeCollection.key).startsWith("store:");
      let visible =
        isStoreView && storeFilter !== "all"
          ? ordered.filter(game => (game.installed !== false) === (storeFilter === "installed"))
          : ordered;
      const storeSearch = isStoreView ? storeQuery.trim() : "";
      if (storeSearch) visible = filterGames(visible, storeSearch);
      return visible.map(game => game.id);
    }
    return [];
  }, [section, q, hub, recompIds, activeSmart, activeCollection, collectionOrder, view, storeFilter, storeQuery]);

  // A tooltip stuck at old coordinates after scrolling would drift — clear it
  useEffect(() => {
    if (!tip) return undefined;
    const clear = () => setTip(null);
    window.addEventListener("scroll", clear, true);
    return () => window.removeEventListener("scroll", clear, true);
  }, [tip]);

  // Context menu: close on outside click, Escape or scroll
  useEffect(() => {
    if (!menu) return undefined;
    const onDown = event => {
      if (event.target && event.target.closest && event.target.closest(".pnl-ctx, .msp-select-menu")) return;
      setMenu(null);
    };
    const onKey = event => {
      // While a portalled Select is open its capture handler stops Escape first; this closes the menu.
      if (event.key === "Escape") setMenu(null);
    };
    const onScroll = event => {
      if (event.target && event.target.closest && event.target.closest(".msp-select-menu")) return;
      setMenu(null);
    };
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [menu]);

  const showTip = (event, game) => {
    if (dragRef.current?.active) return;
    const rect = event.currentTarget.getBoundingClientRect();
    setTip({ name: game.name, sub: game.source || "", x: rect.left + rect.width / 2, y: rect.top });
  };

  // Click-and-drag over cover tiles draws a marquee and highlights every tile it touches.
  // The click that follows a drag is swallowed so it cannot open a game's detail page.
  const onPageMouseDown = event => {
    if (event.button !== 0 || focusMode || selectedId) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || target.closest(DRAG_IGNORE_SELECTOR)) return;
    const tile = target.closest(".pnl-tile[data-game-id]");
    const grid = target.closest(".hub-tiles, .pnl-covers");
    if (!tile && !grid) return;
    const tiles = collectTileRects();
    if (!tiles.length) return;
    const controller = new AbortController();
    const state = {
      startX: event.clientX,
      startY: event.clientY,
      base: event.ctrlKey || event.metaKey ? new Set(selectionRef.current) : new Set(),
      previous: new Set(selectionRef.current),
      previousAnchor: anchorId,
      tiles,
      startTile: tile ? tile.dataset.gameId : "",
      active: false,
      held: false,
      rect: null,
      controller,
    };
    dragRef.current = state;
    // Pressing and holding a tile highlights it immediately; dragging then grows the highlight.
    if (tile && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const held = new Set([state.startTile]);
      selectionRef.current = held;
      setSelection(held);
      setAnchorId(state.startTile);
      setBulkConfirm(false);
      setPendingDelete(null);
      state.held = true;
    }
    const applyMarquee = rect => {
      const hits = tilesInMarquee(state.tiles, rect);
      setMarquee(rect);
      const next = new Set(state.base);
      for (const id of hits) next.add(id);
      selectionRef.current = next;
      setSelection(next);
      setBulkConfirm(false);
      if (hits.length) setAnchorId(state.startTile && hits.includes(state.startTile) ? state.startTile : hits[0]);
      else if (!state.base.size) setAnchorId("");
    };
    const onMove = move => {
      if (!state.active) {
        if (Math.hypot(move.clientX - state.startX, move.clientY - state.startY) < 5) return;
        state.active = true;
        setMenu(null);
        setTip(null);
        window.getSelection?.()?.removeAllRanges?.();
      }
      move.preventDefault();
      state.rect = rectFromPoints(state.startX, state.startY, move.clientX, move.clientY);
      applyMarquee(state.rect);
    };
    const onScroll = () => {
      if (!state.active || !state.rect) return;
      state.tiles = collectTileRects();
      applyMarquee(state.rect);
    };
    const onUp = upEvent => {
      const wasActive = state.active;
      controller.abort();
      dragRef.current = null;
      setMarquee(null);
      if (!wasActive) {
        // A press that never became a drag keeps the old selection unless the click lands on the tile.
        const releasedOn = upEvent && upEvent.target instanceof Element ? upEvent.target.closest(".pnl-tile[data-game-id]") : null;
        if (state.held && (!releasedOn || releasedOn.dataset.gameId !== state.startTile)) {
          selectionRef.current = state.previous;
          setSelection(state.previous);
          setAnchorId(state.previousAnchor);
        }
        return;
      }
      const swallow = clickEvent => {
        clickEvent.stopPropagation();
        clickEvent.preventDefault();
      };
      window.addEventListener("click", swallow, true);
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    };
    window.addEventListener("mousemove", onMove, { signal: controller.signal });
    window.addEventListener("mouseup", onUp, { signal: controller.signal });
    window.addEventListener("blur", onUp, { signal: controller.signal });
    window.addEventListener("scroll", onScroll, { signal: controller.signal, capture: true });
  };

  const onTileClick = (event, game, listIds) => {
    const modified = event.ctrlKey || event.metaKey;
    if (event.shiftKey && anchorId && listIds.includes(anchorId)) {
      const a = listIds.indexOf(anchorId);
      const b = listIds.indexOf(game.id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      setSelection(prev => {
        const next = new Set(prev);
        for (let i = lo; i <= hi; i++) next.add(listIds[i]);
        return next;
      });
      setAnchorId(game.id);
      return;
    }
    if (modified) {
      setSelection(prev => {
        const next = new Set(prev);
        if (next.has(game.id)) next.delete(game.id);
        else next.add(game.id);
        return next;
      });
      setAnchorId(game.id);
      return;
    }
    setSelection(new Set([game.id]));
    setAnchorId(game.id);
    setSelectedId(game.id);
    setFocusMode(true);
  };

  const openMenu = (event, game, listIds) => {
    event.preventDefault();
    event.stopPropagation();
    let ids;
    if (selection.has(game.id) && selection.size > 1) ids = [...selection];
    else {
      setSelection(new Set([game.id]));
      setAnchorId(game.id);
      ids = [game.id];
    }
    setCtxPeriod(currentPeriod());
    setMenu({
      x: Math.min(event.clientX, window.innerWidth - 240),
      y: Math.min(event.clientY, window.innerHeight - 260),
      ids,
      confirm: false,
      sub: "",
    });
  };

  const menuAction = async action => {
    if (!menu) return;
    const ids = menu.ids;
    if (action === "open") {
      setSelectedId(ids[0]);
      setFocusMode(true);
      setMenu(null);
      return;
    }
    if (action === "edit") {
      setSelectedId(ids[0]);
      setMenu(null);
      setFocusMode(true);
      setEditRequest({}); // fresh token object — PlayniteDetail consumes it (identity compare) and nulls it
      return;
    }
    if (action === "fav" || action === "unfav") {
      setMenu(null);
      setBulkBusy(true);
      try {
        await api().bulkUpdate(ids, { favorite: action === "fav" });
        setReloadKey(k => k + 1);
      } catch (e) {
        setError(cleanError(e));
      } finally {
        setBulkBusy(false);
      }
      return;
    }
    if (action === "delete") {
      if (!menu.confirm) {
        setMenu({ ...menu, confirm: true });
        return;
      }
      setMenu(null);
      await deleteGamesById(ids);
    }
  };

  // Tile context menu → Status: applies to the whole right-clicked selection.
  const applyStatus = async (name, period) => {
    if (!menu) return;
    const ids = menu.ids;
    setMenu(null);
    setBulkBusy(true);
    setError("");
    try {
      const patch = name === "Completed" && period ? { status: name, completedYear: period.year, completedQuarter: period.quarter } : { status: name };
      await api().bulkUpdate(ids, patch);
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBulkBusy(false);
    }
  };

  const clearSelection = () => {
    setSelection(new Set());
    setAnchorId("");
    setBulkConfirm(false);
    setBulkStatus("");
    setBulkPeriod(currentPeriod());
    setBulkMoreOpen(false);
    setBulkNotice("");
    setBulkError("");
  };

  const runBulk = async (patch, { keepSelection = false } = {}) => {
    const ids = [...selection];
    if (!ids.length) return false;
    setBulkBusy(true);
    setBulkError("");
    setBulkNotice("");
    try {
      const result = await api().bulkUpdate(ids, patch);
      if (keepSelection) setBulkNotice(`Updated ${result?.updated ?? ids.length} games`);
      else clearSelection();
      setBulkLookups(null);
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
      return true;
    } catch (e) {
      setBulkError(cleanError(e));
      return false;
    } finally {
      setBulkBusy(false);
    }
  };

  const bulkTags = parseBulkTags(bulkTagText);
  const bulkCategory = bulkCategoryText.trim();
  const customStoreOptions = bulkMoreOpen ? listCustomStores().filter(item => item.id !== "folder-scan") : [];
  const bulkPlatformOptions = Array.from(
    new Map(
      ["PC", "Windows", "Linux", "macOS", "PlayStation 5", "PlayStation 4", "Xbox Series X|S", "Nintendo Switch", ...(bulkLookups?.platforms || []).map(p => p.name)]
        .map(name => [String(name).toLowerCase(), String(name)])
    ).values()
  ).sort((a, b) => a.localeCompare(b));

  const deleteGamesById = async ids => {
    const targets = Array.isArray(ids) ? ids.filter(Boolean) : [];
    if (!targets.length || deleteBusyRef.current) return;
    deleteBusyRef.current = true;
    setPendingDelete(null);
    setBulkBusy(true);
    setError("");
    try {
      await api().bulkDelete(targets);
      if (targets.includes(selectedId)) {
        queueReturnRestore();
        setSelectedId("");
        setFocusMode(false);
      }
      clearSelection();
      setReloadKey(k => k + 1);
    } catch (e) {
      setError(cleanError(e));
    } finally {
      deleteBusyRef.current = false;
      setBulkBusy(false);
    }
  };

  deleteGamesByIdRef.current = deleteGamesById;

  const bulkDelete = async () => {
    if (!bulkConfirm) {
      setBulkConfirm(true);
      return;
    }
    await deleteGamesById([...selection]);
  };

  // Ctrl/⌘+A selects every game shown; Esc cancels delete / leaves focus / clears selection.
  // Arrow keys move the highlight, Shift+arrow extends it, Enter opens details, Delete asks twice.
  useEffect(() => {
    const onKey = event => {
      const target = event.target;
      if (isFormTarget(target)) return;
      if (document.querySelector('[role="dialog"], .modal-backdrop, .pnl-ctx, .msp-select-menu')) return;
      const key = event.key;
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && key.toLowerCase() === "a") {
        if (!visibleIds.length) return;
        event.preventDefault();
        setSelection(new Set(visibleIds));
        setAnchorId("");
        setFocusMode(false);
        return;
      }
      if (key === "Escape") {
        if (pendingDelete) {
          setPendingDelete(null);
          return;
        }
        if (focusMode) {
          if (section === "games") queueReturnRestore();
          setFocusMode(false);
          if (section === "games") setSelectedId("");
          return;
        }
        if (selection.size) {
          setSelection(new Set());
          setAnchorId("");
          setBulkConfirm(false);
        }
        return;
      }
      if (key === "Delete") {
        if (bulkBusy) return;
        const ids = selection.size ? [...selection] : selectedId ? [selectedId] : [];
        if (!ids.length) return;
        event.preventDefault();
        if (pendingDelete) deleteGamesByIdRef.current?.(pendingDelete);
        else setPendingDelete(ids);
        return;
      }
      if (focusMode || selectedId || !visibleIds.length) return;
      const interactive = target && target.closest && target.closest("button, a, [role='button']");
      const onTile = target && target.closest && target.closest(".pnl-tile");
      if (interactive && !onTile) return;
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(key)) {
        const tiles = collectTileRects();
        if (!tiles.length) return;
        // Windowed grid: walk the full visibleIds list and take the column count from the rendered row
        const columns = Math.max(1, tiles.filter(tile => Math.abs(tile.top - tiles[0].top) <= 16).length);
        const currentId = selection.size === 1 ? [...selection][0] : anchorId;
        const nextId = nextGridIndex(visibleIds, currentId, key, columns);
        if (!nextId || nextId === currentId) return;
        event.preventDefault();
        if (event.shiftKey) {
          const anchor = anchorId && visibleIds.includes(anchorId) ? anchorId : currentId || nextId;
          const range = rangeIds(visibleIds, anchor, nextId);
          setSelection(new Set(range.length ? range : [nextId]));
          if (!anchorId || !visibleIds.includes(anchorId)) setAnchorId(anchor);
        } else {
          setSelection(new Set([nextId]));
          setAnchorId(nextId);
        }
        setBulkConfirm(false);
        const node = document.querySelector(`.pnl-tile[data-game-id="${CSS.escape(nextId)}"]`);
        if (node) {
          node.scrollIntoView({ block: "nearest", inline: "nearest" });
          node.focus({ preventScroll: true });
        } else {
          // The target is outside the rendered rows: move the scroller toward its row, then focus it
          // once the window has rendered it (two frames: scroll event -> rAF measure -> paint).
          const scroller = document.querySelector(".hub-tiles")?.closest(".hub-scroll");
          if (scroller) {
            const firstAt = Math.max(0, visibleIds.indexOf(tiles[0].id));
            const rowPitch = tiles[columns] ? tiles[columns].top - tiles[0].top : tiles[0].bottom - tiles[0].top + 20;
            const rowTop =
              tiles[0].top + (Math.floor(visibleIds.indexOf(nextId) / columns) - Math.floor(firstAt / columns)) * rowPitch;
            const box = scroller.getBoundingClientRect();
            if (rowTop + rowPitch - 20 > box.bottom) scroller.scrollTop += rowTop + rowPitch - 20 - box.bottom + 8;
            else if (rowTop < box.top) scroller.scrollTop -= box.top - rowTop + 8;
          }
          // The window re-renders a frame or more after the scroll (scroll event -> rAF measure ->
          // render); poll for the tile for a few frames so a slow machine still lands on it.
          let tries = 0;
          const land = () => {
            const late = document.querySelector(`.pnl-tile[data-game-id="${CSS.escape(nextId)}"]`);
            if (late) {
              late.scrollIntoView({ block: "nearest", inline: "nearest" });
              late.focus({ preventScroll: true });
              return;
            }
            if (++tries < 40) requestAnimationFrame(land);
          };
          requestAnimationFrame(land);
        }
        return;
      }
      if (key === "Enter") {
        if (onTile) return; // the tile button's native click opens its details
        const openId = anchorId && visibleIds.includes(anchorId) ? anchorId : selection.size ? [...selection][0] : "";
        if (!openId) return;
        event.preventDefault();
        setSelectedId(openId);
        setSelection(new Set([openId]));
        setAnchorId(openId);
        setFocusMode(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visibleIds, focusMode, selectedId, selection, anchorId, section, pendingDelete, bulkBusy]);

  const saveSmart = async input => {
    const saved = await api().smartSave(input);
    const list = await api().smartList();
    setSmart(Array.isArray(list) ? list : []);
    return saved;
  };

  const deleteSmart = async id => {
    await api().smartDelete(id);
    const list = await api().smartList();
    setSmart(Array.isArray(list) ? list : []);
  };

  const sectionDef = SECTIONS.find(s => s.id === section) || SECTIONS[0];
  const layerList = filterLayers(query);
  const sectionCount =
    section === "games"
      ? data
        ? `${data.total} games`
        : "Loading…"
      : section === "recomp"
        ? `${recompGames.length} recomp game${recompGames.length === 1 ? "" : "s"}`
        : section === "layers"
          ? `${layerList.length} layer${layerList.length === 1 ? "" : "s"}`
          : "Consoles";

  let backHandler;
  if (section === "games") {
    backHandler = () => {
      queueReturnRestore();
      setSelectedId("");
      setFocusMode(false);
    };
  } else if (focusMode) {
    backHandler = () => setFocusMode(false);
  }

  const detailPane = selectedId ? (
    <PlayniteDetail
      gameId={selectedId}
      editRequest={editRequest}
      onEditHandled={() => setEditRequest(null)}
      onClose={() => {
        queueReturnRestore();
        setSelectedId("");
        setFocusMode(false);
      }}
      onBack={backHandler}
      onSelect={id => {
        setSelectedId(id);
        setSelection(new Set([id]));
        setAnchorId(id);
      }}
      onChanged={() => setReloadKey(k => k + 1)}
      onDeleted={() => {
        queueReturnRestore();
        setSelectedId("");
        setFocusMode(false);
        clearSelection();
        setReloadKey(k => k + 1);
      }}
    />
  ) : null;

  // inside a collection (not searching) the Library header steps aside for the collection's own back
  // row — but only when that view actually resolves; a stale/deleted view must fall back to the
  // hub with its header visible instead of leaving the page header-less
  const collectionView =
    Boolean(view) && view.kind === "collection" && (Boolean(activeCollection) || customStoreKeyExists(view.key));
  const inCollection = section === "games" && !query.trim() && (collectionView || Boolean(activeSmart));

  const zoomValue = clampZoom(zoom, COVER_ZOOM);
  const hubZoomValue = clampZoom(hubZoom, HUB_ZOOM);
  const zoomAtHub = !view && !q;
  // Recomp has no zoom slider; keep its previous 200px ceiling when cover zoom goes higher.
  const recompZoom = clampZoom(zoomValue, RECOMP_ZOOM);
  const zoomScope = zoomAtHub ? "hub" : "collection";
  const zoomTestId = zoomAtHub ? "pnl-zoom-hub" : "pnl-zoom";
  const zoomInputId = `${zoomTestId}-input`;
  const zoomRange = zoomAtHub ? HUB_ZOOM : COVER_ZOOM;
  const activeZoom = zoomAtHub ? hubZoomValue : zoomValue;
  const setActiveZoom = zoomAtHub ? setHubZoom : setZoom;
  const showZoomFooter = section === "games" && !selectedId && !error && Boolean(view || q || (data && data.total > 0));

  return (
    <article
      className={"pnl-page sec-" + section + (selectedId ? " with-detail" : "") + (focusMode ? " focused" : "") + (marquee ? " is-selecting" : "")}
      data-testid="pnl-page"
      onMouseDown={onPageMouseDown}
    >
      {!inCollection && (
      <header className="pnl-head">
        <div className="pnl-bar">
          <div className="pnl-bar-lead">
            <h1 className="pnl-heading">Library</h1>
            <span className="pnl-total" data-testid="pnl-total">
              {sectionCount}
            </span>
            {section === "games" && updateMap.size > 0 && (
              <span
                className="pnl-updates"
                data-testid="pnl-updates"
                role="status"
                title="Steam has a newer build or version than the copy in your library"
              >
                <i aria-hidden="true" />
                {updateMap.size} update{updateMap.size === 1 ? "" : "s"}
              </span>
            )}
          </div>
          <div className="pnl-bar-tools">
            <label className={"pnl-search" + (query ? " has-value" : "")}>
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                placeholder={sectionDef.placeholder}
                value={query}
                onChange={event => setQuery(event.target.value)}
                data-testid="pnl-search"
                aria-label="Search library"
              />
              <kbd className="pnl-search-key" aria-hidden="true">
                /
              </kbd>
            </label>
            {section === "recomp" && (
              <button type="button" className="btn btn-sm btn-primary pnl-btn" data-testid="recomp-import" onClick={() => setRecompOpen(true)}>
                <Plus size={15} aria-hidden="true" />
                Import recomp
              </button>
            )}
            {section !== "layers" && (
              <button
                type="button"
                className={"btn btn-sm pnl-btn pnl-refresh" + (spin ? " is-spinning" : "")}
                data-testid="pnl-refresh"
                aria-label={refreshing ? "Refreshing library" : "Refresh library"}
                title="Refresh library"
                disabled={refreshing}
                aria-busy={refreshing}
                onClick={async () => {
                  if (refreshingRef.current) return;
                  refreshingRef.current = true;
                  setRefreshing(true);
                  setRefreshError("");
                  setRefreshNotice("");
                  setLibraryNotice("");
                  pulseRefresh();
                  const controller = new AbortController();
                  refreshAbortRef.current = controller;
                  try {
                    const result = await refreshLibrary({
                      onChange: () => setReloadKey(k => k + 1),
                      signal: controller.signal,
                    });
                    if (result && result.aborted) {
                      setRefreshNotice("Refresh cancelled — background steps are finishing.");
                      return;
                    }
                    if (result && result.busy) {
                      setRefreshNotice("A refresh is already running — try again when it finishes.");
                      return;
                    }
                    const joinSafe = list => (Array.isArray(list) ? list.map(cleanError).join(" · ") : "");
                    const errorText = joinSafe(result && result.errors);
                    const warningText = joinSafe(result && result.warnings);
                    if (errorText) setRefreshError(warningText ? `${errorText} · ${warningText}` : errorText);
                    else if (warningText) setRefreshNotice(warningText);
                  } catch (e) {
                    if (!controller.signal.aborted) setRefreshError(cleanError(e));
                  } finally {
                    if (refreshAbortRef.current === controller) refreshAbortRef.current = null;
                    refreshingRef.current = false;
                    setRefreshing(false);
                  }
                }}
              >
                <RefreshCw size={15} aria-hidden="true" />
                <span className="pnl-btn-label">{refreshing ? "Refreshing…" : "Refresh"}</span>
              </button>
            )}
            {section !== "layers" && refreshing && (
              <button
                type="button"
                className="btn btn-sm pnl-btn"
                data-testid="pnl-refresh-cancel"
                aria-label="Cancel refresh"
                title="Cancel refresh"
                onClick={() => {
                  const controller = refreshAbortRef.current;
                  if (controller) controller.abort();
                  try {
                    Promise.resolve(window.electron?.msp?.library?.cancelSizes?.()).catch(() => {});
                  } catch {
                    // size measurement ends on its own if the bridge is unavailable
                  }
                }}
              >
                <X size={15} aria-hidden="true" />
                <span className="pnl-btn-label">Cancel</span>
              </button>
            )}
            {section === "games" && (
              <Link
                className="btn btn-sm pnl-btn"
                to="/library/classic"
                data-testid="pnl-classic-link"
                aria-label="Grid view"
                title="Grid view"
              >
                <LayoutGrid size={15} aria-hidden="true" />
                <span className="pnl-btn-label">Grid view</span>
              </Link>
            )}
            {section === "games" && (
              <button type="button" className="btn btn-sm btn-primary pnl-btn" data-testid="pnl-add" onClick={() => setAdding(true)}>
                <Plus size={15} aria-hidden="true" />
                Add game
              </button>
            )}
          </div>
        </div>

        <nav className="pnl-secs" aria-label="Library sections">
          {SECTIONS.map(sec => (
            <Link
              key={sec.id}
              to={sec.to}
              className={"pnl-sec" + (section === sec.id ? " on" : "")}
              data-testid={`pnl-sec-${sec.id}`}
              aria-current={section === sec.id ? "page" : undefined}
            >
              {sec.label}
            </Link>
          ))}
        </nav>
      </header>
      )}

      {refreshError && (
        <p className="pnl-error" role="alert" data-testid="pnl-refresh-error">
          {refreshError}
        </p>
      )}
      {refreshNotice && !refreshError && (
        <p className="muted-text" role="status" data-testid="pnl-refresh-note">
          {refreshNotice}
        </p>
      )}

      {section === "games" && !selectedId && (error || !data || data.total === 0) && (
        error ? (
          <p className="pnl-error" data-testid="pnl-error">{error}</p>
        ) : !data ? (
          <p className="muted-text">Loading…</p>
        ) : (
          <div className="pnl-empty" data-testid="pnl-empty-state">
            <h2>No library yet</h2>
            <p className="muted-text">
              Add a game with the wizard and the collections build themselves: smart rules, play style and store.
            </p>
            <button type="button" className="btn btn-primary" onClick={() => setAdding(true)}>+ Add game</button>
          </div>
        )
      )}
      {section === "games" && data && data.total > 0 && !error && (
        <div
          className="pnl-hub-keep"
          style={{ display: selectedId ? "none" : "contents" }}
          inert={selectedId ? true : undefined}
        >
          <LibraryHub
              hub={hub}
              updates={updateMap}
              smartViews={smartViews}
              query={query}
              view={view}
              onView={handleHubViewChange}
              selection={selection}
              onTileClick={onTileClick}
              onMenu={openMenu}
              zoom={zoomValue}
              hubZoom={hubZoomValue}
              onBlankClick={() => {
                clearSelection();
                setMenu(null);
              }}
              onSaveSmart={saveSmart}
              onDeleteSmart={deleteSmart}
              storeFilter={storeFilter}
              onStoreFilterChange={setStoreFilter}
              storeQuery={storeQuery}
              onStoreQueryChange={setStoreQuery}
              onScrollTop={(top, viewKey) => {
                hubScrollRef.current = { top, section, viewKey };
                if (viewKey === "hub") homeHubScrollRef.current = top;
              }}
              restoreScrollTop={restoreScrollTop}
              restoreViewKey={restoreViewKey}
              restoring={restoring}
              onRestoreApplied={() => {
                setPendingRestore(null);
                setRestoreViewKey(null);
              }}
              initialPeekKey={peekRef.current}
              onPeekChange={key => {
                peekRef.current = key;
              }}
              suspended={Boolean(selectedId)}
            />
        </div>
      )}

      {section === "games" && selectedId && (
        <div
          className="pnl-split"
          onClick={event => {
            if (event.target.closest(SPLIT_CLICK_GUARD)) return;
            clearSelection();
            queueReturnRestore();
            setSelectedId("");
            setFocusMode(false);
            setMenu(null);
          }}
        >
          {detailPane}
        </div>
      )}

      {section === "recomp" && (
        <div
          className="pnl-split"
          onClick={event => {
            if (event.target.closest(SPLIT_CLICK_GUARD)) return;
            clearSelection();
            if (!focusMode) setSelectedId("");
            setMenu(null);
          }}
        >
            <section className="pnl-left" style={{ "--pnl-tile": `${recompZoom}px` }} aria-label="Recomp games">
              {error && <p className="pnl-error" data-testid="pnl-error">{error}</p>}
              {recomps === null && <p className="muted-text">Loading…</p>}
              {recomps && recomps.length === 0 && (
                <div className="pnl-empty" data-testid="recomp-empty">
                  <h2>No recomp games yet</h2>
                  <p className="muted-text">
                    RecompLauncher builds show up here after you import them: pick the extracted folder or let the
                    importer fetch the latest release.
                  </p>
                  <button type="button" className="btn btn-primary" onClick={() => setRecompOpen(true)}>
                    + Import recomp
                  </button>
                </div>
              )}
              {recomps && recomps.length > 0 && recompGames.length === 0 && (
                <p className="muted-text" data-testid="recomp-no-match">No recomp game matches “{query}”.</p>
              )}
              {recompGames.length > 0 && (
                <div className="pnl-covers pnl-covers-open" data-testid="recomp-covers">
                  {recompGames.map(game => (
                    <button
                      key={game.id}
                      type="button"
                      className={"pnl-tile" + (selection.has(game.id) ? " selected" : "")}
                      data-game-id={game.id}
                      data-testid={`recomp-tile-${game.id}`}
                      aria-pressed={selection.has(game.id)}
                      onClick={event => onTileClick(event, game, recompIds)}
                      onContextMenu={event => openMenu(event, game, recompIds)}
                      onMouseEnter={event => showTip(event, game)}
                      onMouseLeave={() => setTip(null)}
                      onFocus={event => showTip(event, game)}
                      onBlur={() => setTip(null)}
                    >
                      {game.cover ? (
                        <img src={artworkUrl(game, "cover")} alt={game.name} loading="lazy" />
                      ) : (
                        <span className="pnl-tile-letter">{game.name.slice(0, 1)}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </section>
          {detailPane || (
            <div
              className="pnl-right-empty"
              data-testid="pnl-empty"
              aria-hidden="true"
              onClick={() => {
                clearSelection();
                setSelectedId("");
              }}
            />
          )}
        </div>
      )}

      {section === "emulation" && (
        <div className="pnl-sec-body" data-testid="pnl-emulation-section">
          <EmulationPage query={query} />
        </div>
      )}

      {section === "layers" && (
        <div className="pnl-sec-body" data-testid="pnl-layers-section">
          {layerList.length === 0 && (
            <p className="muted-text" data-testid="layers-no-match">No translation layer matches “{query}”.</p>
          )}
          <div className="layers-grid">
            {layerList.map(layer => (
              <div className="card layer-card" key={layer.id} data-testid={`layer-${layer.id}`}>
                <h2 className="card-title">{layer.name}</h2>
                <p className="muted-text">{layer.blurb}</p>
                <span className="layer-status">Catalogued · setup wiring later</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {selection.size > 1 && !focusMode && section === "games" && !pendingDelete && (
        <div ref={attachBulkBar} className="pnl-bulk" data-testid="pnl-bulk" role="toolbar" aria-label="Selection actions">
          <b data-testid="pnl-bulk-count">{selection.size} selected</b>
          {bulkError && <span className="pnl-bulk-error" data-testid="pnl-bulk-error" role="alert">{bulkError}</span>}
          <button type="button" className="btn btn-sm" data-testid="pnl-bulk-fav" disabled={bulkBusy} onClick={() => runBulk({ favorite: true })}>
            ★ Favorite
          </button>
          <button type="button" className="btn btn-sm" data-testid="pnl-bulk-unfav" disabled={bulkBusy} onClick={() => runBulk({ favorite: false })}>
            ☆ Unfavorite
          </button>
          <Select
            className="pnl-bulk-status"
            data-testid="pnl-bulk-status"
            aria-label="Set status for selected games"
            value={bulkStatus}
            onChange={event => setBulkStatus(event.target.value)}
          >
            <option value="">Set status…</option>
            {(statuses || []).map(status => (
              <option key={status.id} value={status.name}>{status.name}</option>
            ))}
          </Select>
          {bulkStatus === "Completed" && (
            <>
              <YearPicker
                className="pnl-bulk-year"
                testId="pnl-bulk-year"
                ariaLabel="Completion year"
                value={bulkPeriod.year}
                options={completionYearOptions(bulkPeriod.year)}
                onChange={year => setBulkPeriod(prev => ({ ...prev, year }))}
              />
              <Select
                className="pnl-bulk-quarter"
                data-testid="pnl-bulk-quarter"
                aria-label="Completion quarter"
                value={`Q${bulkPeriod.quarter}`}
                onChange={event => setBulkPeriod(prev => ({ ...prev, quarter: Number(String(event.target.value).replace(/^Q/, "")) }))}
              >
                {QUARTER_LABELS.map(quarter => (
                  <option key={quarter} value={quarter}>{quarter}</option>
                ))}
              </Select>
            </>
          )}
          <button
            type="button"
            className="btn btn-sm"
            data-testid="pnl-bulk-status-apply"
            disabled={bulkBusy || !bulkStatus}
            onClick={() =>
              runBulk(
                bulkStatus === "Completed"
                  ? { status: bulkStatus, completedYear: bulkPeriod.year, completedQuarter: bulkPeriod.quarter }
                  : { status: bulkStatus }
              )
            }
          >
            Apply
          </button>
          <button
            ref={bulkMoreBtnRef}
            type="button"
            className="btn btn-sm"
            data-testid="pnl-bulk-more"
            aria-expanded={bulkMoreOpen}
            aria-controls="pnl-bulk-more-panel"
            onClick={() => {
              setBulkMoreOpen(prev => !prev);
              setBulkNotice("");
            }}
          >
            More fields
          </button>
          {bulkMoreOpen && (
            <div
              ref={bulkPanelRef}
              id="pnl-bulk-more-panel"
              className="pnl-bulk-panel"
              data-testid="pnl-bulk-more-panel"
              role="region"
              aria-label="More bulk edit fields"
            >
              <div className="pnl-bulk-field">
                <span className="pnl-bulk-label">Store</span>
                <div className="pnl-bulk-row">
                  <Select
                    className="pnl-bulk-status"
                    data-testid="pnl-bulk-store"
                    aria-label="Store for selected games"
                    value={bulkStore}
                    onChange={event => setBulkStore(event.target.value)}
                  >
                    <option value="">Change store…</option>
                    <option value="__none">No store</option>
                    {STORES.map(item => (
                      <option key={item.id} value={storeCategory(item.id)}>{item.label}</option>
                    ))}
                    {customStoreOptions.map(item => (
                      <option key={item.id} value={storeCategoryFor(item.label)}>{item.label}</option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-store-apply"
                    disabled={bulkBusy || !bulkStore}
                    onClick={() => runBulk({ store: bulkStore === "__none" ? "" : bulkStore }, { keepSelection: true })}
                  >
                    Apply
                  </button>
                </div>
              </div>
              <div className="pnl-bulk-field">
                <span className="pnl-bulk-label">Tags</span>
                <div className="pnl-bulk-row">
                  <input
                    type="text"
                    className="pnl-bulk-input"
                    data-testid="pnl-bulk-tags"
                    aria-label="Tags to add or remove"
                    placeholder="Tag name, or comma-separated"
                    value={bulkTagText}
                    onChange={event => setBulkTagText(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-tag-add"
                    disabled={bulkBusy || !bulkTags.length}
                    onClick={async () => {
                      if (await runBulk({ tags: bulkTags }, { keepSelection: true })) setBulkTagText("");
                    }}
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-tag-remove"
                    disabled={bulkBusy || !bulkTags.length}
                    onClick={async () => {
                      if (await runBulk({ removeTags: bulkTags }, { keepSelection: true })) setBulkTagText("");
                    }}
                  >
                    Remove
                  </button>
                </div>
              </div>
              <div className="pnl-bulk-field">
                <span className="pnl-bulk-label">Platform</span>
                <div className="pnl-bulk-row">
                  <Select
                    className="pnl-bulk-status"
                    data-testid="pnl-bulk-platform"
                    aria-label="Platform for selected games"
                    value={bulkPlatform}
                    onChange={event => setBulkPlatform(event.target.value)}
                  >
                    <option value="">Set platform…</option>
                    {bulkPlatformOptions.map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </Select>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-platform-apply"
                    disabled={bulkBusy || !bulkPlatform}
                    onClick={() => runBulk({ platform: bulkPlatform }, { keepSelection: true })}
                  >
                    Apply
                  </button>
                </div>
              </div>
              <div className="pnl-bulk-field">
                <span className="pnl-bulk-label">Category</span>
                <div className="pnl-bulk-row">
                  <input
                    type="text"
                    className="pnl-bulk-input"
                    data-testid="pnl-bulk-category"
                    aria-label="Category to add to selected games"
                    placeholder="Add an existing or new category (use Store above for store)"
                    value={bulkCategoryText}
                    onChange={event => setBulkCategoryText(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-category-apply"
                    disabled={bulkBusy || !bulkCategory || isStoreCategory(bulkCategory)}
                    onClick={async () => {
                      if (await runBulk({ category: bulkCategory }, { keepSelection: true })) setBulkCategoryText("");
                    }}
                  >
                    Add
                  </button>
                </div>
              </div>
              <div className="pnl-bulk-field">
                <span className="pnl-bulk-label">Visibility</span>
                <div className="pnl-bulk-row">
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-hide"
                    disabled={bulkBusy}
                    onClick={() => runBulk({ hidden: true }, { keepSelection: true })}
                  >
                    Hide from library
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="pnl-bulk-unhide"
                    disabled={bulkBusy}
                    onClick={() => runBulk({ hidden: false }, { keepSelection: true })}
                  >
                    Unhide
                  </button>
                </div>
              </div>
              {bulkNotice && <span className="pnl-bulk-note" data-testid="pnl-bulk-notice" role="status">{bulkNotice}</span>}
            </div>
          )}
          <button type="button" className="btn btn-sm pnl-bulk-danger" data-testid="pnl-bulk-delete" disabled={bulkBusy} onClick={bulkDelete}>
            {bulkConfirm ? "Click again to delete" : "Delete"}
          </button>
          <button type="button" className="btn btn-sm" data-testid="pnl-bulk-clear" onClick={clearSelection}>
            Clear
          </button>
        </div>
      )}

      {pendingDelete && (
        <div className="pnl-bulk pnl-delete-confirm" data-testid="pnl-delete-confirm" role="alertdialog" aria-label="Confirm deletion">
          <b>{pendingDelete.length} game{pendingDelete.length === 1 ? "" : "s"}</b>
          <span className="pnl-delete-ask">Delete from library?</span>
          <button type="button" className="btn btn-sm pnl-bulk-danger" data-testid="pnl-delete-confirm-yes" disabled={bulkBusy} onClick={() => deleteGamesById(pendingDelete)}>
            Delete
          </button>
          <button type="button" className="btn btn-sm" data-testid="pnl-delete-confirm-cancel" onClick={() => setPendingDelete(null)}>
            Cancel
          </button>
          <span className="pnl-kbd-hint">or press Delete again</span>
        </div>
      )}

      {menu && (
        <div
          className="pnl-ctx"
          data-testid="pnl-ctx"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={event => event.preventDefault()}
        >
          {menu.ids.length > 1 ? (
            <div className="pnl-ctx-head">{menu.ids.length} games</div>
          ) : (
            <>
              <button type="button" role="menuitem" data-testid="pnl-ctx-open" onClick={() => menuAction("open")}>
                Open details
              </button>
              <button type="button" role="menuitem" data-testid="pnl-ctx-edit" onClick={() => menuAction("edit")}>
                Edit…
              </button>
            </>
          )}
          <span className="pnl-ctx-sep" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={menu.sub === "status"}
            data-testid="pnl-ctx-status"
            onClick={() => setMenu({ ...menu, sub: menu.sub === "status" ? "" : "status" })}
          >
            Status <span className="pnl-ctx-arrow" aria-hidden="true">{menu.sub === "status" ? "▾" : "▸"}</span>
          </button>
          {menu.sub === "status" && (
            <div className="pnl-ctx-sub" role="menu" aria-label="Status" data-testid="pnl-ctx-status-menu">
              {statusNamesFor({ completionStatuses: statuses }).map(name => {
                const Icon = STATUS_ICONS.get(name) || Circle;
                return (
                  <button
                    key={name}
                    type="button"
                    role="menuitem"
                    data-testid={`pnl-ctx-status-${statusSlug(name)}`}
                    onClick={() => applyStatus(name)}
                  >
                    <Icon size={13} aria-hidden="true" /> {name}
                  </button>
                );
              })}
              <button type="button" role="menuitem" data-testid="pnl-ctx-status-clear" onClick={() => applyStatus("")}>
                <X size={13} aria-hidden="true" /> Clear status
              </button>
              <div className="pnl-ctx-subhead">Completed in</div>
              {recentQuarters().map(item => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  className="pnl-ctx-quarter"
                  data-testid={`pnl-ctx-completed-${item.key}`}
                  onClick={() => applyStatus("Completed", item)}
                >
                  {item.label}
                </button>
              ))}
              <div className="pnl-ctx-custom" data-testid="pnl-ctx-completed-custom">
                <YearPicker
                  className="pnl-ctx-year"
                  testId="pnl-ctx-completed-year"
                  ariaLabel="Completion year"
                  value={ctxPeriod.year}
                  options={completionYearOptions(ctxPeriod.year)}
                  onChange={year => setCtxPeriod(prev => ({ ...prev, year }))}
                />
                <Select
                  className="pnl-ctx-quarter-select"
                  data-testid="pnl-ctx-completed-quarter"
                  aria-label="Completion quarter"
                  value={`Q${ctxPeriod.quarter}`}
                  onChange={event =>
                    setCtxPeriod(prev => ({ ...prev, quarter: Number(String(event.target.value).replace(/^Q/, "")) }))
                  }
                >
                  {QUARTER_LABELS.map(quarter => (
                    <option key={quarter} value={quarter}>{quarter}</option>
                  ))}
                </Select>
                <button
                  type="button"
                  role="menuitem"
                  className="pnl-ctx-set"
                  data-testid="pnl-ctx-completed-set"
                  onClick={() => applyStatus("Completed", ctxPeriod)}
                >
                  Set
                </button>
              </div>
            </div>
          )}
          <span className="pnl-ctx-sep" aria-hidden="true" />
          <button type="button" role="menuitem" data-testid="pnl-ctx-fav" onClick={() => menuAction("fav")}>
            ★ Add to favorites
          </button>
          <button type="button" role="menuitem" data-testid="pnl-ctx-unfav" onClick={() => menuAction("unfav")}>
            ☆ Remove from favorites
          </button>
          <span className="pnl-ctx-sep" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="pnl-ctx-danger"
            data-testid="pnl-ctx-delete"
            onClick={() => menuAction("delete")}
          >
            {menu.confirm ? `Click again to delete ${menu.ids.length > 1 ? `${menu.ids.length} games` : "game"}` : "Delete"}
          </button>
        </div>
      )}

      <RecompImport
        open={recompOpen}
        onClose={() => setRecompOpen(false)}
        onImported={res => {
          if (res && res.gameId) markNewGames([res.gameId]);
          setRecompOpen(false);
          setReloadKey(k => k + 1);
        }}
      />

      <AddGameWizard
        open={adding}
        onClose={() => setAdding(false)}
        onImported={out => {
          markNewGames(out && out.importedIds);
          const importedCount = Number(out && out.imported) || 0;
          const linkedCount = Number(out && out.linked) || 0;
          const warnings = Array.isArray(out && out.warnings) ? out.warnings : [];
          const failedCount = Number(out && out.failedCount) || 0;
          if (importedCount + linkedCount > 0 && (warnings.length || failedCount)) {
            const notes = warnings.slice(0, 2).join("; ");
            setLibraryNotice(
              `Added ${importedCount}${linkedCount ? ` · linked ${linkedCount}` : ""}` +
                (failedCount ? ` · ${failedCount} failed` : "") +
                ` — ${warnings.length || failedCount} note${(warnings.length || failedCount) === 1 ? "" : "s"}: ${notes}` +
                `${warnings.length + failedCount > 2 ? " …" : ""}`
            );
          } else if (importedCount + linkedCount > 0) {
            setLibraryNotice("");
          }
          setReloadKey(k => k + 1);
          window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
        }}
        onCreated={async payload => {
          const { artwork, ...game } = payload;
          const created = await api().create(game);
          const art = artwork || {};
          const id = created && created.id;
          if (id) {
            await Promise.allSettled(
              ["icon", "cover", "background"]
                .filter(kind => art[kind])
                .map(kind =>
                  api()
                    .artworkFromUrl(id, kind, art[kind])
                    .catch(error => console.warn(`artwork ${kind} failed:`, error))
                )
            );
          }
          if (id) markNewGames([id]);
          setAdding(false);
          setReloadKey(k => k + 1);
          window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
        }}
      />

      {showZoomFooter && (
        <footer className="pnl-foot" data-zoom-scope={zoomScope}>
          <label className="pnl-zoom" htmlFor={zoomInputId}>
            <span>Zoom</span>
            <input
              id={zoomInputId}
              type="range"
              min={zoomRange.min}
              max={zoomRange.max}
              step={zoomRange.step}
              value={activeZoom}
              onChange={event => setActiveZoom(Number(event.target.value))}
              data-testid={zoomTestId}
              aria-label={zoomAtHub ? "Zoom: collection card size" : "Zoom: cover size"}
              aria-valuetext={`${activeZoom}px`}
            />
            <span className="pnl-zoom-val" data-testid={`${zoomTestId}-value`}>{activeZoom}px</span>
          </label>
          <span className="pnl-hint">
            {zoomAtHub
              ? "Collection card size. Click a card for games. Right-click or Shift+Enter opens it."
              : "Click a cover for details. Drag to highlight. Del deletes. Ctrl+A selects all."}
          </span>
        </footer>
      )}

      {marquee && (
        <div
          className="pnl-marquee"
          data-testid="pnl-marquee"
          aria-hidden="true"
          style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }}
        />
      )}

      {tip && (
        <div className="pnl-tip" style={{ left: tip.x, top: tip.y }} role="tooltip" data-testid="pnl-tip">
          <b>{tip.name}</b>
          {tip.sub ? <span>{tip.sub}</span> : null}
        </div>
      )}
    </article>
  );
}
