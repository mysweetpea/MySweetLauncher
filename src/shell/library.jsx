import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckSquare,
  Clock,
  Copy,
  Dices,
  Download,
  Ellipsis,
  Filter,
  Layers,
  LayoutGrid,
  List,
  Plus,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Upload,
} from "lucide-react";
import { useSetting } from "./useSetting.js";
import GameForm, { cleanError } from "./GameForm.jsx";
import PlayniteImport from "./PlayniteImport.jsx";
import LibraryImport from "./LibraryImport.jsx";
import LaunchOptions from "./LaunchOptions.jsx";
import { useLaunchState } from "./useLaunchState.js";
import { GameAchievements } from "./Achievements.jsx";
import { SteamExtras, RelatedGames } from "./steamExtras.jsx";
import { YourHltb, SystemRequirements } from "./playniteExtras.jsx";
import MindGame from "./MindGame.jsx";
import { usePluginActions } from "./Plugins.jsx";
import { GameUpdates } from "./GameUpdates.jsx";
import { GoldBergCard } from "./Goldberg.jsx";
import RecompImport from "./RecompImport.jsx";
import Select from "./Select.jsx";
import { markNewGames } from "./newMarks.mjs";
import { formatPlaytime } from "./playtimeFormat.mjs";

const api = () => window.electron.msp.library;
const launchApi = () => window.electron.msp.launch;

const isNeutralSettings = settings => {
  if (!settings || typeof settings !== "object") return true;
  return Object.values(settings).every(value => {
    if (value == null || value === false || value === "") return true;
    if (Array.isArray(value)) return value.length === 0;
    if (typeof value === "object") return isNeutralSettings(value);
    return false;
  });
};

const isAllPreset = preset =>
  Boolean(preset) &&
  isNeutralSettings(preset.settings) &&
  String(preset.name || "").trim().toLowerCase() === "all";

const presetLabel = name => {
  const lower = String(name || "").trim().toLowerCase();
  if (lower === "singleplayer") return "Singleplayer";
  if (lower === "multiplayer") return "Multiplayer";
  return name;
};

const LIST_COL_NUMBERS = { name: 160, playtime: 92, other: 116, gap: 14 };
const LIST_COL_WIDTHS = { cover: "var(--lib-list-cover)", name: "minmax(0, 1fr)", playtime: `${LIST_COL_NUMBERS.playtime}px`, other: `${LIST_COL_NUMBERS.other}px` };

function formatDateLabel(value) {
  if (!value) return "";
  const text = String(value);
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (parts) {
    const year = Number(parts[1]);
    const month = Number(parts[2]) - 1;
    const day = Number(parts[3]);
    const date = new Date(year, month, day);
    if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return text;
    return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return text;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

const SORTS = [
  { id: "name", label: "Name" },
  { id: "rating", label: "Rating" },
  { id: "release_date", label: "Release date" },
  { id: "playtime", label: "Playtime" },
  { id: "created", label: "Recently added" },
  { id: "last_played", label: "Last played" },
];
const DESC_FIRST = new Set(["rating", "playtime", "last_played"]);


function steamAppidFromLinks(links) {
  for (const link of links || []) {
    const url = String(link.url || "");
    if (!/steam/i.test(url)) continue;
    const match = /\/(?:app|apps)\/(\d+)/.exec(url);
    if (match) return match[1];
  }
  return "";
}

function ElapsedTime({ since }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const total = Math.max(0, Math.floor((now - new Date(since).getTime()) / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return (
    <span>
      {minutes}:{String(seconds).padStart(2, "0")}
    </span>
  );
}

function formatTimestamp(iso) {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function CoverPlaceholder({ name }) {
  const letter = (name || "?").trim().charAt(0).toUpperCase() || "?";
  return (
    <div className="cover-placeholder" data-testid="cover-placeholder">
      <span className="cover-placeholder-letter">{letter}</span>
      <em>No cover</em>
    </div>
  );
}

function Cover({ game, className, children }) {
  return (
    <div className={"lib-cover" + (className ? ` ${className}` : "")}>
      {game.cover ? (
        <img
          src={`msp-artwork://art/${game.id}/cover?v=${encodeURIComponent(game.updatedAt || "")}`}
          alt={`${game.name} cover`}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <CoverPlaceholder name={game.name} />
      )}
      {children}
    </div>
  );
}

function SelectFilter({ testId, label, value, onChange, options }) {
  return (
    <Select
      className={"lib-filter lib-filter-select" + (value ? " is-active" : "")}
      aria-label={label}
      data-testid={testId}
      value={value}
      onChange={event => onChange(event.target.value)}
    >
      <option value="">{label}: all</option>
      {options.map(option => (
        <option key={option.id} value={String(option.id)}>
          {option.name}
        </option>
      ))}
    </Select>
  );
}

// grid scroll position remembered while a detail route is open; restored only when the same
// history entry comes back (browser Back), so a fresh visit to the library starts at the top
let gridReturn = null;

/** The shell's main scroll container (Layout .content). */
function contentScroller() {
  return document.querySelector(".content");
}

export function LibraryPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [games, setGames] = useState([]);
  const [lookups, setLookups] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingLibs, setImportingLibs] = useState(false);
  const [view, setView, viewLoaded] = useSetting("mspLibraryView", "grid");
  const running = useLaunchState();

  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [statusId, setStatusId] = useState("");
  const [platformId, setPlatformId] = useState("");
  const [genreId, setGenreId] = useState("");
  const [tagId, setTagId] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [sort, setSort] = useState("name");
  const [dir, setDir] = useState("asc");
  const [mindOpen, setMindOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState(null);
  const [hover, setHover] = useState(null);
  const [presets, setPresets] = useState([]);
  const allPreset = presets.find(isAllPreset);
  const [presetId, setPresetId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [presetsReady, setPresetsReady] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [bulkMsg, setBulkMsg] = useState("");
  const [dups, setDups] = useState(null);
  const [recompOpen, setRecompOpen] = useState(false);
  const [coverSize, setCoverSize, coverLoaded] = useSetting("mspCoverSize", "medium");
  const [hideNames, setHideNames, namesLoaded] = useSetting("mspHideNames", false);
  const settingsReady = viewLoaded && coverLoaded && namesLoaded;
  // list state that defines which rows the grid shows; an offset only makes sense when the list
  // looks the same as when the game was opened (filters/sort/search reset when the page remounts)
  const listSig = JSON.stringify([search, statusId, platformId, genreId, tagId, showHidden, sort, dir, categoryId, presetId, view, coverSize, hideNames]);
  const openGame = id => {
    const content = contentScroller();
    gridReturn = { key: location.key, top: content ? content.scrollTop : 0, sig: listSig };
    navigate(`/library/${id}`);
  };
  // Back from a detail route returns to the scroll offset this grid entry had, once the list
  // state and layout settings match what they were when the game was opened; a mismatch drops
  // the pending offset so it cannot resurface on a later matching list.
  useEffect(() => {
    if (!loaded || !presetsReady || !settingsReady || !gridReturn) return;
    if (gridReturn.key !== location.key) {
      gridReturn = null; // a different history entry → the saved offset is stale
      return;
    }
    const saved = gridReturn;
    gridReturn = null;
    if (saved.sig !== listSig) return; // different list → the return starts at the top
    const content = contentScroller();
    if (!content) return;
    let tries = 0;
    let rafId = 0;
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      content.scrollTop = saved.top;
      if (Math.abs(content.scrollTop - saved.top) > 8 && tries < 10) {
        tries += 1;
        rafId = requestAnimationFrame(apply);
      }
    };
    apply();
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [loaded, presetsReady, settingsReady, location.key, listSig]);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const toolsRef = useRef(null);
  const displayRef = useRef(null);
  const filtersRef = useRef(null);

  useEffect(() => {
    if (!toolsOpen && !displayOpen && !filtersOpen) return undefined;
    const onPointer = event => {
      if (event.target.closest && event.target.closest(".msp-select-menu")) return;
      if (toolsOpen && toolsRef.current && !toolsRef.current.contains(event.target)) setToolsOpen(false);
      if (displayOpen && displayRef.current && !displayRef.current.contains(event.target)) setDisplayOpen(false);
      if (filtersOpen && filtersRef.current && !filtersRef.current.contains(event.target)) setFiltersOpen(false);
    };
    const onKey = event => {
      if (event.key !== "Escape") return;
      if (document.querySelector(".msp-select-menu")) return;
      const focusTrigger = ref => ref.current?.querySelector("button")?.focus();
      if (toolsOpen) {
        focusTrigger(toolsRef);
        setToolsOpen(false);
      }
      if (displayOpen) {
        focusTrigger(displayRef);
        setDisplayOpen(false);
      }
      if (filtersOpen) {
        focusTrigger(filtersRef);
        setFiltersOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [toolsOpen, displayOpen, filtersOpen]);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    api()
      .presets()
      .then(list => {
        setPresets(list);
        const all = list.find(isAllPreset);
        if (all) {
          setPresetId(String(all.id));
          setSort(all.sort || "name");
          setDir(all.dir === "desc" ? "desc" : "asc");
        }
      })
      .catch(() => {})
      .finally(() => setPresetsReady(true));
  }, []);

  const activeFacetCount = [platformId, genreId, tagId, categoryId, showHidden ? "hidden" : ""].filter(Boolean).length;

  const applyPresetSort = preset => {
    setSort(preset.sort || "name");
    setDir(preset.dir === "desc" ? "desc" : "asc");
  };

  const applyPreset = preset => {
    if (!preset) return;
    if (!isAllPreset(preset) && presetId === String(preset.id)) {
      if (allPreset) {
        setPresetId(String(allPreset.id));
        applyPresetSort(allPreset);
      } else {
        setPresetId("");
      }
      return;
    }
    setPresetId(String(preset.id));
    applyPresetSort(preset);
  };

  const toggleSelected = id => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const bulkRun = async patch => {
    if (!selected.size) {
      setBulkMsg("Select games first");
      return;
    }
    try {
      const r = await api().bulkUpdate([...selected], patch);
      setBulkMsg(`Updated ${r.updated}${r.addedTags ? ` · +${r.addedTags} tag` : ""}${r.removedTags ? ` · −${r.removedTags} tag` : ""}`);
      setSelected(new Set());
      refresh();
      refreshLookups();
    } catch (e) {
      setBulkMsg(cleanError(e));
    }
  };

  const refreshLookups = useCallback(() => {
    api()
      .lookups()
      .then(setLookups)
      .catch(() => {});
  }, []);

  const refresh = useCallback(async () => {
    try {
      const list = await api().list({
        q,
        statusId: statusId || undefined,
        platformId: platformId || undefined,
        genreId: genreId || undefined,
        tagId: tagId || undefined,
        categoryId: categoryId || undefined,
        presetId: presetId || undefined,
        includeHidden: showHidden,
        sort,
        dir,
      });
      setGames(list);
      setError("");
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setLoaded(true);
    }
  }, [q, statusId, platformId, genreId, tagId, categoryId, presetId, showHidden, sort, dir]);

  useEffect(() => {
    refreshLookups();
  }, [refreshLookups]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const [listFieldFlags, setListFieldFlags] = useState({ platform: false, status: false, rating: false });
  useEffect(() => {
    setListFieldFlags(prev => {
      const next = {
        platform: prev.platform || games.some(game => Boolean(game.platform?.name)),
        status: prev.status || games.some(game => Boolean(game.status?.name)),
        rating: prev.rating || games.some(game => game.rating != null),
      };
      return next.platform === prev.platform && next.status === prev.status && next.rating === prev.rating ? prev : next;
    });
  }, [games]);
  const listColumns = [{ id: "name", label: "Game" }];
  if (listFieldFlags.platform) listColumns.push({ id: "platform", label: "Platform" });
  if (listFieldFlags.status) listColumns.push({ id: "status", label: "Status" });
  if (listFieldFlags.rating) listColumns.push({ id: "rating", label: "Rating" });
  listColumns.push({ id: "playtime", label: "Playtime" }, { id: "released", label: "Released" });
  const listTemplate = [LIST_COL_WIDTHS.cover, ...listColumns.map(column => LIST_COL_WIDTHS[column.id] || LIST_COL_WIDTHS.other)].join(" ");
  const listFixedWidth =
    listColumns.reduce((sum, column) => sum + (LIST_COL_NUMBERS[column.id] ?? LIST_COL_NUMBERS.other), 0) +
    listColumns.length * LIST_COL_NUMBERS.gap;
  const listMinStyle = `calc(var(--lib-list-cover) + ${listFixedWidth}px)`;
  const installedGames = games.filter(game => game.installed !== false);
  const notInstalledGames = games.filter(game => game.installed === false);
  const gameGroups = [
    { key: "installed", label: "Installed", games: installedGames },
    { key: "not-installed", label: "Not installed", games: notInstalledGames },
  ].filter(group => group.games.length > 0);
  const showGroupHeadings = notInstalledGames.length > 0;

  const anyFilter = Boolean(q || statusId || platformId || genreId || tagId || categoryId || (presetId && String(allPreset?.id) !== presetId) || showHidden);
  const clearFilters = () => {
    setSearch("");
    setQ("");
    setStatusId("");
    setPlatformId("");
    setGenreId("");
    setTagId("");
    setCategoryId("");
    setShowHidden(false);
    const wasAllPreset = Boolean(allPreset) && String(allPreset.id) === presetId;
    setPresetId(allPreset ? String(allPreset.id) : "");
    if (allPreset && !wasAllPreset) applyPresetSort(allPreset);
  };

  const changeSort = id => {
    setSort(id);
    setDir(DESC_FIRST.has(id) ? "desc" : "asc");
  };

  const changeDir = () => {
    setDir(dir === "asc" ? "desc" : "asc");
  };

  const verifyInstall = async () => {
    setVerifying(true);
    try {
      const result = await window.electron.msp.library.verifyInstall();
      setVerifyResult(result);
      await refresh();
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setVerifying(false);
    }
  };

  const handleAdd = async payload => {
    await api().create(payload);
    setAdding(false);
    await refresh();
    refreshLookups();
  };

  return (
    <article className="page page-wide lib-page" data-testid="library-page">
      <header className="lib-head">
        <div className="lib-title-row">
          <h1 className="lib-title">Library</h1>
          <span className="lib-count" data-testid="lib-count">
            {loaded ? `${games.length.toLocaleString()} ${games.length === 1 ? "game" : "games"}` : "…"}
          </span>
        </div>
        <div className="lib-head-actions">
          <label className="lib-search-wrap">
            <Search size={14} aria-hidden="true" />
            <input
              className="lib-search"
              type="search"
              placeholder="Search library…"
              aria-label="Search library"
              data-testid="lib-search"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>
          <div className="lib-view-toggle" role="group" aria-label="View">
            <button
              type="button"
              className={"lib-icon-btn" + (view === "grid" ? " is-active" : "")}
              data-testid="lib-view-grid"
              aria-label="Grid view"
              title="Grid view"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
            >
              <LayoutGrid size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={"lib-icon-btn" + (view === "list" ? " is-active" : "")}
              data-testid="lib-view-list"
              aria-label="List view"
              title="List view"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <List size={15} aria-hidden="true" />
            </button>
          </div>
          <button
            type="button"
            className={"lib-icon-btn" + (selectMode ? " is-active" : "")}
            data-testid="lib-select"
            aria-label={selectMode ? "Stop selecting games" : "Select games"}
            title={selectMode ? "Stop selecting" : "Select games"}
            aria-pressed={selectMode}
            onClick={() => {
              setSelectMode(!selectMode);
              setSelected(new Set());
              setBulkMsg("");
            }}
          >
            <CheckSquare size={15} aria-hidden="true" />
          </button>
          <div className="lib-menu-wrap" ref={toolsRef}>
            <button
              type="button"
              className={"lib-icon-btn" + (toolsOpen ? " is-active" : "")}
              data-testid="lib-tools"
              aria-label="Library tools"
              title="Library tools"
              aria-haspopup="dialog"
              aria-expanded={toolsOpen}
              onClick={() => {
                setDisplayOpen(false);
                setFiltersOpen(false);
                setToolsOpen(open => !open);
              }}
            >
              <Ellipsis size={16} aria-hidden="true" />
            </button>
            {toolsOpen && (
              <div className="lib-pop lib-tools-menu" role="dialog" aria-label="Library tools" data-testid="lib-tools-menu">
                <button
                  type="button"
                  className="lib-menu-item"
                  data-testid="lib-mindgame"
                  onClick={() => {
                    setToolsOpen(false);
                    setMindOpen(true);
                  }}
                >
                  <Dices size={14} aria-hidden="true" /> Pick for me
                </button>
                <button
                  type="button"
                  className="lib-menu-item"
                  data-testid="lib-verify"
                  disabled={verifying}
                  onClick={() => {
                    setToolsOpen(false);
                    verifyInstall();
                  }}
                >
                  <ShieldCheck size={14} aria-hidden="true" /> {verifying ? "Checking files…" : "Check installed files"}
                </button>
                <div className="lib-menu-sep" role="separator" />
                <button
                  type="button"
                  className="lib-menu-item"
                  data-testid="lib-import-libraries"
                  onClick={() => {
                    setToolsOpen(false);
                    setImportingLibs(true);
                  }}
                >
                  <Download size={14} aria-hidden="true" /> Import libraries
                </button>
                <button
                  type="button"
                  className="lib-menu-item"
                  data-testid="lib-import"
                  onClick={() => {
                    setToolsOpen(false);
                    setImporting(true);
                  }}
                >
                  <Upload size={14} aria-hidden="true" /> Import from Playnite
                </button>
                <div className="lib-menu-sep" role="separator" />
                <button
                  type="button"
                  className="lib-menu-item"
                  data-testid="lib-recomp"
                  onClick={() => {
                    setToolsOpen(false);
                    setRecompOpen(true);
                  }}
                >
                  <Layers size={14} aria-hidden="true" /> Recomps
                </button>
                <button
                  type="button"
                  className="lib-menu-item"
                  data-testid="lib-duplicates"
                  onClick={() => {
                    setToolsOpen(false);
                    api()
                      .duplicates()
                      .then(setDups)
                      .catch(e => setError(cleanError(e)));
                  }}
                >
                  <Copy size={14} aria-hidden="true" /> Duplicates
                </button>
              </div>
            )}
          </div>
          <button className="btn btn-primary lib-add-btn" data-testid="lib-add" onClick={() => setAdding(true)}>
            <Plus size={15} aria-hidden="true" /> Add game
          </button>
        </div>
      </header>

      {selectMode && (
        <div className="lib-bulkbar" data-testid="lib-bulk">
          <strong data-testid="lib-bulk-count">{selected.size} selected</strong>
          <button type="button" className="btn btn-sm" data-testid="lib-bulk-all" onClick={() => setSelected(new Set(games.map(g => g.id)))}>
            Select all shown
          </button>
          <button type="button" className="btn btn-sm" data-testid="lib-bulk-fav" onClick={() => bulkRun({ favorite: true })}>
            ★ Favourite
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="lib-bulk-status"
            onClick={() => {
              const v = window.prompt("Set completion status");
              if (v && v.trim()) bulkRun({ status: v.trim() });
            }}
          >
            Set status…
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="lib-bulk-tag"
            onClick={() => {
              const v = window.prompt("Add tag to selected");
              if (v && v.trim()) bulkRun({ tags: [v.trim()] });
            }}
          >
            Add tag…
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="lib-bulk-untag"
            onClick={() => {
              const v = window.prompt("Remove tag from selected");
              if (v && v.trim()) bulkRun({ removeTags: [v.trim()] });
            }}
          >
            Remove tag…
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="lib-bulk-cat"
            onClick={() => {
              const v = window.prompt("Add category to selected");
              if (v && v.trim()) bulkRun({ category: v.trim() });
            }}
          >
            Add category…
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            data-testid="lib-bulk-delete"
            onClick={async () => {
              if (!window.confirm(`Delete ${selected.size} selected game(s)? This cannot be undone.`)) return;
              try {
                const r = await api().bulkDelete([...selected]);
                setBulkMsg(`Deleted ${r.removed}`);
                setSelected(new Set());
                refresh();
                refreshLookups();
              } catch (e) {
                setBulkMsg(cleanError(e));
              }
            }}
          >
            Delete…
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="lib-bulk-done"
            onClick={() => {
              setSelectMode(false);
              setSelected(new Set());
              setBulkMsg("");
            }}
          >
            Done
          </button>
          <span className="muted-text" data-testid="lib-bulk-msg">{bulkMsg}</span>
        </div>
      )}

      <div className="lib-toolbar">
        {presets.length > 0 && (
          <div className="lib-presets" data-testid="lib-presets">
            {presets.map(preset => (
              <button
                key={preset.id}
                type="button"
                className={"lib-preset" + (presetId === String(preset.id) ? " active" : "")}
                data-testid={`lib-preset-${preset.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                onClick={() => applyPreset(preset)}
              >
                {presetLabel(preset.name)}
              </button>
            ))}
          </div>
        )}
        <div className="lib-toolbar-main">
          <div className="lib-sort-group">
            <Select
              className="lib-filter lib-sort-select"
              aria-label="Sort by"
              data-testid="lib-sort"
              value={sort}
              onChange={event => changeSort(event.target.value)}
            >
              {SORTS.map(option => (
                <option key={option.id} value={option.id}>
                  Sort: {option.label}
                </option>
              ))}
            </Select>
            <button
              type="button"
              className="lib-filter lib-dir-btn"
              data-testid="lib-dir"
              aria-label={dir === "asc" ? "Sort ascending, click to sort descending" : "Sort descending, click to sort ascending"}
              title={dir === "asc" ? "Sort descending" : "Sort ascending"}
              onClick={changeDir}
            >
              {dir === "asc" ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
            </button>
          </div>
          <SelectFilter
            testId="lib-filter-status"
            label="Status"
            value={statusId}
            onChange={setStatusId}
            options={lookups?.completionStatuses || []}
          />
          <div className="lib-menu-wrap" ref={filtersRef}>
            <button
              type="button"
              className={"lib-filter lib-filters-btn" + (activeFacetCount || filtersOpen ? " is-active" : "")}
              data-testid="lib-filters"
              aria-label={activeFacetCount ? `Filters (${activeFacetCount} active)` : "Filters"}
              title="Filters"
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              onClick={() => {
                setToolsOpen(false);
                setDisplayOpen(false);
                setFiltersOpen(open => !open);
              }}
            >
              <Filter size={13} aria-hidden="true" /> Filters
              {activeFacetCount > 0 && <span className="lib-filter-count">{activeFacetCount}</span>}
            </button>
            {filtersOpen && (
              <div className="lib-pop lib-filters-pop" role="dialog" aria-label="Filters">
                <SelectFilter
                  testId="lib-filter-platform"
                  label="Platform"
                  value={platformId}
                  onChange={setPlatformId}
                  options={lookups?.platforms || []}
                />
                <SelectFilter
                  testId="lib-filter-genre"
                  label="Genre"
                  value={genreId}
                  onChange={setGenreId}
                  options={lookups?.genres || []}
                />
                <SelectFilter
                  testId="lib-filter-tag"
                  label="Tag"
                  value={tagId}
                  onChange={setTagId}
                  options={lookups?.tags || []}
                />
                <SelectFilter
                  testId="lib-filter-category"
                  label="Category"
                  value={categoryId}
                  onChange={setCategoryId}
                  options={lookups?.categories || []}
                />
                <label className="lib-pop-check">
                  <input
                    type="checkbox"
                    data-testid="lib-show-hidden"
                    checked={showHidden}
                    onChange={event => setShowHidden(event.target.checked)}
                  />
                  Show hidden games
                </label>
              </div>
            )}
          </div>
          <div className="lib-menu-wrap" ref={displayRef}>
            <button
              type="button"
              className={"lib-filter lib-display-btn" + (displayOpen || hideNames || coverSize !== "medium" ? " is-active" : "")}
              data-testid="lib-display"
              aria-label="Layout options"
              title="Layout options"
              aria-haspopup="dialog"
              aria-expanded={displayOpen}
              onClick={() => {
                setToolsOpen(false);
                setFiltersOpen(false);
                setDisplayOpen(open => !open);
              }}
            >
              <SlidersHorizontal size={13} aria-hidden="true" /> Layout
            </button>
            {displayOpen && (
              <div className="lib-pop lib-display-pop" role="dialog" aria-label="Layout options">
                <div className="lib-pop-head">Cover size</div>
                <Select
                  className="lib-filter lib-display-select"
                  aria-label="Cover size"
                  data-testid="lib-cover-size"
                  value={coverSize}
                  onChange={event => setCoverSize(event.target.value)}
                >
                  <option value="small">Small</option>
                  <option value="medium">Medium</option>
                  <option value="large">Large</option>
                </Select>
                <label className="lib-pop-check">
                  <input
                    type="checkbox"
                    data-testid="lib-hide-names"
                    checked={Boolean(hideNames)}
                    onChange={event => setHideNames(event.target.checked)}
                  />
                  Hide game names
                </label>
              </div>
            )}
          </div>
          {anyFilter && (
            <button type="button" className="lib-clear-link" data-testid="lib-clear-active" onClick={clearFilters}>
              Clear
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="form-error" data-testid="lib-error">
          {error}
        </div>
      )}

      {verifyResult && (
        <p className="muted-text lib-verify" data-testid="lib-verify-result">
          Checked {verifyResult.checked} launch paths · {verifyResult.missing.length} missing
          {verifyResult.missing.length > 0
            ? `: ${verifyResult.missing.slice(0, 5).map(item => item.name).join(", ")}${verifyResult.missing.length > 5 ? "…" : ""}`
            : ""} · {verifyResult.entriesFlagged} import status flags updated
        </p>
      )}

      {loaded && games.length === 0 ? (
        <div className="card lib-empty" data-testid="library-empty">
          <h2 className="card-title">{anyFilter ? "No games match these filters" : "No games yet"}</h2>
          <p className="page-lede">
            {anyFilter
              ? "Try clearing the search or filters."
              : "Add your first game to start building the library."}
          </p>
          {anyFilter ? (
            <button className="btn" data-testid="lib-clear-filters" onClick={clearFilters}>
              Clear filters
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => setAdding(true)}>
              Add game
            </button>
          )}
        </div>
      ) : view === "grid" ? (
        <div
          className={`lib-grid size-${coverSize}${hideNames ? " hide-names" : ""}${selectMode ? " selecting" : ""}`}
          data-testid="lib-grid"
        >
          {gameGroups.map(group => [
            ...(showGroupHeadings
              ? [
                  <div key={`grid-head-${group.key}`} className="lib-group-head">
                    <h2 className="lib-group-title">{group.label}</h2>
                    <span className="lib-group-count">
                      {group.games.length.toLocaleString()} {group.games.length === 1 ? "game" : "games"}
                    </span>
                  </div>,
                ]
              : []),
            ...group.games.map(game => {
            const play = game.playtimeSeconds > 0 ? formatPlaytime(game.playtimeSeconds) : "";
            const year = /^(\d{4})/.exec(game.releaseDate || "")?.[1] || "";
            const hasMeta = Boolean(game.status?.name || year || play || game.rating != null);
            const hasHoverInfo = Boolean(
              game.status?.name || game.platform?.name || play || game.rating != null || game.favorite ||
                game.source || game.releaseDate || game.lastPlayedAt || game.missing
            );
            return (
              <button
                key={game.id}
                type="button"
                className={"lib-card" + (selected.has(game.id) ? " selected" : "")}
                data-testid="game-card"
                onClick={() => (selectMode ? toggleSelected(game.id) : openGame(game.id))}
                onMouseEnter={() => {
                  if (!selectMode) setHover(game.id);
                }}
                onMouseLeave={() => setHover(current => (current === game.id ? null : current))}
              >
              <Cover game={game}>
                {running[game.id] && (
                  <span className="lib-card-flag lib-card-flag-running" data-testid="card-running">
                    <span className="lib-flag-dot" aria-hidden="true" /> Running
                  </span>
                )}
                {game.missing && (
                  <span className="lib-card-flag lib-card-flag-missing" data-testid="card-missing">
                    Missing
                  </span>
                )}
                {selectMode && (
                  <span className="lib-sel-mark" data-testid="card-sel-mark">
                    {selected.has(game.id) ? <Check size={12} strokeWidth={3} aria-hidden="true" /> : null}
                  </span>
                )}
                {!selectMode && hover === game.id && hasHoverInfo && (
                  <div className="lib-hover" data-testid="lib-hover" aria-hidden="true">
                    <div className="lib-hover-chips">
                      {game.status?.name && <span className="lib-hover-chip">{game.status.name}</span>}
                      {game.platform?.name && <span className="lib-hover-chip">{game.platform.name}</span>}
                      {play && (
                        <span className="lib-hover-chip">
                          <Clock size={10} aria-hidden="true" /> {play}
                        </span>
                      )}
                      {game.rating != null && (
                        <span className="lib-hover-chip">
                          <Star size={10} aria-hidden="true" /> {game.rating}/5
                        </span>
                      )}
                      {game.favorite && (
                        <span className="lib-hover-chip lib-hover-chip-fav">
                          <Star size={10} aria-hidden="true" /> Favourite
                        </span>
                      )}
                      {game.source && <span className="lib-hover-chip">{game.source}</span>}
                    </div>
                    {(game.releaseDate || game.lastPlayedAt || game.missing) && (
                      <div className="lib-hover-facts">
                        {game.releaseDate && (
                          <span className="lib-hover-fact">Released {formatDateLabel(game.releaseDate)}</span>
                        )}
                        {game.lastPlayedAt && (
                          <span className="lib-hover-fact">
                            <Clock size={11} aria-hidden="true" /> Last played {formatDateLabel(game.lastPlayedAt)}
                          </span>
                        )}
                        {game.missing && <span className="lib-hover-fact">Files missing</span>}
                      </div>
                    )}
                  </div>
                )}
              </Cover>
                <div className="lib-card-body">
                  <div className="lib-card-name">{game.name}</div>
                  {hasMeta && (
                    <div className="lib-card-meta">
                      {game.status?.name && <span className="lib-card-status">{game.status.name}</span>}
                      {year && <span className="lib-card-year">{year}</span>}
                      {play && (
                        <span className="lib-card-playtime">
                          <Clock size={11} aria-hidden="true" /> {play}
                        </span>
                      )}
                      {game.rating != null && (
                        <span className="lib-card-rating">
                          <Star size={11} aria-hidden="true" /> {game.rating}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </button>
            );
          }),
          ])}
        </div>
      ) : (
        <div className="lib-list" data-testid="lib-list">
          {gameGroups.map(group => [
            ...(showGroupHeadings
              ? [
                  <div key={`list-head-${group.key}`} className="lib-group-head lib-list-group-head">
                    <h2 className="lib-group-title">{group.label}</h2>
                    <span className="lib-group-count">
                      {group.games.length.toLocaleString()} {group.games.length === 1 ? "game" : "games"}
                    </span>
                  </div>,
                ]
              : []),
            <div
              key={`list-cols-${group.key}`}
              className="lib-list-head"
              style={{ gridTemplateColumns: listTemplate, minWidth: listMinStyle }}
            >
              <span />
              {listColumns.map(column => (
                <span key={column.id} className={column.id === "playtime" || column.id === "released" ? "is-num" : ""}>
                  {column.label}
                </span>
              ))}
            </div>,
            ...group.games.map(game => (
            <button
              key={game.id}
              type="button"
              className={"lib-row" + (selected.has(game.id) ? " selected" : "")}
              style={{ gridTemplateColumns: listTemplate, minWidth: listMinStyle }}
              data-testid="game-row"
              onClick={() => (selectMode ? toggleSelected(game.id) : openGame(game.id))}
            >
              <Cover game={game} className="small" />
              {listColumns.map(column => {
                if (column.id === "name") {
                  return (
                    <span key="name" className="lib-row-name">
                      <span className="lib-row-name-text">{game.name}</span>
                      {running[game.id] && (
                        <span className="lib-running" data-testid="row-running">
                          {" "}
                          ● Running
                        </span>
                      )}
                      {game.missing && (
                        <span className="lib-missing" data-testid="row-missing">
                          {" "}
                          Missing
                        </span>
                      )}
                    </span>
                  );
                }
                if (column.id === "platform") return <span key="platform" className="lib-row-cell">{game.platform?.name || ""}</span>;
                if (column.id === "status") return <span key="status" className="lib-row-cell">{game.status?.name || ""}</span>;
                if (column.id === "rating") return <span key="rating" className="lib-row-cell">{game.rating != null ? `${game.rating}/5` : ""}</span>;
                if (column.id === "playtime") {
                  return (
                    <span key="playtime" className="lib-row-cell is-num">
                      {game.playtimeSeconds > 0 ? formatPlaytime(game.playtimeSeconds) : ""}
                    </span>
                  );
                }
                return <span key="released" className="lib-row-cell is-num">{formatDateLabel(game.releaseDate)}</span>;
              })}
            </button>
            )),
          ])}
        </div>
      )}

      <MindGame open={mindOpen} onClose={() => setMindOpen(false)} games={games} />

      <GameForm
        open={adding}
        initial={null}
        lookups={lookups}
        onClose={() => setAdding(false)}
        onSubmit={handleAdd}
      />

      <PlayniteImport
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => {
          refresh();
          refreshLookups();
        }}
      />

      <LibraryImport
        open={importingLibs}
        onClose={() => setImportingLibs(false)}
        onImported={res => {
          markNewGames(res && res.importedIds);
          refresh();
          refreshLookups();
        }}
      />

      <RecompImport
        open={recompOpen}
        onClose={() => setRecompOpen(false)}
        onImported={res => {
          if (res && res.gameId) markNewGames([res.gameId]);
          refresh();
          refreshLookups();
        }}
      />

      {dups && (
        <div className="modal-backdrop" data-testid="lib-dup-modal" role="dialog" aria-label="Possible duplicates">
          <div className="modal">
            <div className="modal-head">
              <h2>Possible duplicates ({dups.length} groups)</h2>
              <button type="button" className="btn btn-sm" data-testid="lib-dup-close" onClick={() => setDups(null)}>
                Close
              </button>
            </div>
            <div className="modal-body">
              {dups.length === 0 ? (
                <p className="muted-text">No duplicate names found.</p>
              ) : (
                dups.map(group => (
                  <div key={group[0].id} className="dup-group" data-testid="lib-dup-group">
                    {group.map(g => (
                      <button
                        key={g.id}
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setDups(null);
                          openGame(g.id);
                        }}
                      >
                        {g.name}
                        {g.platform ? ` · ${g.platform}` : ""}
                      </button>
                    ))}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function Field({ label, testId, children }) {
  return (
    <div className="detail-field">
      <dt>{label}</dt>
      <dd data-testid={testId}>{children}</dd>
    </div>
  );
}

function Chips({ items, testId, empty }) {
  return (
    <div className="chips" data-testid={testId}>
      {items.length === 0 ? (
        <span className="muted-text">{empty}</span>
      ) : (
        items.map(item => (
          <span key={item.id ?? item.name} className="chip">
            {item.name}
          </span>
        ))
      )}
    </div>
  );
}

export function LibraryDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [game, setGame] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [lookups, setLookups] = useState(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const [launchError, setLaunchError] = useState("");
  const [launching, setLaunching] = useState(false);
  const [showLaunchOptions, setShowLaunchOptions] = useState(false);
  const runningMap = useLaunchState();
  const pluginActions = usePluginActions(game || null);
  const runningEntry = runningMap[id];
  const isRunning = Boolean(runningEntry);
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    try {
      const result = await api().get(id);
      setGame(result);
      setError("");
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setLoaded(true);
    }
  }, [id]);

  useEffect(() => {
    load();
    api()
      .lookups()
      .then(setLookups)
      .catch(() => {});
  }, [load]);

  // Refresh totals when the game we are watching stops running
  useEffect(() => {
    if (wasRunning.current && !isRunning) load();
    wasRunning.current = isRunning;
  }, [isRunning, load]);

  const handlePlay = async () => {
    setLaunchError("");
    setLaunching(true);
    try {
      await launchApi().play(id);
    } catch (e) {
      setLaunchError(cleanError(e));
    } finally {
      setLaunching(false);
    }
  };

  const handleStop = async () => {
    setLaunchError("");
    try {
      await launchApi().stop(id);
    } catch (e) {
      setLaunchError(cleanError(e));
    }
  };

  const handleUpdate = async (payload, options) => {
    await api().update(id, payload, options);
    setEditing(false);
    await load();
    api()
      .lookups()
      .then(setLookups)
      .catch(() => {});
  };

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    try {
      await api().remove(id);
      if (window.history.length > 1) navigate(-1);
      else navigate("/library");
    } catch (e) {
      setError(cleanError(e));
    }
  };

  if (!loaded) {
    return (
      <article className="page">
        <p className="page-lede">Loading…</p>
      </article>
    );
  }

  if (!game) {
    return (
      <article className="page">
        <Link to="/library" className="back-link">
          ← Library
        </Link>
        <h1 className="page-title">Game not found</h1>
        <p className="page-lede">{error || "This game is no longer in your library."}</p>
      </article>
    );
  }

  const playtime =
    game.playtimeSeconds > 0 ? formatPlaytime(game.playtimeSeconds) : "Not played yet";

  return (
    <article className="page page-wide" data-testid="game-detail">
      <div className="detail-top">
        <button
          type="button"
          className="back-link"
          data-testid="detail-back"
          onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/library"))}
        >
          ← Library
        </button>
        <div className="detail-actions">
          {isRunning ? (
            <button
              className={"btn" + (runningEntry.pending ? "" : " btn-danger")}
              data-testid="detail-stop"
              title={runningEntry.pending ? "Waiting for the game process to appear (click to cancel)" : undefined}
              onClick={handleStop}
            >
              {runningEntry.pending ? "Launching…" : "■ Stop"}
            </button>
          ) : (
            <button
              className="btn btn-primary"
              data-testid="detail-play"
              onClick={handlePlay}
              disabled={launching}
            >
              {launching ? "Starting…" : "▶ Play"}
            </button>
          )}
          <button
            className="btn"
            data-testid="detail-launch-options"
            onClick={() => setShowLaunchOptions(true)}
          >
            Launch options
          </button>
          <button
            className="btn"
            data-testid="detail-youtube"
            onClick={() =>
              window.electron?.msp?.openExternal?.(
                `https://www.youtube.com/results?search_query=${encodeURIComponent(`${game.name} trailer`)}`
              )
            }
          >
            YouTube
          </button>
          {pluginActions.map((action, index) => (
            <button
              key={`${action.pluginId}-${index}`}
              className="btn"
              data-testid="plugin-action"
              onClick={() => {
                try {
                  Promise.resolve(action.onClick(game)).catch(err => setError(cleanError(err)));
                } catch (err) {
                  setError(cleanError(err));
                }
              }}
            >
              {action.label}
            </button>
          ))}
          <button className="btn" data-testid="detail-edit" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            className="btn btn-danger"
            data-testid="detail-delete"
            onClick={handleDelete}
            onBlur={() => setConfirmDelete(false)}
          >
            {confirmDelete ? "Confirm delete" : "Delete"}
          </button>
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}
      {launchError && (
        <div className="form-error" data-testid="detail-launch-error">
          {launchError}
        </div>
      )}
      {game.imported && !game.imported.installed && (
        <div className="detail-missing" data-testid="detail-missing">
          Install location missing — last seen {formatTimestamp(game.imported.lastSeenAt)}. The game is
          kept in the library; re-scan the source when it is restored.
        </div>
      )}

      <div className="detail-layout">
        <aside className="detail-art">
          <div className="detail-cover">
            {game.media.cover ? (
              <img
                src={`msp-artwork://art/${game.id}/cover?v=${encodeURIComponent(game.updatedAt)}`}
                alt={`${game.name} cover`}
              />
            ) : (
              <CoverPlaceholder name={game.name} />
            )}
          </div>
          <div className="detail-background">
            {game.media.background ? (
              <img
                src={`msp-artwork://art/${game.id}/background?v=${encodeURIComponent(game.updatedAt)}`}
                alt={`${game.name} background`}
              />
            ) : (
              <span className="muted-text">No background</span>
            )}
          </div>
        </aside>

        <div className="detail-main">
          <h1 className="page-title">{game.name}</h1>
          {isRunning && (
            <div className="detail-running" data-testid="detail-running">
              <span className="pulse-dot" aria-hidden="true" /> Running ·{" "}
              <ElapsedTime since={runningEntry.startedAt} />
            </div>
          )}

          <dl className="detail-fields">
            <Field label="Sort name" testId="detail-sort-name">
              {game.sortName || "—"}
            </Field>
            <Field label="Platform" testId="detail-platform">
              {game.platform?.name || "—"}
            </Field>
            <Field label="Status" testId="detail-status">
              {game.status?.name || "—"}
            </Field>
            <Field label="Rating" testId="detail-rating">
              {game.rating != null ? `${game.rating} / 5` : "Unrated"}
            </Field>
            <Field label="Favorite" testId="detail-favorite">
              {game.favorite ? "Yes" : "No"}
            </Field>
            <Field label="Hidden" testId="detail-hidden">
              {game.hidden ? "Yes" : "No"}
            </Field>
            <Field label="Release date" testId="detail-release">
              {game.releaseDate || "—"}
            </Field>
            <Field label="Developer" testId="detail-developer">
              {game.developer?.name || "—"}
            </Field>
            <Field label="Publisher" testId="detail-publisher">
              {game.publisher?.name || "—"}
            </Field>
            <Field label="Series" testId="detail-series">
              {game.series?.name || "—"}
            </Field>
            <Field label="Categories" testId="detail-categories">
              {game.categories && game.categories.length
                ? game.categories.map(c => c.name).join(", ")
                : "—"}
            </Field>
            {game.imported && (
              <Field label="Imported from" testId="detail-imported">
                {String(game.imported.source).replace(/^rom:(.+)$/, "ROM scan · $1")}
                {game.imported.externalId ? ` · ${game.imported.externalId}` : ""}
              </Field>
            )}
            <Field label="Source" testId="detail-source">
              {game.source || "—"}
            </Field>
            <Field label="Playtime" testId="detail-playtime">
              {playtime}
            </Field>
            <Field label="Play count" testId="detail-play-count">
              {game.playCount}
            </Field>
            <Field label="Last played" testId="detail-last-played">
              {game.lastPlayedAt ? formatTimestamp(game.lastPlayedAt) : "Never"}
            </Field>
            <Field label="Added" testId="detail-created">
              {formatTimestamp(game.createdAt)}
            </Field>
            <Field label="Updated" testId="detail-updated">
              {formatTimestamp(game.updatedAt)}
            </Field>
          </dl>

          <div className="detail-section">
            <h2 className="detail-heading">Genres</h2>
            <Chips items={game.genres} testId="detail-genres" empty="No genres" />
          </div>
          <div className="detail-section">
            <h2 className="detail-heading">Tags</h2>
            <Chips items={game.tags} testId="detail-tags" empty="No tags" />
          </div>
          <div className="detail-section">
            <h2 className="detail-heading">Features</h2>
            <Chips items={game.features} testId="detail-features" empty="No features" />
          </div>

          <div className="detail-section">
            <h2 className="detail-heading">Notes</h2>
            {game.notes ? (
              <p className="detail-notes" data-testid="detail-notes">
                {game.notes}
              </p>
            ) : (
              <span className="muted-text">No notes yet</span>
            )}
          </div>

          <div className="detail-section">
            <h2 className="detail-heading">Links</h2>
            {game.links.length === 0 ? (
              <span className="muted-text">No links</span>
            ) : (
              <ul className="detail-links" data-testid="detail-links">
                {game.links.map(link => (
                  <li key={link.id}>
                    <span className="chip chip-soft">{link.kind}</span>{" "}
                    <a href={link.url} target="_blank" rel="noreferrer">
                      {link.label || link.url}
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="detail-section">
            <h2 className="detail-heading">Launch configuration</h2>
            {game.launchConfig ? (
              <dl className="detail-fields" data-testid="detail-launch-config">
                <Field label="Runner">{game.launchConfig.runner}</Field>
                <Field label="Executable">{game.launchConfig.executable || "—"}</Field>
                <Field label="Arguments">{game.launchConfig.args || "—"}</Field>
                <Field label="Working dir">{game.launchConfig.workingDir || "—"}</Field>
                <Field label="Prefix">{game.launchConfig.prefix || "—"}</Field>
              </dl>
            ) : (
              <span className="muted-text" data-testid="detail-no-launch-config">
                No launch configuration yet
              </span>
            )}
          </div>

          <div className="detail-section ach-tab-surface" data-testid="detail-achievements">
            <h2 className="detail-heading">Achievements</h2>
            <GameUpdates gameId={game.id} />
            <GameAchievements gameId={game.id} />
            <GoldBergCard gameId={game.id} />
          </div>

          {steamAppidFromLinks(game.links) && (
            <div className="detail-section" data-testid="detail-steam">
              <h2 className="detail-heading">Steam live</h2>
              <SteamExtras appid={steamAppidFromLinks(game.links)} />
            </div>
          )}

          <RelatedGames gameId={game.id} />

          <YourHltb name={game.name} />
          <SystemRequirements gameId={game.id} />

          <div className="detail-section">
            <h2 className="detail-heading">Play sessions</h2>
            {game.sessions.length === 0 ? (
              <span className="muted-text">No play sessions recorded yet</span>
            ) : (
              <ul className="detail-links">
                {game.sessions.map(session => (
                  <li key={session.id}>
                    {formatTimestamp(session.startedAt)} · {formatPlaytime(session.seconds)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <GameForm
        open={editing}
        initial={game}
        lookups={lookups}
        onClose={() => setEditing(false)}
        onSubmit={handleUpdate}
        onArtworkChanged={load}
      />

      <LaunchOptions
        open={showLaunchOptions}
        game={game}
        onClose={() => setShowLaunchOptions(false)}
        onSaved={async () => {
          setShowLaunchOptions(false);
          await load();
        }}
      />
    </article>
  );
}
