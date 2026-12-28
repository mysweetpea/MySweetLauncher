import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  FolderOpen,
  Gamepad2,
  Info,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  X,
} from "lucide-react";
import { useSetting } from "./useSetting.js";
import { cleanError } from "./GameForm.jsx";
import { STORE_LOGO_PATHS } from "./storeLogos.mjs";
import { artworkUrl } from "./smartCollections.mjs";
import { formatPlaytime } from "./playtimeFormat.mjs";

const api = () => window.electron.msp.emulation;
const launchApi = () => window.electron.msp.launch;

const PLATFORM_META = {
  ps1: { code: "PS1", brand: "playstation" },
  ps2: { code: "PS2", brand: "playstation" },
  ps3: { code: "PS3", brand: "playstation" },
  psp: { code: "PSP", brand: "playstation" },
  gamecube: { code: "GC", brand: "nintendo" },
  wii: { code: "WII", brand: "nintendo" },
  gb: { code: "GB", brand: "nintendo" },
  gbc: { code: "GBC", brand: "nintendo" },
  gba: { code: "GBA", brand: "nintendo" },
  nds: { code: "NDS", brand: "nintendo" },
  "3ds": { code: "3DS", brand: "nintendo" },
  switch: { code: "SWITCH", brand: "nintendo" },
  xbox360: { code: "X360", brand: "xbox" },
};

function metaFor(platform) {
  return PLATFORM_META[platform.key] || { code: String(platform.key || "").slice(0, 5).toUpperCase(), brand: "generic" };
}

function playStateLabel(seconds) {
  const played = Number(seconds) || 0;
  return played > 0 ? `${formatPlaytime(played)} played` : "Not played yet";
}

function BrandMark({ brand, size = 20 }) {
  const path = STORE_LOGO_PATHS[brand];
  if (!path) return <Gamepad2 size={size} aria-hidden="true" />;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function Emblem({ platform, size = "md" }) {
  const meta = metaFor(platform);
  return (
    <span className={`emu-emblem emu-emblem-${size}`} data-brand={meta.brand} aria-hidden="true">
      <BrandMark brand={meta.brand} size={size === "lg" ? 16 : 14} />
      <span className="emu-emblem-code">{meta.code}</span>
    </span>
  );
}

function ProfileModal({ platform, onClose, onSaved }) {
  const profile = platform.profile || {};
  const meta = metaFor(platform);
  const [form, setForm] = useState({
    name: profile.name || platform.emulatorName || "",
    executable: profile.executable || "",
    argsTemplate: profile.argsTemplate || platform.argsTemplate || "{rom}",
    configDir: profile.configDir || "",
    saveDirs: (profile.saveDirs || []).join("\n"),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const closeRef = useRef(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = event => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const bind = key => ({
    value: form[key],
    onChange: event => setForm(prev => ({ ...prev, [key]: event.target.value })),
  });

  const browseFile = async () => {
    try {
      const picked = await launchApi().pickExecutable();
      if (picked) setForm(prev => ({ ...prev, executable: picked }));
    } catch (e) {
      setError(cleanError(e));
    }
  };
  const browseConfig = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (picked) setForm(prev => ({ ...prev, configDir: picked }));
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const next = await api().saveProfile(platform.key, {
        name: form.name,
        executable: form.executable,
        argsTemplate: form.argsTemplate,
        configDir: form.configDir,
        saveDirs: form.saveDirs
          .split(/\r?\n/)
          .map(line => line.trim())
          .filter(Boolean),
      });
      onSaved(next.platforms);
      onClose();
    } catch (e) {
      setError(cleanError(e));
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop emu-modal-layer"
      onMouseDown={event => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="modal emu-modal"
        data-testid="emu-profile-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="emu-profile-title"
      >
        <div className="emu-modal-head">
          <div className="emu-modal-identity" data-brand={meta.brand}>
            <Emblem platform={platform} size="lg" />
            <div>
              <h2 id="emu-profile-title">{platform.name}</h2>
              <p>{platform.emulatorName} emulator profile</p>
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="emu-icon-btn"
            aria-label="Close"
            data-testid="emu-modal-close"
            onClick={onClose}
            disabled={busy}
          >
            <X size={17} />
          </button>
        </div>

        <div className="modal-body emu-form">
          <p className="emu-modal-note">
            MySweetLauncher substitutes the ROM path into the arguments below and starts the binary when you press
            Play. Profiles are saved per console; a game’s own Launch options can still override them.
          </p>

          <div className="emu-form-grid">
            <label className="field field-wide">
              <span>Emulator name</span>
              <input data-testid="emu-name" placeholder={platform.emulatorName || "DuckStation"} spellCheck={false} {...bind("name")} />
            </label>

            <label className="field field-wide">
              <span>Binary</span>
              <div className="emu-path-field">
                <input
                  data-testid="emu-executable"
                  placeholder={`/usr/bin/${(platform.emulatorName || "emulator").toLowerCase()}`}
                  spellCheck={false}
                  {...bind("executable")}
                />
                <button type="button" className="btn btn-sm" data-testid="emu-browse-executable" onClick={browseFile}>
                  Browse…
                </button>
              </div>
              <small className="muted-text emu-field-note">Leave blank to clear this console’s emulator.</small>
            </label>

            <label className="field field-wide">
              <span>Arguments template</span>
              <input
                data-testid="emu-args"
                placeholder="-batch {rom}"
                spellCheck={false}
                className="emu-mono-input"
                {...bind("argsTemplate")}
              />
              <small className="muted-text emu-placeholder-note">
                Placeholders: <code>{"{rom}"}</code> for the ROM file, <code>{"{romdir}"}</code> for its folder,{" "}
                <code>{"{config}"}</code> for the config folder.
              </small>
            </label>

            <label className="field field-wide">
              <span>Config folder <em>optional</em></span>
              <div className="emu-path-field">
                <input
                  data-testid="emu-config"
                  placeholder="Leave empty for the emulator default"
                  spellCheck={false}
                  {...bind("configDir")}
                />
                <button type="button" className="btn btn-sm" onClick={browseConfig}>
                  Browse…
                </button>
              </div>
            </label>

            <label className="field field-wide">
              <span>Save folders <em>optional, one per line</em></span>
              <textarea
                data-testid="emu-savedirs"
                rows={2}
                spellCheck={false}
                placeholder="Leave empty for the emulator default"
                {...bind("saveDirs")}
              />
            </label>
          </div>

          {error && (
            <div className="form-error" data-testid="emu-save-error">
              {error}
            </div>
          )}
        </div>

        <div className="emu-modal-foot">
          <div className="emu-modal-foot-actions">
            <button type="button" className="btn" onClick={onClose} data-testid="emu-cancel" disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" data-testid="emu-save" disabled={busy} onClick={save}>
              {busy && <Loader2 size={14} className="emu-spin" aria-hidden="true" />}
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function ConsolePanel({ platform, onClose, onEdit, onOpenGame }) {
  const meta = metaFor(platform);
  const [games, setGames] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [launching, setLaunching] = useState("");
  const [launched, setLaunched] = useState("");
  const [savesNote, setSavesNote] = useState("");
  const [failedCovers, setFailedCovers] = useState(() => new Set());
  const closeRef = useRef(null);
  const ready = Boolean(platform.profile && platform.profile.executable);

  useEffect(() => {
    let alive = true;
    api()
      .consoleGames(platform.key)
      .then(list => {
        if (alive) setGames(Array.isArray(list) ? list : []);
      })
      .catch(e => {
        if (alive) {
          setGames(null);
          setError(cleanError(e));
        }
      });
    return () => {
      alive = false;
    };
  }, [platform.key]);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = event => {
      if (event.key === "Escape" && !launching) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [launching, onClose]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!games) return [];
    return q ? games.filter(game => game.name.toLowerCase().includes(q)) : games;
  }, [games, filter]);

  const play = async game => {
    if (!ready || game.missing || launching) return;
    setLaunching(game.id);
    setError("");
    setLaunched("");
    setSavesNote("");
    let started = false;
    try {
      await launchApi().play(game.id);
      setLaunched(game.name);
      started = true;
    } catch (e) {
      setError(cleanError(e));
    }
    if (started) {
      // Refresh playtime/missing state without letting a read failure look like a launch failure.
      try {
        const list = await api().consoleGames(platform.key);
        if (Array.isArray(list)) setGames(list);
      } catch {}
    }
    setLaunching("");
  };

  const openSavesHere = async () => {
    setError("");
    setSavesNote("");
    try {
      const result = await api().openSaves(platform.key);
      setSavesNote(`Opened saves folder: ${result.opened}`);
    } catch (e) {
      setError(cleanError(e));
    }
  };

  return (
    <div
      className="emu-panel-layer"
      onMouseDown={event => {
        if (event.target === event.currentTarget && !launching) onClose();
      }}
    >
      <aside
        className="emu-panel"
        data-testid="emu-console-panel"
        data-brand={meta.brand}
        role="dialog"
        aria-modal="true"
        aria-labelledby="emu-panel-title"
      >
        <header className="emu-panel-head">
          <div className="emu-panel-title-wrap">
            <Emblem platform={platform} size="lg" />
            <div className="emu-panel-titles">
              <h2 id="emu-panel-title">{platform.name}</h2>
              <p>
                {platform.games} {platform.games === 1 ? "game" : "games"}
                {platform.missing > 0 ? `, ${platform.missing} missing` : ""}
                {", "}
                {ready ? platform.profile.name || platform.emulatorName : "no emulator set"}
              </p>
            </div>
          </div>
          <div className="emu-panel-head-actions">
            <button type="button" className="emu-ghost-btn" data-testid="emu-panel-saves" onClick={openSavesHere} title="Open saves folder">
              <FolderOpen size={14} />
              <span>Saves</span>
            </button>
            <button type="button" className="emu-ghost-btn" data-testid="emu-panel-edit" onClick={onEdit}>
              <Settings2 size={14} />
              <span>{ready ? "Edit profile" : "Set up emulator"}</span>
            </button>
            <button
              ref={closeRef}
              type="button"
              className="emu-icon-btn"
              data-testid="emu-console-close"
              aria-label="Close console"
              onClick={onClose}
              disabled={Boolean(launching)}
            >
              <X size={17} />
            </button>
          </div>
        </header>

        {!ready && (
          <div className="emu-panel-setup">
            <Info size={15} aria-hidden="true" />
            <p role="status">Set up an emulator for {platform.name} to launch these games.</p>
            <button type="button" className="btn btn-sm btn-primary" onClick={onEdit}>
              Set up emulator
            </button>
          </div>
        )}

        {error && (
          <div className="form-error emu-panel-error" data-testid="emu-panel-error">
            {error}
          </div>
        )}
        {launched && (
          <p className="emu-panel-note" data-testid="emu-panel-note" role="status">
            Started {launched}
            {platform.profile && platform.profile.name ? ` in ${platform.profile.name}` : ""}.
          </p>
        )}
        {savesNote && (
          <p className="emu-panel-note" data-testid="emu-panel-saves-note" role="status">
            {savesNote}
          </p>
        )}

        <div className="emu-panel-tools">
          <label className="emu-panel-search">
            <Search size={14} aria-hidden="true" />
            <input
              data-testid="emu-panel-filter"
              value={filter}
              onChange={event => setFilter(event.target.value)}
              placeholder={`Filter ${platform.name} games`}
              aria-label={`Filter ${platform.name} games`}
              spellCheck={false}
            />
            {filter && (
              <button type="button" aria-label="Clear filter" onClick={() => setFilter("")}>
                <X size={13} />
              </button>
            )}
          </label>
          <span className="emu-panel-shown">
            {games === null ? "Loading…" : `${filtered.length} of ${games.length}`}
          </span>
        </div>

        <div className="emu-panel-body">
          {games === null ? (
            error ? (
              <div className="emu-panel-empty">
                <AlertTriangle size={26} aria-hidden="true" />
                <p>Could not load games for this console.</p>
              </div>
            ) : (
              <div className="emu-panel-loading" aria-live="polite">
                <Loader2 size={18} className="emu-spin" aria-hidden="true" />
                Loading games…
              </div>
            )
          ) : filtered.length === 0 ? (
            <div className="emu-panel-empty">
              <Gamepad2 size={26} aria-hidden="true" />
              <p>{games.length === 0 ? `No ${platform.name} games in your library yet.` : `No games match “${filter}”.`}</p>
              {games.length === 0 && (
                <span>Add a ROM folder on the Emulation page and run Scan ROMs to add them.</span>
              )}
            </div>
          ) : (
            <div className="emu-game-grid">
              {filtered.map(game => {
                const showCover = game.cover && !failedCovers.has(game.id);
                return (
                  <article className={`emu-game${game.missing ? " is-missing" : ""}`} key={game.id} data-testid="emu-game">
                    <button
                      type="button"
                      className="emu-game-art"
                      onClick={() => onOpenGame(game.id)}
                      aria-label={`Open ${game.name} in Library`}
                      title="Open in Library"
                    >
                      {showCover ? (
                        <img
                          src={artworkUrl(game, "cover")}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={() =>
                            setFailedCovers(prev => {
                              const next = new Set(prev);
                              next.add(game.id);
                              return next;
                            })
                          }
                        />
                      ) : (
                        <span className="emu-game-fallback" data-brand={meta.brand}>
                          <BrandMark brand={meta.brand} size={22} />
                          <b>{meta.code}</b>
                        </span>
                      )}
                      {game.missing && <span className="emu-game-missing">Missing</span>}
                    </button>
                    <div className="emu-game-info">
                      <h3 className="emu-game-name" title={game.name}>
                        {game.name}
                      </h3>
                      <p className="emu-game-meta">
                        {game.missing ? "File missing" : playStateLabel(game.playtimeSeconds)}
                      </p>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm emu-game-play"
                        data-testid="emu-game-play"
                        disabled={!ready || game.missing || Boolean(launching)}
                        title={!ready ? "Set up an emulator first" : game.missing ? "ROM file is missing" : `Play ${game.name}`}
                        onClick={() => play(game)}
                      >
                        {launching === game.id ? (
                          <Loader2 size={13} className="emu-spin" aria-hidden="true" />
                        ) : (
                          <Play size={13} aria-hidden="true" />
                        )}
                        {launching === game.id ? "Starting…" : "Play"}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}

function ConsoleCard({ platform, index, onOpen, onEdit, onSaves }) {
  const meta = metaFor(platform);
  const profile = platform.profile;
  const ready = Boolean(profile && profile.executable);
  const [failedCovers, setFailedCovers] = useState(() => new Set());
  const covers = (Array.isArray(platform.covers) ? platform.covers : []).filter(cover => !failedCovers.has(cover.id));
  const executableName = ready
    ? String(profile.executable).split(/[\\/]/).filter(Boolean).pop() || profile.executable
    : "";
  return (
    <article
      className={`emu-card${platform.games ? "" : " is-empty"}`}
      data-testid={`emu-row-${platform.key}`}
      data-brand={meta.brand}
      style={{ "--emu-i": Math.min(index, 11) }}
    >
      <button
        type="button"
        className="emu-card-main"
        data-testid={`emu-open-${platform.key}`}
        onClick={() => onOpen(platform)}
        aria-label={`Open ${platform.name}, ${platform.games} ${platform.games === 1 ? "game" : "games"}${
          platform.missing > 0 ? `, ${platform.missing} missing` : ""
        }, ${ready ? profile.name || platform.emulatorName : "no emulator set"}`}
      >
        <span className="emu-card-art">
          <span className="emu-card-art-glow" aria-hidden="true" />
          <span className="emu-emblem emu-emblem-card" data-brand={meta.brand} aria-hidden="true">
            <BrandMark brand={meta.brand} size={21} />
            <span className="emu-emblem-code">{meta.code}</span>
          </span>
          {covers.length > 0 && (
            <span className="emu-card-fan" aria-hidden="true">
              {covers.map((cover, i) => (
                <img
                  key={cover.id}
                  src={artworkUrl({ id: cover.id, updatedAt: cover.updatedAt }, "cover")}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  style={{ "--fan-i": i }}
                  onError={() =>
                    setFailedCovers(prev => {
                      const next = new Set(prev);
                      next.add(cover.id);
                      return next;
                    })
                  }
                />
              ))}
            </span>
          )}
        </span>
        <span className="emu-card-body">
          <span className="emu-card-title-row">
            <span className="emu-card-name">{platform.name}</span>
            <ChevronRight size={15} className="emu-card-chev" aria-hidden="true" />
          </span>
          <span className="emu-card-meta">
            <span className="emu-card-count">
              {platform.games} {platform.games === 1 ? "game" : "games"}
            </span>
            {platform.missing > 0 && <span className="emu-card-missing">{platform.missing} missing</span>}
            <span className={`emu-card-emu${ready ? "" : " is-missing"}`}>
              {ready ? <Check size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
              <span className="emu-card-emu-label">
                {ready ? profile.name || platform.emulatorName : "No emulator set"}
              </span>
            </span>
          </span>
          <span className="emu-card-path" title={ready ? profile.executable : `Default emulator: ${platform.emulatorName}`}>
            {ready ? executableName : `Default emulator: ${platform.emulatorName}`}
          </span>
        </span>
      </button>
      <div className="emu-card-foot">
        <div className="emu-card-actions">
          <button
            type="button"
            className="emu-ghost-btn emu-ghost-sm"
            data-testid={`emu-saves-${platform.key}`}
            onClick={onSaves}
            title="Open saves folder"
            aria-label={`Open ${platform.name} saves folder`}
          >
            <FolderOpen size={13} aria-hidden="true" />
            <span>Saves</span>
          </button>
          <button
            type="button"
            className="emu-ghost-btn emu-ghost-sm"
            data-testid={`emu-edit-${platform.key}`}
            onClick={onEdit}
            title={ready ? "Edit emulator profile" : `Set up ${platform.emulatorName}`}
            aria-label={ready ? `Edit ${platform.name} emulator profile` : `Set up ${platform.name} emulator`}
          >
            <Settings2 size={13} aria-hidden="true" />
            <span>Edit</span>
          </button>
        </div>
      </div>
    </article>
  );
}

export function EmulationPage({ query = "" } = {}) {
  const navigate = useNavigate();
  const [roots, setRoots] = useSetting("mspRomRoots", ["/mnt/cloudstorage/roms"]);
  const [rootInput, setRootInput] = useState("");
  const [platforms, setPlatforms] = useState(null);
  const [suggestedRoots, setSuggestedRoots] = useState([]);
  const [busy, setBusy] = useState("");
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState(null);
  const [consolePlatform, setConsolePlatform] = useState(null);

  const applyState = useCallback(state => {
    if (state && Array.isArray(state.platforms)) setPlatforms(state.platforms);
    if (state && Array.isArray(state.suggestedRoots)) setSuggestedRoots(state.suggestedRoots);
  }, []);

  const refresh = useCallback(async () => {
    try {
      applyState(await api().state());
    } catch (e) {
      setError(cleanError(e));
    }
  }, [applyState]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Keep the open console panel in sync with fresh scan/profile results.
  useEffect(() => {
    if (!consolePlatform || !platforms) return;
    const next = platforms.find(item => item.key === consolePlatform.key);
    if (next && next !== consolePlatform) setConsolePlatform(next);
  }, [platforms, consolePlatform]);

  const addRoot = value => {
    const dir = String(value || "").trim();
    if (!dir) return;
    setRoots(roots.includes(dir) ? roots : [...roots, dir]);
    setRootInput("");
    setSummary(null);
  };

  const browseRoot = async () => {
    try {
      const picked = await launchApi().pickDirectory();
      if (picked) addRoot(picked);
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const scan = async () => {
    setBusy("scan");
    setError("");
    setNotice("");
    try {
      const result = await api().scan({ roots });
      setSummary(result);
      applyState(result);
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy("");
    }
  };

  const autodetect = async () => {
    setBusy("detect");
    setError("");
    setNotice("");
    try {
      const result = await api().autodetect();
      applyState(result);
      setNotice(
        result.updated.length
          ? `Detected and saved emulator profiles for ${result.updated.length} console${result.updated.length === 1 ? "" : "s"}.`
          : "No new emulators found. Set a binary manually if yours is in a custom location."
      );
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setBusy("");
    }
  };

  const openSaves = async platform => {
    setNotice("");
    setError("");
    try {
      const result = await api().openSaves(platform.key);
      setNotice(`Opened saves folder: ${result.opened}`);
    } catch (e) {
      setError(cleanError(e));
    }
  };

  const q = String(query || "").trim().toLowerCase();
  const ordered = useMemo(
    () =>
      platforms
        ? [...platforms]
            .filter(p => !q || [p.name, p.emulatorName, p.key].join(" ").toLowerCase().includes(q))
            .sort((a, b) => (b.games || 0) - (a.games || 0) || a.name.localeCompare(b.name))
        : [],
    [platforms, q]
  );

  const stats = useMemo(() => {
    const list = platforms || [];
    return {
      totalGames: list.reduce((sum, p) => sum + (p.games || 0), 0),
      consolesWithGames: list.filter(p => (p.games || 0) > 0).length,
      ready: list.filter(p => p.profile && p.profile.executable).length,
      missing: list.reduce((sum, p) => sum + (p.missing || 0), 0),
    };
  }, [platforms]);

  const missingEmulators = (platforms || []).filter(p => (p.games || 0) > 0 && !(p.profile && p.profile.executable)).length;
  const addableSuggestions = suggestedRoots.filter(dir => !roots.includes(dir));

  return (
    <article className="page page-wide emu-page" data-testid="emulation-page">
      <header className="emu-hero">
        <div className="emu-hero-copy">
          <h1 className="emu-title">Emulation</h1>
          <p className="emu-lede">
            Pick a console to browse its games and launch them. Each console runs through its own emulator profile;
            ROM folders are only ever scanned read-only.
          </p>
          <div className="emu-hero-stats" aria-label="Emulation summary">
            <span className="emu-stat">
              <b>{stats.totalGames}</b>
              <span>ROM games</span>
            </span>
            <span className="emu-stat">
              <b>{stats.consolesWithGames}</b>
              <span>console {stats.consolesWithGames === 1 ? "type" : "types"} with games</span>
            </span>
            <span className="emu-stat">
              <b>{stats.ready}</b>
              <span>of {(platforms || []).length} emulators ready</span>
            </span>
            {stats.missing > 0 && (
              <span className="emu-stat is-warn">
                <b>{stats.missing}</b>
                <span>missing files</span>
              </span>
            )}
            {missingEmulators > 0 && (
              <span className="emu-stat is-warn">
                <b>{missingEmulators}</b>
                <span>consoles need setup</span>
              </span>
            )}
          </div>
        </div>
        <div className="emu-hero-actions">
          <button className="btn emu-btn-quiet" data-testid="emu-autodetect" onClick={autodetect} disabled={busy === "detect"}>
            {busy === "detect" ? <Loader2 size={14} className="emu-spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
            {busy === "detect" ? "Detecting…" : "Detect emulators"}
          </button>
          <button
            className="btn btn-primary emu-btn-scan"
            data-testid="emu-scan"
            onClick={scan}
            disabled={busy === "scan" || roots.length === 0}
            title={roots.length === 0 ? "Add a ROM folder first" : "Scan the ROM folders for games"}
          >
            {busy === "scan" ? <Loader2 size={14} className="emu-spin" aria-hidden="true" /> : <Search size={14} aria-hidden="true" />}
            {busy === "scan" ? "Scanning…" : "Scan ROMs"}
          </button>
        </div>
      </header>

      {error && (
        <div className="form-error emu-inline-error" data-testid="emu-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <p className="emu-notice" data-testid="emu-notice" role="status">
          <Info size={14} aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}

      <section className={`emu-sources${roots.length === 0 ? " is-empty" : ""}`} data-testid="emu-roots" aria-labelledby="emu-roots-title">
        <div className="emu-sources-head">
          <div className="emu-sources-title">
            <span className="emu-icon-plate" aria-hidden="true">
              <FolderOpen size={17} />
            </span>
            <div>
              <h2 id="emu-roots-title">ROM folders</h2>
              <p>
                Each subfolder is a console folder: <code>ps1</code>, <code>ps3</code>, <code>switch</code>,{" "}
                <code>3ds</code>, <code>wii</code>, <code>gb-gba</code>, <code>ds</code>, <code>xbox360</code>.
              </p>
            </div>
          </div>
          <span className="emu-sources-count">
            {roots.length} {roots.length === 1 ? "folder" : "folders"}
          </span>
        </div>

        <div className="emu-roots">
          {roots.map(dir => (
            <div className="emu-root" key={dir} data-testid="emu-root">
              <FolderOpen size={14} aria-hidden="true" />
              <code title={dir}>{dir}</code>
              <button
                type="button"
                className="emu-icon-btn emu-root-remove"
                data-testid="emu-root-remove"
                aria-label={`Remove ${dir}`}
                title="Remove folder"
                onClick={() => {
                  setRoots(roots.filter(item => item !== dir));
                  setSummary(null);
                }}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>

        {addableSuggestions.length > 0 && (
          <div className="emu-suggest" data-testid="emu-suggestions">
            <span className="emu-suggest-label">Detected ROM folder</span>
            {addableSuggestions.map(dir => (
              <button
                type="button"
                className="emu-suggest-btn"
                key={dir}
                data-testid="emu-suggest-root"
                onClick={() => addRoot(dir)}
              >
                <Plus size={13} aria-hidden="true" />
                <span>Add</span>
                <code>{dir}</code>
              </button>
            ))}
          </div>
        )}

        <div className="emu-add-root">
          <div className="emu-add-root-field">
            <FolderOpen size={14} aria-hidden="true" />
            <input
              data-testid="emu-root-input"
              value={rootInput}
              placeholder="/path/to/roms"
              spellCheck={false}
              aria-label="Add a ROM folder"
              onChange={event => setRootInput(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addRoot(rootInput);
                }
              }}
            />
          </div>
          <button type="button" className="btn btn-sm" data-testid="emu-root-add" onClick={() => addRoot(rootInput)}>
            <Plus size={13} aria-hidden="true" />
            Add
          </button>
          <button type="button" className="btn btn-sm emu-btn-quiet" data-testid="emu-root-browse" onClick={browseRoot}>
            Browse…
          </button>
        </div>

        {summary && (
          <div className="import-report emu-summary" data-testid="emu-scan-summary">
            <p className="import-summary-line emu-scan-line" data-testid="emu-scan-line">
              Found <strong>{summary.total}</strong> ROM games — imported <strong>{summary.imported}</strong> · linked to
              existing <strong>{summary.linked}</strong> · already in library <strong>{summary.existing}</strong> · flagged
              missing <strong>{summary.missing}</strong>
            </p>
            <div className="emu-scan-platforms" data-testid="emu-scan-platforms">
              {Object.entries(summary.perPlatform || {}).length === 0 ? (
                <span className="emu-scan-chip">No ROM games found</span>
              ) : (
                Object.entries(summary.perPlatform || {}).map(([key, count]) => {
                  const platform = (summary.platforms || []).find(item => item.key === key);
                  return (
                    <span className="emu-scan-chip" key={key}>
                      {platform ? platform.name : key}: {count}
                    </span>
                  );
                })
              )}
            </div>
            {summary.warnings.length > 0 && (
              <ul className="import-warnings emu-scan-warnings" data-testid="emu-scan-warnings">
                {summary.warnings.slice(0, 8).map(warning => (
                  <li key={warning}>{warning}</li>
                ))}
                {summary.warnings.length > 8 && <li>…and {summary.warnings.length - 8} more</li>}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="emu-shelf" data-testid="emu-platforms" aria-labelledby="emu-shelf-title">
        <div className="emu-shelf-head">
          <div>
            <h2 id="emu-shelf-title">Your consoles</h2>
            <p>Open a console to browse its games. Edit its emulator profile without leaving this page.</p>
          </div>
          {platforms && (
            <span className="emu-shelf-count">
              {q ? `${ordered.length} of ${platforms.length}` : `${platforms.length} consoles`}
            </span>
          )}
        </div>

        {!platforms ? (
          <div className="emu-shelf-loading" aria-live="polite">
            <Loader2 size={18} className="emu-spin" aria-hidden="true" />
            Loading consoles…
          </div>
        ) : ordered.length === 0 && q ? (
          <p className="emu-no-match" data-testid="emu-no-match">
            No console matches “{query}”.
          </p>
        ) : (
          <div className="emu-grid">
            {ordered.map((platform, index) => (
              <ConsoleCard
                key={platform.key}
                platform={platform}
                index={index}
                onOpen={setConsolePlatform}
                onEdit={() => setEditing(platform)}
                onSaves={() => openSaves(platform)}
              />
            ))}
          </div>
        )}
      </section>

      {editing && (
        <ProfileModal
          platform={editing}
          onClose={() => setEditing(null)}
          onSaved={next => {
            setPlatforms(next);
            setEditing(null);
          }}
        />
      )}

      {consolePlatform && (
        <ConsolePanel
          key={consolePlatform.key}
          platform={consolePlatform}
          onClose={() => setConsolePlatform(null)}
          onEdit={() => {
            setEditing(consolePlatform);
            setConsolePlatform(null);
          }}
          onOpenGame={id => navigate(`/library/${id}`)}
        />
      )}
    </article>
  );
}
