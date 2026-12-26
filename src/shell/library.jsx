import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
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

function Cover({ game, className }) {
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
    </div>
  );
}

function SelectFilter({ testId, label, value, onChange, options }) {
  return (
    <Select
      className="lib-filter"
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

export function LibraryPage() {
  const navigate = useNavigate();
  const [games, setGames] = useState([]);
  const [lookups, setLookups] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingLibs, setImportingLibs] = useState(false);
  const [view, setView] = useSetting("mspLibraryView", "grid");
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
  const [presetId, setPresetId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [bulkMsg, setBulkMsg] = useState("");
  const [dups, setDups] = useState(null);
  const [recompOpen, setRecompOpen] = useState(false);
  const [coverSize, setCoverSize] = useSetting("mspCoverSize", "medium");
  const [hideNames, setHideNames] = useSetting("mspHideNames", false);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search), 150);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    api()
      .presets()
      .then(setPresets)
      .catch(() => {});
  }, []);

  const applyPreset = preset => {
    setPresetId(preset ? String(preset.id) : "");
    if (preset) {
      setSort(preset.sort || "name");
      setDir(preset.dir === "desc" ? "desc" : "asc");
    }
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

  const anyFilter = Boolean(q || statusId || platformId || genreId || tagId || categoryId || presetId || showHidden);
  const clearFilters = () => {
    setSearch("");
    setQ("");
    setStatusId("");
    setPlatformId("");
    setGenreId("");
    setTagId("");
    setCategoryId("");
    setPresetId("");
    setShowHidden(false);
  };

  const changeSort = id => {
    setSort(id);
    setDir(DESC_FIRST.has(id) ? "desc" : "asc");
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
    <article className="page page-wide" data-testid="library-page">
      <div className="lib-head">
        <div>
          <div className="page-eyebrow">Your library</div>
          <h1 className="page-title">Library</h1>
        </div>
        <div className="lib-head-actions">
          <button className="btn" data-testid="lib-import-libraries" onClick={() => setImportingLibs(true)}>
            Import libraries
          </button>
          <button className="btn" data-testid="lib-import" onClick={() => setImporting(true)}>
            Import from Playnite
          </button>
          <button className="btn" data-testid="lib-mindgame" onClick={() => setMindOpen(true)}>
            Pick for me
          </button>
          <button className="btn" data-testid="lib-verify" onClick={verifyInstall} disabled={verifying}>
            {verifying ? "Checking…" : "Check installed files"}
          </button>
          <button
            className={"btn" + (selectMode ? " active" : "")}
            data-testid="lib-select"
            onClick={() => {
              setSelectMode(!selectMode);
              setSelected(new Set());
              setBulkMsg("");
            }}
          >
            Select
          </button>
          <button className="btn" data-testid="lib-recomp" onClick={() => setRecompOpen(true)}>
            Recomps
          </button>
          <button
            className="btn"
            data-testid="lib-duplicates"
            onClick={() =>
              api()
                .duplicates()
                .then(setDups)
                .catch(e => setError(cleanError(e)))
            }
          >
            Duplicates
          </button>
          <button className="btn btn-primary" data-testid="lib-add" onClick={() => setAdding(true)}>
            Add game
          </button>
        </div>
      </div>

      {presets.length > 0 && (
        <div className="lib-presets" data-testid="lib-presets">
          {presets.map(preset => (
            <button
              key={preset.id}
              type="button"
              className={"btn btn-sm lib-preset" + (presetId === String(preset.id) ? " active" : "")}
              data-testid={`lib-preset-${preset.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
              onClick={() => applyPreset(presetId === String(preset.id) ? null : preset)}
            >
              {preset.name}
            </button>
          ))}
        </div>
      )}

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
        <input
          className="lib-search"
          type="search"
          placeholder="Search library…"
          aria-label="Search library"
          data-testid="lib-search"
          value={search}
          onChange={event => setSearch(event.target.value)}
        />
        <Select
          className="lib-filter"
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
          className="btn btn-sm"
          data-testid="lib-dir"
          aria-label="Sort direction"
          onClick={() => setDir(dir === "asc" ? "desc" : "asc")}
        >
          {dir === "asc" ? "↑ Asc" : "↓ Desc"}
        </button>
        <SelectFilter
          testId="lib-filter-status"
          label="Status"
          value={statusId}
          onChange={setStatusId}
          options={lookups?.completionStatuses || []}
        />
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
        <label className="lib-check">
          <input
            type="checkbox"
            data-testid="lib-show-hidden"
            checked={showHidden}
            onChange={event => setShowHidden(event.target.checked)}
          />
          Show hidden
        </label>
        <div className="lib-view-toggle" role="group" aria-label="View">
          <button
            type="button"
            className={"btn btn-sm" + (view === "grid" ? " active" : "")}
            data-testid="lib-view-grid"
            onClick={() => setView("grid")}
          >
            Grid
          </button>
          <button
            type="button"
            className={"btn btn-sm" + (view === "list" ? " active" : "")}
            data-testid="lib-view-list"
            onClick={() => setView("list")}
          >
            List
          </button>
        </div>
        <Select
          className="lib-filter"
          aria-label="Cover size"
          data-testid="lib-cover-size"
          value={coverSize}
          onChange={event => setCoverSize(event.target.value)}
        >
          <option value="small">Covers: small</option>
          <option value="medium">Covers: medium</option>
          <option value="large">Covers: large</option>
        </Select>
        <label className="lib-check">
          <input
            type="checkbox"
            data-testid="lib-hide-names"
            checked={Boolean(hideNames)}
            onChange={event => setHideNames(event.target.checked)}
          />
          Hide names
        </label>
        <span className="lib-count" data-testid="lib-count">
          {loaded ? `${games.length} ${games.length === 1 ? "game" : "games"}` : "…"}
        </span>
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
          {games.map(game => (
            <button
              key={game.id}
              type="button"
              className={"lib-card" + (selected.has(game.id) ? " selected" : "")}
              data-testid="game-card"
              onClick={() => (selectMode ? toggleSelected(game.id) : navigate(`/library/${game.id}`))}
              onMouseEnter={event => {
                const rect = event.currentTarget.getBoundingClientRect();
                setHover({ game, x: Math.min(rect.right + 10, window.innerWidth - 272), y: Math.max(8, Math.min(rect.top, window.innerHeight - 230)) });
              }}
              onMouseLeave={() => setHover(null)}
            >
              <Cover game={game} />
              {selectMode && (
                <span className="lib-sel-mark" data-testid="card-sel-mark">
                  {selected.has(game.id) ? "✓" : ""}
                </span>
              )}
              <div className="lib-card-body">
                <div className="lib-card-name">{game.name}</div>
                <div className="lib-card-meta">
                  {running[game.id] && (
                    <span className="lib-running" data-testid="card-running">
                      ● Running
                    </span>
                  )}
                  {game.missing && (
                    <span className="lib-missing" data-testid="card-missing">
                      Missing
                    </span>
                  )}
                  {game.platform?.name && <span>{game.platform.name}</span>}
                  {game.status?.name && <span className="lib-badge">{game.status.name}</span>}
                </div>
                <div className="lib-card-sub">
                  {game.rating != null ? `${game.rating} / 5` : "Unrated"} ·{" "}
                  {formatPlaytime(game.playtimeSeconds)}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="lib-list" data-testid="lib-list">
          {games.map(game => (
            <button
              key={game.id}
              type="button"
              className="lib-row"
              data-testid="game-row"
              onClick={() => (selectMode ? toggleSelected(game.id) : navigate(`/library/${game.id}`))}
              onMouseEnter={event => {
                const rect = event.currentTarget.getBoundingClientRect();
                setHover({ game, x: Math.min(rect.right - 280, window.innerWidth - 272), y: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 230)) });
              }}
              onMouseLeave={() => setHover(null)}
            >
              <Cover game={game} className="small" />
              <span className="lib-row-name">
                {game.name}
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
              <span className="lib-row-cell">{game.platform?.name || "—"}</span>
              <span className="lib-row-cell">{game.status?.name || "—"}</span>
              <span className="lib-row-cell">
                {game.rating != null ? `${game.rating}/5` : "—"}
              </span>
              <span className="lib-row-cell">{formatPlaytime(game.playtimeSeconds)}</span>
              <span className="lib-row-cell">{game.releaseDate || "—"}</span>
            </button>
          ))}
        </div>
      )}

      {hover && (
        <div className="lib-hover" data-testid="lib-hover" style={{ left: hover.x, top: hover.y }}>
          <div className="lib-hover-cover">
            {hover.game.cover ? (
              <img src={`msp-artwork://art/${hover.game.id}/cover?v=${encodeURIComponent(hover.game.updatedAt || "")}`} alt="" />
            ) : (
              <span>{hover.game.name.slice(0, 1)}</span>
            )}
          </div>
          <div className="lib-hover-body">
            <div className="lib-hover-name">{hover.game.name}</div>
            <div className="muted-text lib-hover-line" data-testid="lib-hover-meta">
              {hover.game.platform?.name || "—"}
              {hover.game.status?.name ? ` · ${hover.game.status.name}` : ""}
              {hover.game.rating != null ? ` · ${hover.game.rating}/5` : ""}
            </div>
            <div className="muted-text lib-hover-line">
              {formatPlaytime(hover.game.playtimeSeconds)} · {hover.game.playCount || 0}× played
              {hover.game.lastPlayedAt ? ` · last ${String(hover.game.lastPlayedAt).slice(0, 10)}` : ""}
            </div>
            <div className="muted-text lib-hover-line">
              {hover.game.releaseDate || "—"}
              {hover.game.favorite ? " · ★ favourite" : ""}
              {hover.game.missing ? " · ⚠ missing" : ""}
            </div>
          </div>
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
                          navigate(`/library/${g.id}`);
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

          <div className="detail-section" data-testid="detail-achievements">
            <h2 className="detail-heading">Achievements</h2>
            <GameUpdates gameId={game.id} />
            <GoldBergCard gameId={game.id} />
            <GameAchievements gameId={game.id} />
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
