import { beginActivity } from "./integration.mjs";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ChevronRight, Database, FolderOpen, Image as ImageIcon, Info, PenLine, Plus, Search as SearchIcon } from "lucide-react";
import ArtworkSearch, { ARTWORK_KINDS } from "./ArtworkSearch.jsx";
import RunFields, { OptTag, ReqTag, formatBytes } from "./RunFields.jsx";
import { BucketField, ChipRow, DescriptionField, DlcField, PlayStyleField, StoreBuilder, StoreField } from "./editorFields.jsx";
import { getHowToPlay, getIgnGame, searchIgn } from "./discoverApi.mjs";
import { verifiedHowToPlay } from "./enrich.mjs";
import { LIBRARY_CHANGED_EVENT } from "./launchers.mjs";
import { cleanError } from "./GameForm.jsx";
import { imageLoads, normalizeSteamTarget, offerableDataHomes } from "./runHelpers.mjs";
import { listCustomStores } from "./customStores.mjs";
import {
  GENRES,
  MODES,
  STORES,
  TAG_SUGGESTIONS,
  buildSmartCategories,
  genreIcon,
  matchSignature,
  readBucketLearning,
  readBucketOverride,
  recordBucketChoice,
  saveBucketOverride,
  SIGNATURES,
  smartGenreBucket,
  suggestFromMetadata,
} from "./categories.mjs";
import { steamAssetUrls, steamBackgroundCandidates } from "./enrich.mjs";
import { GenreGlyph, ModeGlyph, StoreLogo, SubGlyph } from "./wizardIcons.jsx";
import { PLACEHOLDER_STEAM_APPID, normalizeSteamAppid } from "./steamMatch.mjs";
import Select from "./Select.jsx";

const prettyDate = iso => {
  if (!iso) return "";
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
};

const shortPlatform = name => {
  const rules = [
    [/playstation 5/i, "PS5"], [/playstation 4/i, "PS4"], [/playstation 3/i, "PS3"], [/playstation 2/i, "PS2"],
    [/playstation vita/i, "PS Vita"], [/playstation portable/i, "PSP"], [/^playstation$/i, "PS"],
    [/nintendo switch 2/i, "Switch 2"], [/nintendo switch/i, "Switch"], [/nintendo 3ds/i, "3DS"], [/^nintendo ds$/i, "DS"],
    [/nintendo wii u/i, "Wii U"], [/nintendo wii/i, "Wii"], [/game boy advance/i, "GBA"], [/^game boy/i, "GB"],
    [/xbox series/i, "Xbox Series"], [/xbox one/i, "Xbox One"], [/xbox 360/i, "Xbox 360"], [/^xbox$/i, "Xbox"],
    [/^pc$/i, "PC"], [/mac/i, "Mac"], [/linux/i, "Linux"], [/ios|iphone/i, "iOS"], [/android/i, "Android"],
  ];
  for (const [re, short] of rules) if (re.test(name)) return short;
  return name;
};

const thumbUrl = url => (url ? `${url}${url.includes("?") ? "&" : "?"}width=120` : "");

const bannerUrl = url => (url ? `${url}${url.includes("?") ? "&" : "?"}width=640` : "");

// How many folder-import warnings the summary lists before counting the rest.
const SCAN_IMPORT_WARNING_LIMIT = 8;

// "Not this game" choices persist across scans and wizard sessions; restore from the scan results.
const SCAN_DISMISSED_KEY = "msp:scanDismissed:v1";
const readScanDismissed = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(SCAN_DISMISSED_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter(item => typeof item === "string" && item) : []);
  } catch {
    return new Set();
  }
};
const writeScanDismissed = dismissed => {
  try {
    localStorage.setItem(SCAN_DISMISSED_KEY, JSON.stringify([...dismissed]));
  } catch {}
};

const compactCount = value => {
  const n = Number(value) || 0;
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
};

const subLabelFor = (modeDef, sub) => ((modeDef && modeDef.subs) || []).find(s => s.id === sub)?.label || "";
// Play-style words are shown as cards already; keep them out of the Steam tag list.
const MODE_WORDS = new Set(MODES.flatMap(m => [m.label, ...(m.subs || []).map(s => s.label)]).map(s => s.toLowerCase()));
const firstSubFor = modeId => {
  const def = MODES.find(m => m.id === modeId);
  return def && def.subs && def.subs.length ? def.subs[0].id : "";
};

const emptyRun = () => ({
  runner: "native",
  executable: "",
  args: "",
  protonPath: "",
  installDir: "",
  installSizeBytes: null,
  trackingMode: "folder",
  preLaunch: "",
  postLaunch: "",
  postExit: "",
  prefix: null,
  prefixSource: "",
  prefixCopiedAt: "",
});

const uniqueByCase = list => {
  const seen = new Set();
  const out = [];
  for (const raw of list || []) {
    const name = String(raw || "").trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};

/**
 * Add-game wizard with two sources:
 *  - "metadata": Download Metadata from IGN (every matching title with platforms + release dates),
 *    then pulls SteamDB-style genres/tags/play-style from Steam for the "How you play" confirmation page.
 *  - "custom": a manual entry — the fields you fill yourself, genre/tag chips chosen by hand.
 * "How you play" is a confirmation page: metadata genres/tags are pre-ticked and adjustable; the
 * choices become the game's genres/tags and its Playable: category rows.
 */
// Folder-scan rows show a small banner thumbnail so a 40-row list is scannable by eye.
// Lazy (IntersectionObserver) + queued so a 100-folder scan never fires 100 art searches at once.
const scanBannerCache = new Map();
const scanBannerQueue = [];
let scanBannerActive = 0;

const scanBannerKey = item => `${item.appid || ""}|${item.name}`;
const steamScanHeader = appid =>
  appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg` : "";

async function runScanBannerJob(job) {
  let url = "";
  if (!job.ignoreSteam) {
    let appid = String(job.item.appid || "");
    if (!appid) {
      try {
        const how = await getHowToPlay(job.item.name);
        appid = how && how.appid ? String(how.appid) : "";
      } catch {
        appid = "";
      }
    }
    if (appid) {
      const header = steamScanHeader(appid);
      if (job.item.appid || await imageLoads(header)) url = header;
    }
  }
  if (url) scanBannerCache.set(job.key, url);
  job.resolve(url);
}

function pumpScanBanners() {
  while (scanBannerActive < 4 && scanBannerQueue.length) {
    const job = scanBannerQueue.shift();
    scanBannerActive += 1;
    runScanBannerJob(job).finally(() => {
      scanBannerActive -= 1;
      pumpScanBanners();
    });
  }
}

function loadScanBanner(item, ignoreSteam = false) {
  const key = scanBannerKey(item);
  if (scanBannerCache.has(key)) return Promise.resolve(scanBannerCache.get(key));
  const qkey = `${key}|${ignoreSteam ? "search" : "auto"}`;
  const existing = scanBannerQueue.find(job => job.qkey === qkey);
  if (existing) return existing.promise;
  let resolve;
  const promise = new Promise(res => { resolve = res; });
  scanBannerQueue.push({ qkey, key, item, ignoreSteam, resolve, promise });
  pumpScanBanners();
  return promise;
}

function ScanBanner({ item }) {
  const key = scanBannerKey(item);
  const direct = steamScanHeader(item.appid);
  const [src, setSrc] = useState(() => scanBannerCache.get(key) ?? direct);
  const [visible, setVisible] = useState(false);
  const [searchOnly, setSearchOnly] = useState(false);
  const holder = useRef(null);

  useEffect(() => {
    const cached = scanBannerCache.get(key);
    if (cached !== undefined) {
      setSrc(cached);
      return undefined;
    }
    setSrc(direct);
    setSearchOnly(false);
    const node = holder.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return undefined;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "240px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [key, direct]);

  useEffect(() => {
    if (!visible || src) return undefined;
    let alive = true;
    loadScanBanner(item, searchOnly).then(url => {
      if (alive && url) setSrc(url);
    });
    return () => { alive = false; };
  }, [visible, src, key, searchOnly]);

  return (
    <span className="fscan-banner" aria-hidden="true" ref={holder}>
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            if (src === direct) {
              setVisible(true);
              setSearchOnly(true);
              setSrc("");
              return;
            }
            scanBannerCache.delete(key);
            setSrc("");
          }}
        />
      ) : (
        <ImageIcon size={17} />
      )}
    </span>
  );
}

export default function AddGameWizard({ open, onClose, onCreated, onImported }) {
  const [step, setStep] = useState(0);
  const [source, setSource] = useState("metadata");
  const [name, setName] = useState("");
  const [lookup, setLookup] = useState({ loading: false, results: null, error: "" });
  const [meta, setMeta] = useState(null);
  const [metaLoading, setMetaLoading] = useState(false);
  const [howtoLoading, setHowtoLoading] = useState(false);
  const [genreOptions, setGenreOptions] = useState([]);
  const [tagOptions, setTagOptions] = useState([]);
  const [genreNames, setGenreNames] = useState(() => new Set());
  const [tagNames, setTagNames] = useState(() => new Set());
  const [tagVotes, setTagVotes] = useState(null);
  const [addedTags, setAddedTags] = useState([]);
  const [addedGenres, setAddedGenres] = useState([]);
  const [releaseDate, setReleaseDate] = useState("");
  const [developer, setDeveloper] = useState("");
  const [publisher, setPublisher] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState("");
  const [sub, setSub] = useState("");
  const [stores, setStores] = useState(() => ["other"]);
  const [customStores, setCustomStores] = useState(() => listCustomStores());
  const [version, setVersion] = useState("");
  const [dlc, setDlc] = useState("");
  const [dlcOptions, setDlcOptions] = useState([]);
  const [dlcSelected, setDlcSelected] = useState(new Set());
  const [bucketOverride, setBucketOverride] = useState("");
  const [learnRevision, setLearnRevision] = useState(0);
  const [artIcon, setArtIcon] = useState("");
  const [artCover, setArtCover] = useState("");
  const [artBackground, setArtBackground] = useState("");
  const [run, setRun] = useState(emptyRun);
  const [runCheck, setRunCheck] = useState({ ok: false, state: "empty", message: "" });
  const [scanRoots, setScanRoots] = useState([]);
  const [scanFree, setScanFree] = useState({});
  const [scanPhase, setScanPhase] = useState("idle");
  const [scanData, setScanData] = useState(null);
  const [scanSelected, setScanSelected] = useState(() => new Set());
  // already-in-library rows the user explicitly opted into adding as separate Folder Scan entries
  const [scanAddAnyway, setScanAddAnyway] = useState(() => new Set());
  const [scanExe, setScanExe] = useState({});
  const [scanDismissed, setScanDismissed] = useState(() => readScanDismissed());
  const [showScanDismissed, setShowScanDismissed] = useState(false);
  const [scanDragOver, setScanDragOver] = useState(false);
  const [scanOverrides, setScanOverrides] = useState({});
  const [scanHomes, setScanHomes] = useState({});
  const [scanPrefix, setScanPrefix] = useState({});
  const [scanNotice, setScanNotice] = useState(null);
  const [scanCopy, setScanCopy] = useState(null);
  const [scanCancelling, setScanCancelling] = useState(false);
  const [scanImportNotice, setScanImportNotice] = useState("");
  const [scanImportWarnings, setScanImportWarnings] = useState([]);
  const [scanProgress, setScanProgress] = useState(null);
  const [scanHomesError, setScanHomesError] = useState(false);
  const cancelImportRef = useRef(false);
  const scanNoticeRef = useRef(null);
  const noticeReturnRef = useRef(null);
  const scanHomesRef = useRef({ pending: null, homes: {}, picks: {}, inflight: {} });
  const scanImportRef = useRef(false);
  const scanPrefixRef = useRef({});
  scanPrefixRef.current = scanPrefix;
  const [scanFilter, setScanFilter] = useState("");
  const [scanPick, setScanPick] = useState(null);
  const [pickQuery, setPickQuery] = useState("");
  const [pickSearched, setPickSearched] = useState("");
  const [pickPhase, setPickPhase] = useState("idle");
  const [pickResults, setPickResults] = useState([]);
  const [pickError, setPickError] = useState("");
  const [scanError, setScanError] = useState("");
  const [knownNames, setKnownNames] = useState(() => new Set());
  const scanGen = useRef(0);
  const scanDragDepth = useRef(0);
  const closeScanNotice = () => {
    const target = noticeReturnRef.current;
    noticeReturnRef.current = null;
    setScanNotice(null);
    if (target && typeof target.focus === "function") setTimeout(() => target.focus(), 0);
  };

  // The game-data prompt is a modal even though it portals out of the wizard: Escape closes it
  // back to Add games, and the first control receives focus while it is open.
  useEffect(() => {
    if (!scanNotice) return undefined;
    const box = scanNoticeRef.current;
    const focusTarget =
      box && (box.querySelector(".fscan-data-pick .msp-select-btn") || box.querySelector("button, select, input"));
    if (focusTarget && typeof focusTarget.focus === "function") focusTarget.focus();
    const onKey = event => {
      if (event.key === "Escape") {
        // Let an open Select consume Escape to close its own dropdown before the dialog closes.
        if (event.target && typeof event.target.closest === "function") {
          if (event.target.closest(".msp-select, .msp-select-menu")) return;
        }
        event.stopImmediatePropagation();
        closeScanNotice();
        return;
      }
      if (event.key !== "Tab" || !box) return;
      const focusables = [...box.querySelectorAll("button, select, input, .msp-select-btn, [tabindex='0']")].filter(
        element => element.offsetParent !== null && !element.disabled
      );
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !box.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !box.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [scanNotice]);

  // Persist dismissals after commit; state updaters stay pure (render may replay them in StrictMode).
  useEffect(() => {
    writeScanDismissed(scanDismissed);
  }, [scanDismissed]);

  const pickGen = useRef(0);
  const artTouchedRef = useRef({ icon: false, cover: false, background: false });
  const artGenRef = useRef(0);
  const pickReturnRef = useRef(null);
  const rootsTouchedRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  /** Wipe everything that came from a metadata result (keeps the name and store pick). */
  const clearResult = () => {
    setMeta(null);
    setMetaLoading(false);
    setHowtoLoading(false);
    setGenreOptions([]);
    setTagOptions([]);
    setGenreNames(new Set());
    setTagNames(new Set());
    setTagVotes(null);
    setAddedTags([]);
    setAddedGenres([]);
    setReleaseDate("");
    setDeveloper("");
    setPublisher("");
    setDescription("");
    setMode("");
    setSub("");
    setVersion("");
    setDlc("");
    setDlcOptions([]);
    setDlcSelected(new Set());
    setBucketOverride("");
    setArtIcon("");
    setArtCover("");
    setArtBackground("");
    artTouchedRef.current = { icon: false, cover: false, background: false };
    artGenRef.current += 1;
  };

  const resetGame = keepName => {
    if (!keepName) setName("");
    setLookup({ loading: false, results: null, error: "" });
    clearResult();
    setStores(["other"]);
    setSaving(false);
    setError("");
  };

  /** Typing a different title after a metadata grab invalidates the old result. */
  const changeName = value => {
    setName(value);
    if (lookup.results) setLookup(prev => ({ ...prev, results: null }));
    if (meta && value.trim() !== String(meta.name || "").trim()) clearResult();
  };

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setSource("metadata");
    resetGame(false);
    setCustomStores(listCustomStores());
    setRun(emptyRun());
    setRunCheck({ ok: false, state: "empty", message: "" });
    scanGen.current += 1;
    scanImportRef.current = false;
    setScanPhase("idle");
    setScanData(null);
    setScanSelected(new Set());
    setScanAddAnyway(new Set());
    setScanExe({});
    setScanDismissed(readScanDismissed());
    setShowScanDismissed(false);
    scanDragDepth.current = 0;
    setScanDragOver(false);
    setScanOverrides({});
    setScanPick(null);
    setScanFilter("");
    setScanNotice(null);
    setPickQuery("");
    setPickSearched("");
    setPickResults([]);
    setPickError("");
    setPickPhase("idle");
    pickGen.current += 1;
    setScanError("");
    setScanCancelling(false);
    setScanImportNotice("");
    setScanImportWarnings([]);
    setScanProgress(null);
    setScanHomesError(false);
    rootsTouchedRef.current = false;
    setScanFree({});
    let savedRaw = null;
    try {
      savedRaw = localStorage.getItem("msp:scanFolders:v1");
    } catch {
      savedRaw = null;
    }
    if (savedRaw !== null) {
      // A saved list (even an empty one the user cleared) always wins over the suggestions
      let savedRoots = [];
      try {
        const parsed = JSON.parse(savedRaw);
        if (Array.isArray(parsed)) savedRoots = parsed.filter(item => typeof item === "string" && item.trim());
      } catch {
        savedRoots = [];
      }
      setScanRoots(savedRoots);
      for (const dir of savedRoots) refreshFolderFree(dir);
    } else {
      setScanRoots([]);
      window.electron.msp.importLibraries
        .suggestRoots()
        .then(result => {
          if (rootsTouchedRef.current) return; // the user already edited the list
          const roots = (result && result.roots) || [];
          if (!roots.length) return;
          setScanRoots(roots);
          try {
            localStorage.setItem("msp:scanFolders:v1", JSON.stringify(roots));
          } catch {}
          for (const dir of roots) refreshFolderFree(dir);
        })
        .catch(() => {});
    }
    window.electron.msp.library
      .list({})
      .then(result => {
        const list = Array.isArray(result) ? result : (result && result.games) || [];
        setKnownNames(new Set(list.map(game => String(game.name || "").trim().toLowerCase()).filter(Boolean)));
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const hasMetaChips = source === "metadata" && Boolean(meta);
  const manualChips = source === "custom" || (source === "metadata" && !meta);
  const isKnownGenreLabel = label =>
    GENRES.some(g => g.id === String(label).toLowerCase() || g.label.toLowerCase() === String(label).toLowerCase());
  // a genre the user typed themselves (manual entry) — not one of the fixed GENRES buckets
  const addedGenreKeys = new Set(addedGenres.map(label => label.toLowerCase()));
  // a genre the user added with "Add your own" is the primary genre in any mode; on manual entry
  // any non-bucket genre label counts
  const customGenreLabel =
    [...genreNames].find(label => addedGenreKeys.has(label.toLowerCase())) ||
    (manualChips ? [...genreNames].find(label => !isKnownGenreLabel(label)) || "" : "");

  // Smart dynamic category: score the genre buckets against the metadata and pick ONE Playable row.
  // tagNames hides tags that duplicate a genre chip, so include every raw vote tag (tagVotes keys)
  // for scoring — otherwise e.g. a "Horror" tag hidden by an IGN "Horror" genre stops counting.
  const scoringTags = useMemo(() => {
    if (!tagVotes || typeof tagVotes !== "object") return [...tagNames];
    const offered = new Set([...tagOptions].map(tag => tag.toLowerCase()));
    const extra = Object.keys(tagVotes).filter(tag => !offered.has(tag.toLowerCase()));
    return [...tagNames, ...extra];
  }, [tagNames, tagOptions, tagVotes]);
  const autoBucket = useMemo(
    () => smartGenreBucket({ genres: [...genreNames], tags: scoringTags, tagVotes, bias: readBucketLearning() }),
    [genreNames, scoringTags, tagVotes, learnRevision] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Primary genre shown on Playable: explicit override > curated Signature > user-typed genre > auto bucket
  const overriddenGenre = bucketOverride ? GENRES.find(g => g.id === bucketOverride) || SIGNATURES.find(s => s.id === bucketOverride) || null : null;
  const customOverride = bucketOverride && bucketOverride.startsWith("custom:") ? bucketOverride.slice(7) : "";
  // Manual entries with only custom tags still get a Library card genre: first custom tag not in
  // the stock suggestions when nothing scores or a custom genre was typed.
  const customTagFallback =
    manualChips && !customGenreLabel && !autoBucket && mode !== "multiplayer"
      ? [...tagNames].find(
          label =>
            addedTags.some(tag => tag.toLowerCase() === label.toLowerCase()) &&
            !TAG_SUGGESTIONS.some(stock => stock.toLowerCase() === label.toLowerCase())
        ) || ""
      : "";
  const multiplayerSignature =
    mode === "multiplayer"
      ? matchSignature({ genres: [...genreNames], tags: scoringTags, tagVotes, bias: readBucketLearning() })
      : null;
  const signatureLabel = autoBucket && autoBucket.signature ? autoBucket.label : "";
  const effectiveGenreLabel =
    mode === "multiplayer"
      ? (multiplayerSignature && multiplayerSignature.label) || ""
      : customOverride ||
        (overriddenGenre ? overriddenGenre.label : "") ||
        signatureLabel ||
        customGenreLabel ||
        customTagFallback ||
        (autoBucket ? autoBucket.label : "");
  const categories = useMemo(
    () =>
      buildSmartCategories({
        stores: stores.map(id => {
          const custom = customStores.find(entry => entry.id === id);
          if (custom) return { id: "other", name: custom.label };
          return { id, name: "" };
        }),
        mode,
        sub,
        genres: [...genreNames],
        tags: scoringTags,
        tagVotes,
        genreLabel: effectiveGenreLabel || undefined,
        bias: readBucketLearning(),
      }),
    [stores, customStores, mode, sub, genreNames, scoringTags, tagVotes, effectiveGenreLabel, learnRevision] // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (!scanPick) return undefined;
    const onKey = event => {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeScanPick();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [scanPick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const modeDef = MODES.find(m => m.id === mode) || null;
  // Folder Scan is earned by scanning folders, never picked by hand
  const pickerStores = customStores.filter(entry => entry.id !== "folder-scan");
  const allStores = [...STORES, ...pickerStores.map(entry => ({ id: entry.id, label: entry.label, image: entry.icon }))];
  const storeDefs = stores.map(id => allStores.find(s => s.id === id)).filter(Boolean);
  const storeDisplayName = id => {
    const entry = allStores.find(store => store.id === id);
    return entry ? entry.label : "";
  };
  const storeLabel = stores.map(storeDisplayName).filter(Boolean).join(", ");
  const duplicateName = name.trim() ? knownNames.has(name.trim().toLowerCase()) : false;
  // multiplayer is casual or competitive only: no genre bucket, so no bucket picker
  const effectiveBucket = !effectiveGenreLabel
    ? null
    : {
        id:
          GENRES.find(g => g.label.toLowerCase() === effectiveGenreLabel.toLowerCase())?.id ||
          SIGNATURES.find(s => s.label.toLowerCase() === effectiveGenreLabel.toLowerCase())?.id ||
          `custom:${effectiveGenreLabel}`,
        label: effectiveGenreLabel,
        icon: genreIcon(effectiveGenreLabel),
      };
  const dlcValue = source === "metadata" ? [...dlcSelected].join(", ") : dlc;
  const artState = {
    icon: [artIcon, setArtIcon],
    cover: [artCover, setArtCover],
    background: [artBackground, setArtBackground],
  };
  const toggleDlc = name =>
    setDlcSelected(prev => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  const addedKeys = new Set(addedTags.map(tag => tag.toLowerCase()));
  const customTagOptions = uniqueByCase([...addedTags, ...TAG_SUGGESTIONS]).filter(
    tag => !MODE_WORDS.has(tag.toLowerCase()) || addedKeys.has(tag.toLowerCase())
  );
  const genreList = manualChips ? uniqueByCase([...addedGenres, ...GENRES.map(g => g.label)]) : uniqueByCase([...addedGenres, ...genreOptions]);
  const tagList = manualChips ? customTagOptions : hasMetaChips ? uniqueByCase([...addedTags, ...tagOptions]) : uniqueByCase(addedTags);
  const subLabel = subLabelFor(modeDef, sub);
  const summaryDate = meta && meta.releaseDate ? meta.releaseDate : releaseDate;
  let autoBucketLabel = "";
  if (autoBucket) {
    autoBucketLabel = autoBucket.label;
    // a close call is worth showing: the runner-up scored within 15% of the pick
    if (autoBucket.runnerUp && autoBucket.margin <= 0.15) {
      autoBucketLabel = `${autoBucket.label}, close with ${autoBucket.runnerUp}`;
    }
  }
  // the "Auto" option resolves to the user's own genre when one is typed
  const autoOptionLabel = customGenreLabel || customTagFallback || autoBucketLabel;

  const switchSource = next => {
    if (next === source) return;
    // Keep everything (name, metadata, answers) — only the visible fields change with the source.
    setSource(next);
    setError("");
  };

  /** Stores are multi-select: a game can come from several storefronts (one Store: category each). */
  const toggleStore = id =>
    setStores(prev => (prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]));
  const addStore = id => setStores(prev => (prev.includes(id) ? prev : [...prev, id]));
  const findMetadata = async () => {
    const q = name.trim();
    if (!q) return;
    setLookup({ loading: true, results: null, error: "" });
    clearResult();
    try {
      const results = await searchIgn(q);
      setLookup({ loading: false, results: results.slice(0, 12), error: "" });
    } catch (e) {
      setLookup({ loading: false, results: null, error: cleanError(e) });
    }
  };

  const applyHowTo = (data, g) => {
    if (data && data.matched) {
      const genreMerge = uniqueByCase([...(data.genres || []), ...(g.genres || [])]);
      const genreKeys = new Set(genreMerge.map(name => name.toLowerCase()));
      const tagMerge = uniqueByCase(data.tags || []).filter(
        tag => !genreKeys.has(tag.toLowerCase()) && !MODE_WORDS.has(tag.toLowerCase())
      );
      setGenreOptions(genreMerge);
      setGenreNames(new Set(genreMerge));
      setTagOptions(tagMerge);
      setTagNames(new Set(tagMerge));
      setTagVotes(data.tagVotes && typeof data.tagVotes === "object" ? data.tagVotes : null);
      if (data.mode) {
        setMode(data.mode);
        setSub(data.sub || firstSubFor(data.mode));
      } else {
        // Steam page without play-style categories → fall back to the IGN features/genres votes
        const hint = suggestFromMetadata({ genres: g.genres, features: g.features, tags: data.tags });
        if (hint.mode) {
          setMode(hint.mode);
          setSub(hint.sub || firstSubFor(hint.mode));
        }
      }
      const dlcList = uniqueByCase(data.dlc || []);
      setDlcOptions(dlcList);
      setDlcSelected(new Set(dlcList));
      setVersion(data.version || "");
      return;
    }
    // No Steam page (console-only titles) → use the IGN genres as the confirmation chips
    const ignGenres = uniqueByCase(g.genres || []);
    setGenreOptions(ignGenres);
    setGenreNames(new Set(ignGenres));
    setTagOptions([]);
    setTagNames(new Set());
    setTagVotes(null);
    setDlcOptions([]);
    setDlcSelected(new Set());
    // Non-Steam games: the service still resolves a live-service version (VALORANT, League…) when it can
    setVersion((data && data.version) || "");
    const hint = suggestFromMetadata({ genres: g.genres, features: g.features, tags: (data && data.tags) || g.franchises });
    if (hint.mode) {
      setMode(hint.mode);
      setSub(hint.sub || firstSubFor(hint.mode));
    }
  };

  /**
   * Default artwork for freshly picked metadata. With a Steam app id the official
   * 2x Steam assets win every time (portrait cover + 16:9 store background); otherwise
   * the metadata image/gallery fills the fields and the user can pick art manually.
   */
  const applyDefaultArt = async g => {
    const gen = (artGenRef.current += 1);
    artTouchedRef.current = { icon: false, cover: false, background: false };
    const appid = String(g.steamAppId || "").replace(/\D/g, "");
    setArtIcon(g.image || "");
    let cover = g.image || "";
    let background = (g.gallery || [])[0] || "";
    setArtCover(cover);
    setArtBackground(background);
    if (!appid) return;
    const cdn = `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}`;
    // Steam moved newer titles' capsules/backgrounds onto hashed store_item_assets paths; the
    // legacy CDN file names 404 for them (007 First Light, app 3768760). Ask the service first,
    // keep the old paths as the fallback for older app ids.
    const assets = await steamAssetUrls(window.electron?.msp?.library, appid);
    if (gen !== artGenRef.current) return;
    const coverOptions = [
      ...new Set(
        [assets?.cover, assets?.coverFallback, `${cdn}/library_600x900_2x.jpg`, `${cdn}/library_600x900.jpg`].filter(Boolean)
      ),
    ];
    const bgOptions = steamBackgroundCandidates(assets, appid);
    const firstLoadable = async options => {
      for (let index = 0; index < options.length; index += 1) {
        const ok = await imageLoads(options[index], index === 0 ? 4500 : 2500);
        // A newer pick bumps artGenRef while this probe is in flight: never apply stale art.
        if (gen !== artGenRef.current) return null;
        if (ok) return options[index];
      }
      return "";
    };
    // Cover and background probe in parallel; the first candidate is the official asset.
    const [coverResult, backgroundResult] = await Promise.all([firstLoadable(coverOptions), firstLoadable(bgOptions)]);
    if (gen !== artGenRef.current) return;
    const coverHit = coverResult || "";
    const bgHit = backgroundResult || "";
    if (coverHit && !artTouchedRef.current.cover) setArtCover(coverHit);
    if (bgHit && !artTouchedRef.current.background) setArtBackground(bgHit);
  };

  const chooseResult = async item => {
    setLookup(prev => ({ ...prev, results: null }));
    setMetaLoading(true);
    setError("");
    try {
      const result = await getIgnGame(item.slug, item.region || "");
      const g = { ...item, ...result.data };
      const lookupTitle = g.name || name;
      setHowtoLoading(true);
      // Never trust IGN's embedded steamAppId (HLTB mapping): verify the how-to-play name,
      // retry by name on a conflict, and keep only the appid the Steam payload confirms.
      const verified = await verifiedHowToPlay(
        { getHowToPlay },
        lookupTitle,
        lookupTitle,
        String(g.steamAppId || "").replace(/\D/g, "")
      );
      const safeAppid = normalizeSteamAppid(verified.howto && verified.howto.matched ? verified.howto.appid : "");
      const safeMeta = { ...g, steamAppId: safeAppid };
      setMeta(safeMeta);
      applyDefaultArt(safeMeta);
      setBucketOverride(readBucketOverride(lookupTitle));
      setName(lookupTitle);
      setReleaseDate(g.releaseDate || "");
      setDeveloper((g.producers || [])[0] || "");
      setPublisher((g.publishers || [])[0] || "");
      applyHowTo(verified.howto, safeMeta);
      setHowtoLoading(false);
    } catch (e) {
      setError(cleanError(e));
    } finally {
      setMetaLoading(false);
    }
  };

  const pickMode = id => {
    setMode(id);
    setSub(firstSubFor(id));
  };

  /** Manual bucket pick: remember it for this title and nudge the scoring towards its evidence. */
  const chooseBucket = value => {
    setBucketOverride(value);
    const title = (meta && meta.name) || name;
    if (value) {
      recordBucketChoice({ genres: [...genreNames], tags: [...tagNames], bucket: value });
      saveBucketOverride(title, value);
      setLearnRevision(r => r + 1);
    } else {
      saveBucketOverride(title, "");
    }
  };

  const toggleIn = (setter, value) =>
    setter(prev => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });

  const removeFromSet = (setter, label) =>
    setter(prev => {
      const lower = label.toLowerCase();
      const next = new Set([...prev].filter(value => value.toLowerCase() !== lower));
      return next.size === prev.size ? prev : next;
    });

  const addCustomTag = text => {
    const raw = String(text || "").trim().replace(/\s+/g, " ");
    if (!raw) return;
    // typing a tag that is already listed (in any casing) just selects the listed one
    const existing = tagList.find(label => label.toLowerCase() === raw.toLowerCase());
    const tag = existing || raw;
    if (!existing) setAddedTags(prev => uniqueByCase([...prev, tag]));
    setTagNames(prev => {
      if (prev.has(tag)) return prev; // already selected exactly: keep the order
      const next = new Set([...prev].filter(value => value.toLowerCase() !== tag.toLowerCase()));
      next.add(tag);
      return next;
    });
    removeFromSet(setGenreNames, tag);
  };

  const addCustomGenre = text => {
    const raw = String(text || "").trim().replace(/\s+/g, " ");
    if (!raw) return;
    // typing an existing genre just selects it; anything else becomes a new genre chip + the primary genre
    // only search the lists the picker actually shows (genreOptions is hidden on manual entry)
    const existing = [...GENRES.map(g => g.label), ...addedGenres, ...(manualChips ? [] : genreOptions)].find(
      label => label.toLowerCase() === raw.toLowerCase()
    );
    const label = existing || raw;
    if (!existing) setAddedGenres(prev => uniqueByCase([...prev, label]));
    setGenreNames(prev => {
      if (prev.has(label)) return prev; // already selected exactly: keep the order so the primary genre stays put
      const next = new Set([...prev].filter(value => value.toLowerCase() !== label.toLowerCase()));
      next.add(label);
      return next;
    });
    removeFromSet(setTagNames, label);
  };
  const toggleGenreChip = label => {
    const adding = !genreNames.has(label);
    toggleIn(setGenreNames, label);
    if (adding) removeFromSet(setTagNames, label);
  };
  const toggleTagChip = label => {
    const adding = !tagNames.has(label);
    toggleIn(setTagNames, label);
    if (adding) removeFromSet(setGenreNames, label);
  };

  const refreshFolderFree = dir => {
    window.electron.msp.importLibraries
      .diskFree(dir)
      .then(result =>
        setScanFree(prev => ({ ...prev, [dir]: typeof result.freeBytes === "number" ? result.freeBytes : null }))
      )
      .catch(() => setScanFree(prev => ({ ...prev, [dir]: null })));
  };

  const resetScanHomes = () => {
    scanHomesRef.current = { pending: null, homes: {}, picks: {}, inflight: {} };
    setScanHomes({});
    setScanPrefix({});
    setScanNotice(null);
  };

  const resetScanResults = () => {
    scanGen.current += 1;
    scanImportRef.current = false;
    setScanData(null);
    setScanSelected(new Set());
    setScanAddAnyway(new Set());
    setScanExe({});
    setShowScanDismissed(false);
    setScanOverrides({});
    resetScanHomes();
    setScanPick(null);
    setScanFilter("");
    setPickResults([]);
    setPickError("");
    setPickPhase("idle");
    pickGen.current += 1;
    setScanPhase("idle");
    setScanCancelling(false);
    setScanImportNotice("");
    setScanImportWarnings([]);
    setScanProgress(null);
    setScanHomesError(false);
  };

  const persistRoots = next => {
    rootsTouchedRef.current = true;
    setScanRoots(next);
    try {
      localStorage.setItem("msp:scanFolders:v1", JSON.stringify(next));
    } catch {}
  };

  const trimRoot = raw => String(raw || "").trim().replace(/[\\/]+$/, "");
  const addScanRootPaths = paths => {
    const next = [...scanRoots];
    const existing = new Set(next.map(trimRoot));
    let added = 0;
    let duplicate = false;
    for (const raw of paths) {
      const picked = String(raw || "").trim();
      if (!picked) continue;
      const key = trimRoot(picked);
      if (existing.has(key)) {
        duplicate = true;
        continue;
      }
      existing.add(key);
      next.push(picked);
      refreshFolderFree(picked);
      added += 1;
    }
    if (!added) {
      if (duplicate) setScanError("Folder already in the list");
      return;
    }
    persistRoots(next);
    resetScanResults();
    setScanError("");
  };

  const addScanRoot = async () => {
    try {
      const picked = await window.electron.msp.launch.pickDirectory();
      if (!picked) return;
      addScanRootPaths([picked]);
    } catch (e) {
      setScanError(cleanError(e));
    }
  };

  const onScanDragEnter = event => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    scanDragDepth.current += 1;
    setScanDragOver(true);
  };

  const onScanDragOver = event => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const onScanDragLeave = () => {
    scanDragDepth.current = Math.max(0, scanDragDepth.current - 1);
    if (scanDragDepth.current === 0) setScanDragOver(false);
  };

  const onScanDrop = event => {
    if (!event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    scanDragDepth.current = 0;
    setScanDragOver(false);
    const files = Array.from(event.dataTransfer.files || []);
    if (!files.length) return;
    // Pair each file with its own entry; a missing entry means "not a folder".
    const fileItems = Array.from(event.dataTransfer.items || []).filter(item => item.kind === "file");
    const entries = files.map((_, index) => {
      const item = fileItems[index];
      if (!item) return null;
      try {
        return item.webkitGetAsEntry?.() || null;
      } catch {
        return null;
      }
    });
    const paths = [];
    files.forEach((file, index) => {
      const entry = entries[index];
      if (!entry || !entry.isDirectory) return;
      let path = "";
      try {
        path = window.electron?.getPathForFile?.(file) || "";
      } catch {
        path = "";
      }
      if (path) paths.push(path);
    });
    if (!paths.length) {
      setScanError("Drop folders only");
      return;
    }
    addScanRootPaths(paths);
  };

  // Keep stray drops from navigating the wizard window; folder drops anywhere on it add scan roots.
  const onWizardDragOver = event => {
    if (event.defaultPrevented || !event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
  };
  const onWizardDrop = event => {
    if (event.defaultPrevented || !event.dataTransfer?.types?.includes("Files")) return;
    event.preventDefault();
    if (source === "folder") onScanDrop(event);
  };

  const removeScanRoot = dir => {
    persistRoots(scanRoots.filter(item => item !== dir));
    setScanFree(prev => {
      const next = { ...prev };
      delete next[dir];
      return next;
    });
    resetScanResults();
  };

  const SCAN_HOME_BATCH = 40;
  const ensureScanHomes = rows => {
    const api = window.electron?.msp?.library?.dataHomes;
    const state = scanHomesRef.current;
    const targets = (rows || []).filter(
      item =>
        item &&
        state.homes[item.installPath] === undefined &&
        state.inflight[item.installPath] === undefined &&
        (item.windows || (item.executables || []).some(exe => /\.exe$/i.test((exe && exe.path) || "")))
    );
    if (typeof api !== "function" || !targets.length) return Promise.resolve();
    const gen = scanGen.current;
    let chunkFailed = false;
    const chunks = [];
    // chunked so the response keeps a 1:1 slot per row, and sequential so the sync main-process
    // lookup never runs chunk after chunk without handing the event loop back
    for (let start = 0; start < targets.length; start += SCAN_HOME_BATCH) {
      chunks.push(targets.slice(start, start + SCAN_HOME_BATCH));
    }
    const runChunk = chunk => {
      const token = (state.token = (state.token || 0) + 1);
      for (const item of chunk) state.inflight[item.installPath] = token;
      return api(chunk.map(item => ({ name: item.name, installDir: item.installPath, appid: item.appid || "" })))
        .then(results => {
          if (gen !== scanGen.current) return;
          const current = scanHomesRef.current;
          const homes = { ...current.homes };
          const picks = { ...current.picks };
          chunk.forEach((item, index) => {
            // a newer lookup for this row (e.g. after correcting the name) supersedes this response
            if (current.inflight[item.installPath] !== token) return;
            delete current.inflight[item.installPath];
            if (!Array.isArray(results) || index >= results.length) return; // no slot → still retryable
            const allCandidates = Array.isArray(results[index]) ? results[index] : [];
            const candidates = offerableDataHomes(allCandidates);
            homes[item.installPath] = candidates;
            // default: copy the best match into MySweetLauncher ("copy|<path>"); "share|<path>" is the opt-in
            const preferred = candidates.find(candidate => candidate.hasData) || candidates[0];
            if (preferred && picks[item.installPath] === undefined) picks[item.installPath] = `copy|${preferred.path}`;
          });
          current.homes = homes;
          current.picks = picks;
          setScanHomes(homes);
          setScanPrefix(prev => ({ ...picks, ...prev }));
        })
        .catch(() => {
          if (gen !== scanGen.current) return;
          const current = scanHomesRef.current;
          for (const item of chunk) {
            if (current.inflight[item.installPath] === token) delete current.inflight[item.installPath];
          }
          chunkFailed = true;
          setScanHomesError(true);
        });
    };
    const chain = chunks.reduce(
      (acc, chunk) => acc.then(() => (gen === scanGen.current ? runChunk(chunk) : undefined)),
      Promise.resolve()
    );
    const settled = chain.then(() => {
      if (!chunkFailed && gen === scanGen.current) setScanHomesError(false);
    });
    scanHomesRef.current.pending = Promise.all([scanHomesRef.current.pending, settled].filter(Boolean));
    return settled;
  };

  const cancelFolderScan = () => {
    setScanCancelling(true);
    try {
      Promise.resolve(window.electron?.msp?.importLibraries?.cancelScan?.())
        .then(result => {
          if (!result || !result.ok) setScanCancelling(false);
        })
        .catch(() => setScanCancelling(false));
    } catch {
      // scan finishes on its own if the bridge is unavailable
      setScanCancelling(false);
    }
  };

  const runScan = async () => {
    if (!scanRoots.length) return;
    const gen = ++scanGen.current;
    setScanPhase("scanning");
    setScanError("");
    setScanData(null);
    setScanSelected(new Set());
    setScanAddAnyway(new Set());
    setScanExe({});
    setScanOverrides({});
    setScanImportNotice("");
    setScanImportWarnings([]);
    setScanProgress(null);
    setScanHomesError(false);
    setScanCancelling(false);
    resetScanHomes();
    setScanPick(null);
    setScanFilter("");
    const task = beginActivity("folder-scan", "Scanning folders for games…", {
      detail: scanRoots.length === 1 ? scanRoots[0] : `${scanRoots.length} folders`,
    });
    const offProgress = window.electron?.msp?.importLibraries?.onScanProgress?.(info => {
      if (gen !== scanGen.current || !info) return;
      setScanProgress(info);
    });
    try {
      const data = await window.electron.msp.importLibraries.scanFolders(scanRoots);
      if (gen !== scanGen.current) return;
      if (data && data.cancelled) {
        setScanPhase("idle");
        setScanImportNotice("Scan cancelled.");
        return;
      }
      // Canonical duplicates (symlinked / nested roots) are dropped by the backend — mirror that
      // in the folder list so the UI never shows a root that does nothing, and say why.
      const deduped = Array.isArray(data && data.dedupedRoots) ? data.dedupedRoots : [];
      const dedupeWarnings = deduped.map(item => `${item.path}: already covered by ${item.coveredBy}`);
      if (deduped.length) {
        const dropped = new Set(deduped.map(item => trimRoot(item.input || item.path)));
        const kept = scanRoots.filter(root => !dropped.has(trimRoot(root)));
        rootsTouchedRef.current = true;
        setScanRoots(kept);
        try {
          localStorage.setItem("msp:scanFolders:v1", JSON.stringify(kept));
        } catch {
          // persistence is a convenience
        }
      }
      const groups = (data && data.groups) || { sure: [], likely: [], possible: [] };
      setScanData({
        ...data,
        groups,
        counts: (data && data.counts) || {},
        warnings: [...((data && data.warnings) || []), ...dedupeWarnings],
      });
      setScanExe(
        Object.fromEntries(
          [...groups.sure, ...groups.likely, ...groups.possible].map(item => [
            item.installPath,
            (item.executables[0] || {}).path || "",
          ])
        )
      );
      // Sure and Likely rows that are not already in the library (and not dismissed) start ticked.
      const dismissed = readScanDismissed();
      setScanDismissed(dismissed);
      const preTick = [...groups.sure, ...groups.likely].filter(item => !dismissed.has(item.installPath) && !item.inLibrary);
      setScanSelected(new Set(preTick.map(item => item.installPath)));
      setScanAddAnyway(new Set());
      setScanPhase("ready");
      // the pre-ticked rows check for saves other launchers left on disk now; any other row is looked up when ticked
      ensureScanHomes(preTick);
    } catch (e) {
      if (gen !== scanGen.current) return;
      setScanError(cleanError(e));
      setScanPhase("idle");
    } finally {
      if (typeof offProgress === "function") offProgress();
      setScanProgress(null);
      setScanCancelling(false);
      task.end();
    }
  };

  const scanFlat =
    scanData && scanData.groups
      ? [
          ...scanData.groups.sure.map(item => ({ ...item, confidence: "sure", detectedName: item.name })),
          ...scanData.groups.likely.map(item => ({ ...item, confidence: "likely", detectedName: item.name })),
          ...scanData.groups.possible.map(item => ({ ...item, confidence: "possible", detectedName: item.name })),
        ]
      : [];
  const byName = (a, b) => a.name.localeCompare(b.name);
  const scanRowsAll = scanFlat.map(item => {
    const fix = scanOverrides[item.installPath];
    if (!fix) return item;
    // a genuinely different name is a fresh match — it can be imported even if the folder was a
    // duplicate; "Add as its own game" keeps the detected name, so the row stays greyed out
    const picked = String(fix.name || "").trim().toLowerCase();
    const detected = String(item.name || "").trim().toLowerCase();
    return {
      ...item,
      name: fix.name,
      evidence: fix.evidence,
      inLibrary: picked === detected ? item.inLibrary : false,
      wasInLibrary: Boolean(item.inLibrary),
    };
  });
  const scanRows = scanRowsAll.filter(item => !scanDismissed.has(item.installPath));
  const scanDismissedRows = scanRowsAll.filter(item => scanDismissed.has(item.installPath)).sort(byName);
  const possibleRows = scanRows.filter(item => item.confidence === "possible");
  const hasOneExe = item => (item.executables || []).length <= 1;
  const scanFilterNeedle = scanFilter.trim().toLowerCase();
  const scanMatches = item =>
    !scanFilterNeedle ||
    [item.name, item.installPath, ...(item.evidence || []), ...(item.executables || []).map(exe => exe.name)]
      .join(" ")
      .toLowerCase()
      .includes(scanFilterNeedle);
  const scanDismissedVisible = scanDismissedRows.filter(scanMatches);
  const scanTiers = [
    { id: "sure", badge: "Sure", badgeKey: "sure", title: "Matches a Steam record", rows: scanRows.filter(item => item.confidence === "sure").sort(byName) },
    {
      id: "likely",
      badge: "Likely",
      badgeKey: "likely",
      title: "Steam App ID or game files found",
      rows: scanRows.filter(item => item.confidence === "likely").sort(byName),
    },
    {
      id: "possible-single",
      badge: "Check name",
      badgeKey: "possible",
      title: "Name only. Check before adding.",
      rows: possibleRows.filter(hasOneExe).sort(byName),
    },
    {
      id: "possible-multi",
      badge: "Pick exe",
      badgeKey: "possible",
      title: "Name only. Pick the right executable.",
      rows: possibleRows.filter(item => !hasOneExe(item)).sort(byName),
    },
  ].map(tier => ({ ...tier, visible: tier.rows.filter(scanMatches) }));
  const scanVisibleRows = scanTiers.flatMap(tier => tier.visible);
  const scanFilteredTotal = scanVisibleRows.length;
  // already-in-library rows stay locked unless the user pressed "Add anyway" on that row
  const scanSelectable = item => !item.inLibrary || scanAddAnyway.has(item.installPath);
  const scanPickableRows = scanVisibleRows.filter(item => scanSelectable(item));
  const scanVisibleSelected = scanPickableRows.filter(item => scanSelected.has(item.installPath)).length;
  const scanAllVisibleSelected =
    scanPickableRows.length > 0 && scanVisibleSelected === scanPickableRows.length;
  let scanSelectAllLabel = "Select all";
  if (scanAllVisibleSelected) {
    scanSelectAllLabel = scanFilterNeedle ? `Deselect shown (${scanPickableRows.length})` : "Deselect all";
  } else if (scanFilterNeedle) {
    scanSelectAllLabel = `Select shown (${scanPickableRows.length})`;
  }

  const setScanRowsSelected = (rows, on) => {
    const pickable = rows.filter(item => scanSelectable(item));
    if (!pickable.length) return;
    if (on) ensureScanHomes(pickable);
    setScanSelected(prev => {
      const next = new Set(prev);
      for (const item of pickable) {
        if (on) next.add(item.installPath);
        else next.delete(item.installPath);
      }
      return next;
    });
    // deselecting an "Add anyway" row puts it back in the locked, already-in-library state
    if (!on && pickable.some(item => item.inLibrary)) {
      setScanAddAnyway(prev => {
        const next = new Set(prev);
        for (const item of pickable) if (item.inLibrary) next.delete(item.installPath);
        return next;
      });
    }
  };

  const toggleScanItem = key => {
    const row = scanRowsAll.find(item => item.installPath === key);
    if (row && row.inLibrary && !scanAddAnyway.has(key)) return;
    const willSelect = !scanSelected.has(key);
    setScanSelected(prev => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
    // unticking an "Add anyway" row puts it back in the locked, already-in-library state
    if (!willSelect && row && row.inLibrary) {
      setScanAddAnyway(prev => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
    // ticking a row looks up its saves lazily (possible rows are never queried up front)
    if (!willSelect) return;
    if (row) {
      const override = scanOverrides[key] && scanOverrides[key].name;
      ensureScanHomes([override ? { ...row, name: override } : row]);
    }
  };

  // "Add anyway": opt an already-in-library folder in as its own Folder Scan entry
  const toggleAddAnyway = key => {
    if (scanPhase === "importing") return;
    const adding = !scanAddAnyway.has(key);
    setScanAddAnyway(prev => {
      const next = new Set(prev);
      if (adding) next.add(key);
      else next.delete(key);
      return next;
    });
    setScanSelected(prev => {
      const next = new Set(prev);
      if (adding) next.add(key);
      else next.delete(key);
      return next;
    });
    if (!adding) return;
    const row = scanFlat.find(item => item.installPath === key);
    if (row) ensureScanHomes([row]);
  };

  const dismissScanItem = key => {
    setScanDismissed(prev => new Set(prev).add(key));
    setScanSelected(prev => {
      const kept = new Set(prev);
      kept.delete(key);
      return kept;
    });
    setScanAddAnyway(prev => {
      const kept = new Set(prev);
      kept.delete(key);
      return kept;
    });
  };

  const restoreScanItem = key => {
    const item = scanDismissedRows.find(row => row.installPath === key);
    setScanDismissed(prev => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    if (item && !item.inLibrary && (item.confidence === "sure" || item.confidence === "likely")) {
      setScanSelected(prev => new Set(prev).add(key));
      ensureScanHomes([item]);
    }
  };

  const restoreAllScanDismissed = () => {
    const rows = scanDismissedRows;
    setScanDismissed(prev => {
      const next = new Set(prev);
      for (const item of rows) next.delete(item.installPath);
      return next;
    });
    const tick = rows.filter(item => !item.inLibrary && (item.confidence === "sure" || item.confidence === "likely"));
    if (tick.length) {
      setScanSelected(prev => {
        const next = new Set(prev);
        for (const item of tick) next.add(item.installPath);
        return next;
      });
      ensureScanHomes(tick);
    }
    setShowScanDismissed(false);
  };

  const resetPickState = () => {
    pickGen.current += 1;
    setScanPick(null);
    setPickQuery("");
    setPickSearched("");
    setPickResults([]);
    setPickError("");
    setPickPhase("idle");
  };

  const closeScanPick = () => {
    resetPickState();
    const target = pickReturnRef.current;
    pickReturnRef.current = null;
    if (target && typeof target.focus === "function") target.focus();
  };

  const runPickSearch = async query => {
    const q = String(query || "").trim();
    if (!q) return;
    const gen = ++pickGen.current;
    setPickSearched(q);
    setPickResults([]);
    setPickPhase("searching");
    setPickError("");
    try {
      const results = await searchIgn(q);
      if (gen !== pickGen.current) return;
      setPickResults(Array.isArray(results) ? results : []);
      setPickPhase("done");
    } catch (e) {
      if (gen !== pickGen.current) return;
      setPickError(cleanError(e));
      setPickPhase("idle");
    }
  };

  const openScanPick = item => {
    pickReturnRef.current = document.activeElement;
    setScanPick(item);
    setPickQuery(item.name);
    setPickSearched("");
    setPickResults([]);
    setPickError("");
    runPickSearch(item.name);
  };

  const applyScanPick = (item, choice) => {
    setScanOverrides(prev => ({
      ...prev,
      [item.installPath]: { name: choice.name, evidence: [choice.evidence] },
    }));
    setScanAddAnyway(prev => {
      if (!prev.has(item.installPath)) return prev;
      const next = new Set(prev);
      next.delete(item.installPath);
      return next;
    });
    // the corrected name is what the row and import will use — drop the lookup for the old name
    const homes = { ...scanHomesRef.current.homes };
    delete homes[item.installPath];
    scanHomesRef.current.homes = homes;
    setScanHomes(homes);
    const picks = { ...scanHomesRef.current.picks };
    delete picks[item.installPath];
    scanHomesRef.current.picks = picks;
    delete scanHomesRef.current.inflight[item.installPath];
    setScanPrefix(prev => {
      const next = { ...prev };
      delete next[item.installPath];
      return next;
    });
    // "Add as its own game" keeps the detected name: an already-in-library row stays locked
    const picked = String(choice.name || "").trim().toLowerCase();
    const detected = String(item.detectedName || item.name || "").trim().toLowerCase();
    if (picked === detected && (item.wasInLibrary ?? item.inLibrary)) {
      // reverting to the detected name re-locks an already-in-library row → untick it
      setScanSelected(prev => {
        const next = new Set(prev);
        next.delete(item.installPath);
        return next;
      });
      closeScanPick();
      return;
    }
    setScanSelected(prev => new Set(prev).add(item.installPath));
    ensureScanHomes([{ ...item, name: choice.name }]);
    closeScanPick();
  };


  const cancelScanImport = () => {
    cancelImportRef.current = true;
    setScanCancelling(true);
    try {
      Promise.resolve(window.electron?.msp?.importLibraries?.cancelFolder?.()).catch(() => {});
    } catch {
      // import finishes on its own if the bridge is unavailable
    }
  };

  const abortPendingImport = () => {
    setScanPhase("ready");
    setScanError("");
    setScanImportNotice("Import cancelled — nothing was added.");
    setScanSelected(new Set());
    setScanCancelling(false);
    scanImportRef.current = false;
  };

  const importScanned = async (confirmed = false) => {
    if (scanImportRef.current) return;
    scanImportRef.current = true;
    const gen = scanGen.current;
    setScanPhase("importing");
    setScanError("");
    setScanCancelling(false);
    setScanImportNotice("");
    setScanImportWarnings([]);
    cancelImportRef.current = false;
    // a lookup started while the row was ticked may still be in flight — let it land first
    await scanHomesRef.current.pending?.catch(() => {});
    // the wizard was closed or rescanned while we waited — do not import into a dismissed dialog
    if (gen !== scanGen.current) {
      scanImportRef.current = false;
      return;
    }
    if (cancelImportRef.current) {
      abortPendingImport();
      return;
    }
    const selectedRows = scanRows.filter(item => scanSelected.has(item.installPath) && scanSelectable(item));
    const prefixFor = key => {
      const chosen = scanPrefixRef.current || {};
      if (Object.prototype.hasOwnProperty.call(chosen, key)) return chosen[key];
      const homePicks = scanHomesRef.current.picks || {};
      return homePicks[key] ?? "";
    };
    if (!confirmed) {
      // Rows picked through select-all or a corrected name may not have their save lookup yet.
      const unchecked = selectedRows.filter(item => scanHomesRef.current.homes[item.installPath] === undefined);
      if (unchecked.length) {
        ensureScanHomes(unchecked);
        await scanHomesRef.current.pending?.catch(() => {});
        if (gen !== scanGen.current) {
          scanImportRef.current = false;
          return;
        }
        if (cancelImportRef.current) {
          abortPendingImport();
          return;
        }
      }
      // Only rows set to copy a verified data home get the prompt; Start fresh rows already answered.
      const detected = selectedRows.filter(item => {
        const homes = scanHomesRef.current.homes[item.installPath] || [];
        return homes.some(candidate => candidate.hasData) && String(prefixFor(item.installPath) || "").startsWith("copy|");
      });
      if (detected.length) {
        setScanPhase("ready");
        noticeReturnRef.current = document.activeElement;
        setScanNotice({ paths: detected.map(item => item.installPath) });
        scanImportRef.current = false;
        return;
      }
    }
    const selections = selectedRows
      .map(item => {
        const raw = String(prefixFor(item.installPath) || "");
        const selection = {
          installPath: item.installPath,
          name: item.name,
          executable: scanExe[item.installPath] || (item.executables[0] || {}).path || "",
          appid: item.appid || "",
          addAnyway: Boolean(item.inLibrary),
          prefix: "",
          copyPrefix: false,
        };
        if (raw.startsWith("copy|")) {
          selection.prefix = raw.slice(5);
          selection.copyPrefix = true;
        }
        return selection;
      });
    if (!selections.length) {
      scanImportRef.current = false;
      setScanPhase("ready");
      return;
    }
    const task = beginActivity("folder-import", `Adding ${selections.length} ${selections.length === 1 ? "game" : "games"}…`, {
      detail: "Copying game data when requested",
    });
    const offProgress = window.electron?.msp?.importLibraries?.onFolderProgress?.(info => {
      if (!info || info.phase !== "copy") return;
      setScanCopy({ index: info.index, total: info.total, name: info.name });
      task.update({
        detail: `Copying game data (${info.index} of ${info.total}) — ${info.name}`,
        done: info.index,
        total: info.total,
      });
    });
    try {
      // Cancel clicked before the IPC import registered its token (during the save-lookup wait):
      // stop locally — nothing has been imported yet.
      if (cancelImportRef.current) {
        abortPendingImport();
        return;
      }
      const out = await window.electron.msp.importLibraries.importFolder(selections);
      if (out && out.cancelled) {
        setScanPhase("ready");
        setScanError("");
        setScanSelected(new Set());
        setScanImportNotice(`Import cancelled — ${Number(out.imported) || 0} added, ${Number(out.linked) || 0} linked. Rescan before adding more.`);
        if (Number(out.imported) > 0 || Number(out.linked) > 0) {
          onImported?.(out);
          window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
        }
        return;
      }
      const warnings = Array.isArray(out && out.warnings) ? out.warnings : [];
      const failedCount = Number(out && out.failedCount) || 0;
      const addedCount = (Number(out && out.imported) || 0) + (Number(out && out.linked) || 0);
      if (addedCount > 0) {
        // Games are in: land the user on their library again. Warnings/copy failures are surfaced
        // as a library notice instead of trapping them in the wizard.
        setScanPhase("done");
        setScanSelected(new Set());
        onImported?.(out);
        window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
        onClose();
        return;
      }
      if (warnings.length || failedCount) {
        // Nothing was added — keep the dialog open so the errors are readable.
        setScanPhase("ready");
        setScanError("");
        setScanSelected(new Set());
        setScanImportWarnings(warnings.slice(0, SCAN_IMPORT_WARNING_LIMIT));
        setScanImportNotice(
          `Added 0 games` +
            (failedCount ? ` · ${failedCount} failed` : "") +
            ` — see the notes above${
              warnings.length > SCAN_IMPORT_WARNING_LIMIT
                ? ` (first ${SCAN_IMPORT_WARNING_LIMIT} of ${warnings.length})`
                : ""
            }.`
        );
        onImported?.(out);
        window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
        return;
      }
      setScanPhase("done");
      onImported?.(out);
      window.dispatchEvent(new Event(LIBRARY_CHANGED_EVENT));
      onClose();
    } catch (e) {
      setScanError(cleanError(e));
      setScanPhase("ready");
    } finally {
      if (typeof offProgress === "function") offProgress();
      setScanCopy(null);
      setScanCancelling(false);
      task.end();
      scanImportRef.current = false;
    }
  };

  let scanEmptyTitle = "No new games found";
  let scanEmptyText = "Folders that contain a game executable are listed here.";
  if (scanData && scanData.counts && (scanData.counts.found || 0) > 0) {
    scanEmptyTitle = "All matches dismissed";
    scanEmptyText = "Use Show dismissed above to restore them.";
  }

  let scanGoLabel = "Scan folder";
  if (scanPhase === "scanning") scanGoLabel = "Scanning…";
  else if (scanData) scanGoLabel = "Scan again";
  else if (scanRoots.length > 1) scanGoLabel = `Scan ${scanRoots.length} folders`;

  const shortScanPath = item =>
    item.rootName && item.relativePath ? `${item.rootName}/${item.relativePath}` : item.installPath;
  const scanDataLabel = candidate => {
    if (candidate.hasData) return `${candidate.launcher} (${formatBytes(candidate.bytes)})`;
    if (candidate.checked === false) return `${candidate.launcher} (not checked)`;
    return `${candidate.launcher} (no saves yet)`;
  };
  // The "Game data detected" notice (shown when Add games is clicked) uses these options.
  const scanDataOptions = (candidates = []) => (
    <>
      {candidates.map(candidate => (
        <option key={candidate.id} value={`copy|${candidate.path}`}>
          Copy from {scanDataLabel(candidate)}
        </option>
      ))}
      <option value="">Start fresh</option>
    </>
  );
  const rootBaseName = dir => String(dir || "").replace(/\\/g, "/").split("/").filter(Boolean).pop() || String(dir || "");

  let folderAddLabel = "Add games";
  if (scanPhase === "importing") folderAddLabel = scanCopy ? `Copying ${scanCopy.index}/${scanCopy.total}…` : "Adding…";
  else if (scanSelected.size > 0) folderAddLabel = `Add ${scanSelected.size} ${scanSelected.size === 1 ? "game" : "games"}`;
  const scanNoticeRows = scanNotice ? scanRows.filter(item => scanNotice.paths.includes(item.installPath)) : [];

  let canNext = true;
  if (step === 0) {
    if (source === "metadata") canNext = Boolean(meta);
    else if (source === "custom") canNext = name.trim().length > 0;
    else canNext = scanSelected.size > 0;
  } else if (step === 1) {
    canNext = Boolean(mode);
  } else if (step === 2) {
    canNext = runCheck.ok === true && !runCheck.dataPending;
  }
  let nextHint = "";
  if (step === 0) {
    if (source === "metadata") nextHint = "Pick a match to continue";
    else if (source === "custom") nextHint = "Enter a game name to continue";
    else if (!scanRoots.length) nextHint = "Add a folder to start scanning";
    else if (!scanData) nextHint = "Scan the folder to see its games";
    else nextHint = "Select at least one game to add";
  } else if (step === 1) {
    nextHint = "Choose how you play to continue";
  } else {
    nextHint = "Choose the game executable to continue";
    if (run.runner === "steam") nextHint = "Enter the Steam app id or link to continue";
    else if (run.runner === "command") nextHint = "Enter the command to run to continue";
    // the full reason already sits under the field; the footer carries a short prompt
    if (runCheck.state === "error") nextHint = "Fix the launch target to continue";
    else if (runCheck.state === "checking") nextHint = "Checking the launch target…";
    else if (runCheck.dataError) nextHint = "Could not check for saves — try again in the Game data card";
    else if (runCheck.ok && runCheck.dataLoading) nextHint = "Looking for saves from other launchers…";
    else if (runCheck.ok && runCheck.dataPending) nextHint = "Choose where this game’s saves come from";
  }

  const create = async () => {
    setSaving(true);
    setError("");
    const payload = {
      name: name.trim(),
      version: version.trim(),
      dlc: dlcValue.trim(),
      source: storeLabel,
      releaseDate: releaseDate || null,
      developer,
      publisher,
      description: source === "custom" ? description : meta ? meta.description || meta.summary || "" : description,
      // metadata genres stay stored for multiplayer too: the Signature matcher and smart-collection
      // genre rules need them even though the manual genre picker is hidden there
      genres: [...genreNames],
      tags: [...tagNames],
      ...(tagVotes && typeof tagVotes === "object" && !Array.isArray(tagVotes) ? { tagVotes } : {}),
      bucketManual: Boolean(bucketOverride),
      links: [
        ...(meta && meta.url ? [{ kind: "other", label: "IGN", url: meta.url }] : []),
        ...(meta && /^\d+$/.test(String(meta.steamAppId || "")) && String(meta.steamAppId) !== PLACEHOLDER_STEAM_APPID
          ? [{ kind: "store", label: "Steam", url: `https://store.steampowered.com/app/${meta.steamAppId}` }]
          : []),
      ],
      artwork: { icon: artIcon, cover: artCover, background: artBackground },
      categories,
      installDir: run.installDir.trim(),
      installSizeBytes: run.installSizeBytes ?? null,
      trackingMode: run.trackingMode,
      scripts: { preLaunch: run.preLaunch, postLaunch: run.postLaunch, postExit: run.postExit },
    };
    const launchTouched =
      run.runner !== "native" ||
      run.executable.trim() !== "" ||
      run.args.trim() !== "" ||
      Boolean(run.protonPath) ||
      Boolean(run.prefixSource);
    if (launchTouched) {
      payload.launchConfig = {
        runner: run.runner,
        executable: run.runner === "steam" ? normalizeSteamTarget(run.executable) : run.executable.trim(),
        args: run.args,
        workingDir: "",
        env: run.protonPath ? { PROTONPATH: run.protonPath } : {},
        prefix: run.prefix || "",
        prefixSource: run.prefixSource || "",
        // a source path means "copy this data home into the game's own prefix" (main does the clone)
        copyPrefix: Boolean(run.prefixSource),
      };
    }
    const task = beginActivity("wizard-create", "Creating game…", {
      detail: (meta && meta.name) || name || "Saving details and artwork",
    });
    try {
      await onCreated(payload);
    } catch (e) {
      setError(cleanError(e));
      setSaving(false);
    } finally {
      task.end();
    }
  };

  const steps = ["Game entry", "How you play", "How to run", "Review"];
  const displayName = String((meta && meta.name) || name || "").trim();

  return (
    <div className="modal-backdrop" onDragOver={onWizardDragOver} onDrop={onWizardDrop}>
      <div className="modal wz-modal msp-editor" data-testid="wizard" role="dialog" aria-modal="true" aria-label="Add game">
        <div className="modal-head">
          <div className="wz-head-titles">
            <div className="wz-head-row">
              <h2>Add game</h2>
              {step > 0 && displayName && source !== "folder" ? (
                <span className="wz-head-game" title={displayName}>{displayName}</span>
              ) : null}
            </div>
            <p className="wz-head-sub">
              {source === "folder" ? "Scan folders for installed games" : `Step ${step + 1} of ${steps.length}: ${steps[step]}`}
            </p>
          </div>
          <button type="button" className="icon-btn" aria-label="Close" data-testid="wz-close" onClick={onClose}>
            ×
          </button>
        </div>
        {source !== "folder" && (
          <div className="wz-progress" aria-hidden="true">
            {steps.map((label, i) => (
              <span key={label} className={"wz-step" + (i === step ? " on" : i < step ? " done" : "")}>
                <i>{i < step ? "✓" : i + 1}</i>
                {label}
              </span>
            ))}
          </div>
        )}

        {error && (
          <div className="form-error" data-testid="wz-error">
            {error}
          </div>
        )}

        <div className="modal-body wz-body" key={step} data-testid={`wz-step-${step}`}>
          {step === 0 && (
            <>
              <div className="wz-switch" role="tablist" aria-label="How to add the game">
                <button
                  type="button"
                  role="tab"
                  aria-selected={source === "metadata"}
                  className={"wz-switch-btn" + (source === "metadata" ? " on" : "")}
                  data-testid="wz-source-metadata"
                  onClick={() => switchSource("metadata")}
                >
                  <Database size={16} aria-hidden="true" />
                  <b>Search game</b>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={source === "custom"}
                  className={"wz-switch-btn" + (source === "custom" ? " on" : "")}
                  data-testid="wz-source-custom"
                  onClick={() => switchSource("custom")}
                >
                  <PenLine size={16} aria-hidden="true" />
                  <b>Custom entry</b>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={source === "folder"}
                  className={"wz-switch-btn" + (source === "folder" ? " on" : "")}
                  data-testid="wz-source-folder"
                  onClick={() => switchSource("folder")}
                >
                  <FolderOpen size={16} aria-hidden="true" />
                  <b>Scan folder</b>
                </button>
              </div>

              {source === "folder" ? (
                <div className="fscan" data-testid="wz-folder">
                  <section
                    className={"fscan-panel" + (scanDragOver ? " is-dragover" : "")}
                    data-testid="fscan-panel"
                    onDragEnter={onScanDragEnter}
                    onDragOver={onScanDragOver}
                    onDragLeave={onScanDragLeave}
                    onDrop={onScanDrop}
                  >
                    {scanDragOver && (
                      <div className="fscan-drop-hint" aria-hidden="true">
                        <FolderOpen size={18} aria-hidden="true" /> Drop folders to add them
                      </div>
                    )}
                    <header className="fscan-panel-head">
                      <span className="fscan-panel-ico" aria-hidden="true"><FolderOpen size={16} /></span>
                      <div className="fscan-panel-titles">
                        <h3>Where to look</h3>
                        <p>Folders on this PC that hold installed games.</p>
                      </div>
                      <button type="button" className="fscan-add" data-testid="fscan-browse" onClick={addScanRoot}>
                        <Plus size={14} aria-hidden="true" />
                        Add a folder…
                      </button>
                    </header>
                    {scanRoots.length > 0 ? (
                      <ul className="fscan-roots" data-testid="fscan-roots">
                        {scanRoots.map(root => {
                          const free = scanFree[root];
                          const freeClass = typeof free === "number" ? "fscan-free" : "fscan-free is-pending";
                          let freeText = "Checking…";
                          if (typeof free === "number") freeText = `${formatBytes(free)} free`;
                          else if (free === null) freeText = "Space unknown";
                          return (
                            <li key={root} className="fscan-root">
                              <span className="fscan-root-tile" aria-hidden="true"><FolderOpen size={15} /></span>
                              <span className="fscan-root-text">
                                <b title={root}>{rootBaseName(root)}</b>
                                <em title={root}>{root}</em>
                              </span>
                              <span className={freeClass}>{freeText}</span>
                              <button
                                type="button"
                                className="fscan-root-x"
                                aria-label={`Remove ${root}`}
                                data-testid="fscan-root-remove"
                                onClick={() => removeScanRoot(root)}
                              >
                                ×
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <button
                        type="button"
                        className="fscan-roots-empty fscan-dropzone"
                        data-testid="fscan-empty-add"
                        onClick={addScanRoot}
                      >
                        <span className="fscan-drop-ico" aria-hidden="true"><FolderOpen size={20} /></span>
                        <b>Add a folder</b>
                        <span>or drop a folder here</span>
                      </button>
                    )}
                    <footer className="fscan-panel-foot">
                      <p className="fscan-note">Scans up to 4 subfolder levels deep; nothing is moved or changed.</p>
                      <button
                        type="button"
                        className={"btn fscan-go" + (scanData ? "" : " btn-primary")}
                        data-testid="fscan-scan"
                        disabled={!scanRoots.length || scanPhase === "scanning" || scanPhase === "importing"}
                        onClick={runScan}
                      >
                        {scanGoLabel}
                      </button>
                    </footer>
                  </section>

                  {scanError && <div className="form-error" data-testid="fscan-error">{scanError}</div>}
                  {scanPhase === "scanning" && (
                    <>
                      <div className="fscan-skeleton" data-testid="fscan-scanning" aria-hidden="true">
                        <span className="fscan-skel-row" />
                        <span className="fscan-skel-row" />
                        <span className="fscan-skel-row" />
                      </div>
                      {scanProgress && (
                        <p className="fscan-note fscan-progress" data-testid="fscan-progress-text" role="status">
                          Scanning… {Number(scanProgress.visited) || 0} folders checked
                        </p>
                      )}
                    </>
                  )}
                  {scanImportWarnings.length > 0 && (
                    <ul className="fscan-note fscan-import-warnings" data-testid="fscan-import-warnings">
                      {scanImportWarnings.map((warning, index) => (
                        <li key={`${index}:${warning}`}>{warning}</li>
                      ))}
                    </ul>
                  )}

                  {scanData && (
                    <section className="fscan-results" data-testid="fscan-results">
                      <div className="fscan-stats">
                        <span className="fscan-stat is-lead" data-testid="fscan-count">
                          <b>{scanData.counts.found || 0}</b> found
                        </span>
                        <span className={"fscan-stat is-on" + (scanSelected.size ? "" : " is-zero")}>
                          <b>{scanSelected.size}</b> selected
                        </span>
                        <span
                          className="fscan-stat"
                          data-testid="fscan-inlib"
                          title="Already in your library — greyed out; use Add anyway to import a separate Folder Scan entry"
                        >
                          <b>{scanData.counts.alreadyInLibrary}</b> in library
                        </span>
                        {(scanData.counts.officialSkipped || 0) > 0 && (
                          <span
                            className="fscan-stat"
                            data-testid="fscan-official"
                            title="Steam, Epic, GOG and Lutris games are imported by their own launchers"
                          >
                            <b>{scanData.counts.officialSkipped}</b> launcher games skipped
                          </span>
                        )}
                        {scanDismissedRows.length > 0 && (
                          <button
                            type="button"
                            className="fscan-dismissed-toggle"
                            data-testid="fscan-dismissed-toggle"
                            aria-expanded={showScanDismissed}
                            aria-controls="fscan-dismissed-group"
                            onClick={() => setShowScanDismissed(value => !value)}
                          >
                            {showScanDismissed ? "Hide dismissed" : `Show dismissed (${scanDismissedRows.length})`}
                          </button>
                        )}
                      </div>

                      {scanRows.length === 0 && (
                        <div className="fscan-empty" data-testid="fscan-empty">
                          <b>{scanEmptyTitle}</b>
                          <p>{scanEmptyText}</p>
                        </div>
                      )}

                      {scanRows.length > 0 && (
                        <div className="fscan-toolbar" data-testid="fscan-toolbar">
                          <label className="fscan-filter">
                            <SearchIcon size={13} aria-hidden="true" />
                            <input
                              type="search"
                              className="fscan-filter-input"
                              data-testid="fscan-filter"
                              placeholder="Filter scanned games"
                              aria-label="Filter scanned games"
                              value={scanFilter}
                              onChange={event => setScanFilter(event.target.value)}
                            />
                          </label>
                          <div className="fscan-bulk" role="group" aria-label="Select scanned games">
                            <button
                              type="button"
                              className={"fscan-bulk-btn" + (scanAllVisibleSelected ? " is-on" : "")}
                              data-testid="fscan-select-all"
                              disabled={scanPhase === "importing" || scanPickableRows.length === 0}
                              onClick={() => setScanRowsSelected(scanPickableRows, !scanAllVisibleSelected)}
                            >
                              {scanSelectAllLabel}
                            </button>
                          </div>
                        </div>
                      )}

                      {scanRows.length > 0 && scanFilteredTotal === 0 && (
                        <div className="fscan-empty" data-testid="fscan-filter-empty">
                          <b>No matches for “{scanFilter.trim()}”</b>
                          <p>Try part of a game name, folder path or executable.</p>
                        </div>
                      )}

                      {scanTiers.map(tier => {
                        if (!tier.visible.length) return null;
                        // greyed (already-in-library) rows stay visible but out of the selection;
                        // the header counts the rows actually listed (the filter applies to both)
                        const pickable = tier.visible.filter(item => scanSelectable(item));
                        const selectedInGroup = pickable.filter(item => scanSelected.has(item.installPath)).length;
                        const allInGroup = pickable.length > 0 && selectedInGroup === pickable.length;
                        const someInGroup = selectedInGroup > 0;
                        // the counter matches the checkbox: selectable rows when there are any
                        const countLabel = pickable.length ? `${selectedInGroup}/${pickable.length}` : String(tier.visible.length);
                        const countTitle = pickable.length
                          ? `${selectedInGroup} of ${pickable.length} selected`
                          : `${tier.visible.length} already in your library`;
                        return (
                          <section
                            className={`fscan-group is-${tier.badgeKey}`}
                            key={tier.id}
                            data-testid={`fscan-group-${tier.id}`}
                          >
                            <header className="fscan-group-head">
                              <span className={`fscan-badge is-${tier.badgeKey}`}>{tier.badge}</span>
                              <span className="fscan-group-titles">
                                <span className="fscan-group-title">{tier.title}</span>
                                {tier.sub && <span className="fscan-group-sub">{tier.sub}</span>}
                              </span>
                              <span
                                className="fscan-group-count"
                                data-testid={`fscan-group-count-${tier.id}`}
                                title={countTitle}
                              >
                                {countLabel}
                              </span>
                              <label
                                className={"fscan-check fscan-gcheck" + (someInGroup && !allInGroup ? " is-mixed" : "")}
                                title={allInGroup ? `Deselect all in ${tier.title}` : `Select all in ${tier.title}`}
                              >
                                <input
                                  type="checkbox"
                                  data-testid={`fscan-group-check-${tier.id}`}
                                  aria-label={allInGroup ? `Deselect all: ${tier.title}` : `Select all: ${tier.title}`}
                                  checked={allInGroup}
                                  ref={el => {
                                    if (el) el.indeterminate = someInGroup && !allInGroup;
                                  }}
                                  disabled={scanPhase === "importing" || pickable.length === 0}
                                  onChange={() => setScanRowsSelected(pickable, !allInGroup)}
                                />
                                <span>Select all</span>
                              </label>
                            </header>
                            <ul className="fscan-list">
                              {tier.visible.map(item => {
                                const addedAnyway = Boolean(item.inLibrary) && scanAddAnyway.has(item.installPath);
                                let inlibText = item.inLibraryElsewhere
                                  ? "Already in your Library from another folder"
                                  : "Already in your Library";
                                if (addedAnyway) inlibText = "Adding anyway as a separate Folder Scan entry";
                                return (
                                <li
                                  key={item.installPath}
                                  className={
                                    "fscan-item" +
                                    ((item.executables || []).length > 1 ? " is-multi" : "") +
                                    (item.inLibrary ? " is-inlib" : "") +
                                    (addedAnyway ? " is-anyway" : "")
                                  }
                                >
                                  <label className="fscan-check">
                                    <input
                                      type="checkbox"
                                      data-testid="fscan-item"
                                      checked={scanSelected.has(item.installPath)}
                                      disabled={scanPhase === "importing" || (Boolean(item.inLibrary) && !addedAnyway)}
                                      onChange={() => toggleScanItem(item.installPath)}
                                    />
                                    <ScanBanner item={item} />
                                    <span className="fscan-info">
                                      <b title={item.name}>{item.name}</b>
                                      <em title={item.installPath}>{shortScanPath(item)}</em>
                                      {item.evidence.length > 0 && (
                                        <span className="fscan-evidence" title={item.evidence.join("; ")}>{item.evidence.join("; ")}</span>
                                      )}
                                      {item.inLibrary ? (
                                        <span
                                          className={"fscan-inlib-note" + (addedAnyway ? " is-anyway" : "")}
                                          data-testid="fscan-inlib-note"
                                        >
                                          <span className="fscan-inlib-text">
                                            <AlertTriangle size={12} aria-hidden="true" />
                                            <span title={inlibText}>{inlibText}</span>
                                          </span>
                                          <button
                                            type="button"
                                            className="fscan-add-anyway"
                                            data-testid="fscan-add-anyway"
                                            disabled={scanPhase === "importing"}
                                            onClick={() => toggleAddAnyway(item.installPath)}
                                          >
                                            {addedAnyway ? "Cancel" : (<><Plus size={11} aria-hidden="true" /> Add anyway</>)}
                                          </button>
                                        </span>
                                      ) : null}
                                    </span>
                                  </label>
                                  <span className="fscan-tools">
                                    {item.executables.length > 1 ? (
                                      <label className="fscan-exe-wrap">
                                        <span className="fscan-exe-label">Executable</span>
                                        <Select
                                          className="fscan-exe"
                                          data-testid="fscan-exe"
                                          aria-label={`Executable for ${item.name}`}
                                          value={scanExe[item.installPath] || (item.executables[0] || {}).path || ""}
                                          onChange={event =>
                                            setScanExe(prev => ({ ...prev, [item.installPath]: event.target.value }))
                                          }
                                        >
                                          {item.executables.map(exe => (
                                            <option key={exe.path} value={exe.path}>{exe.name}</option>
                                          ))}
                                        </Select>
                                      </label>
                                    ) : (
                                      <span className="fscan-exe-wrap">
                                        <span className="fscan-exe-label">Executable</span>
                                        <span className="fscan-exe-single" title={(item.executables[0] || {}).path || ""}>
                                          {(item.executables[0] || {}).name || "No executable"}
                                        </span>
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      className="fscan-dismiss"
                                      data-testid="fscan-dismiss"
                                      onClick={() => openScanPick(item)}
                                    >
                                      Not this game
                                    </button>
                                  </span>
                                </li>
                                );
                              })}
                            </ul>
                          </section>
                        );
                      })}

                      {scanDismissedRows.length > 0 && (
                        <section
                          id="fscan-dismissed-group"
                          hidden={!showScanDismissed}
                          className="fscan-group is-dismissed"
                          data-testid="fscan-dismissed-group"
                        >
                          <header className="fscan-group-head">
                            <span className="fscan-badge is-dismissed">Dismissed</span>
                            <span className="fscan-group-titles">
                              <span className="fscan-group-title">Hidden from scan</span>
                              <span className="fscan-group-sub">Restore a game to bring it back into the list.</span>
                            </span>
                            <span className="fscan-group-count">{scanDismissedRows.length}</span>
                            <button
                              type="button"
                              className="fscan-bulk-btn"
                              data-testid="fscan-restore-all"
                              disabled={!scanDismissedRows.length}
                              onClick={restoreAllScanDismissed}
                            >
                              Restore all
                            </button>
                          </header>
                          {scanDismissedVisible.length === 0 ? (
                            <p className="fscan-group-sub">No dismissed matches for this filter.</p>
                          ) : (
                          <ul className="fscan-list">
                            {scanDismissedVisible.map(item => (
                              <li key={item.installPath} className="fscan-item" data-testid="fscan-dismissed-row">
                                <span className="fscan-info">
                                  <b>{item.name}</b>
                                  <em title={item.installPath}>{shortScanPath(item)}</em>
                                  {item.evidence.length > 0 && (
                                    <span className="fscan-evidence">{item.evidence.join("; ")}</span>
                                  )}
                                </span>
                                <span className="fscan-tools">
                                  <button
                                    type="button"
                                    className="fscan-dismiss"
                                    data-testid="fscan-restore"
                                    onClick={() => restoreScanItem(item.installPath)}
                                  >
                                    Restore
                                  </button>
                                </span>
                              </li>
                            ))}
                          </ul>
                          )}
                        </section>
                      )}

                      {scanData.skippedRoots && scanData.skippedRoots.length > 0 && (
                        <p className="fscan-note">
                          {scanData.skippedRoots.map(item => `${item.path}: ${item.error}`).join("; ")}
                        </p>
                      )}
                      {scanData.warnings && scanData.warnings.length > 0 && (
                        <p className="fscan-note" data-testid="fscan-warnings">{scanData.warnings.join("; ")}</p>
                      )}
                      {scanHomesError && (
                        <p className="fscan-note" data-testid="fscan-homes-error">
                          Couldn’t check other launchers for saved game data — tick a game to try again.
                        </p>
                      )}
                    </section>
                  )}

                  {scanPick &&
                    createPortal(
                        <div
                          className="fscan-pick-backdrop"
                          role="presentation"
                          onMouseDown={event => {
                            if (event.target === event.currentTarget) closeScanPick();
                          }}
                        >
                          <div
                            className="fscan-pick"
                            role="dialog"
                            aria-modal="true"
                            aria-label="Which game is this?"
                            data-testid="fscan-pick"
                          >
                            <header className="fscan-pick-head">
                              <span className="fscan-panel-ico" aria-hidden="true"><SearchIcon size={15} /></span>
                              <div className="fscan-pick-titles">
                                <h3>Which game is this?</h3>
                                <p title={scanPick.installPath}>{scanPick.installPath}</p>
                              </div>
                              <button type="button" className="fscan-pick-x" aria-label="Close" onClick={closeScanPick}>
                                ×
                              </button>
                            </header>
                            <form
                              className="fscan-pick-search"
                              onSubmit={event => {
                                event.preventDefault();
                                runPickSearch(pickQuery);
                              }}
                            >
                              <input
                                className="fscan-pick-input"
                                data-testid="fscan-pick-query"
                                value={pickQuery}
                                autoFocus
                                spellCheck={false}
                                placeholder="Search for the game name"
                                onChange={event => setPickQuery(event.target.value)}
                              />
                              <button
                                type="submit"
                                className="btn"
                                data-testid="fscan-pick-search"
                                disabled={!pickQuery.trim() || pickPhase === "searching"}
                              >
                                {pickPhase === "searching" ? "Searching…" : "Search"}
                              </button>
                            </form>
                            <div className="fscan-pick-body">
                              {pickError && <div className="form-error">{pickError}</div>}
                              {pickPhase === "searching" && <p className="fscan-note">Searching the game catalog…</p>}
                              {pickPhase === "done" && pickResults.length === 0 && (
                                <p className="fscan-note">
                                  No game matched "{pickSearched}". Try another name or add it as its own game.
                                </p>
                              )}
                              {pickResults.map(item => {
                                const year = item.releaseDate ? item.releaseDate.slice(0, 4) : "";
                                const studio = (item.producers || []).join(", ");
                                let sub = studio;
                                if (year && studio) sub = `${year} · ${studio}`;
                                else if (year) sub = year;
                                return (
                                  <button
                                    type="button"
                                    className="fscan-pick-row"
                                    key={item.slug}
                                    data-testid={`fscan-pick-${item.slug}`}
                                    onClick={() =>
                                      applyScanPick(scanPick, {
                                        name: item.name,
                                        evidence: `Chosen by you: ${item.name}`,
                                      })
                                    }
                                  >
                                    {item.image ? (
                                      <img className="fscan-pick-img" src={thumbUrl(item.image)} alt="" loading="lazy" />
                                    ) : (
                                      <span className="fscan-pick-img fscan-pick-noimg" aria-hidden="true">
                                        {item.name.slice(0, 1)}
                                      </span>
                                    )}
                                    <span className="fscan-pick-text">
                                      <b>{item.name}</b>
                                      {sub && <em>{sub}</em>}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                            <footer className="fscan-pick-foot">
                              <button
                                type="button"
                                className="fscan-pick-remove"
                                data-testid="fscan-pick-remove"
                                onClick={() => {
                                  dismissScanItem(scanPick.installPath);
                                  closeScanPick();
                                }}
                              >
                                Remove from scan
                              </button>
                              <span className="pnl-spacer" />
                              <button type="button" className="btn btn-ghost" data-testid="fscan-pick-cancel" onClick={closeScanPick}>
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary"
                                data-testid="fscan-pick-own"
                                onClick={() =>
                                  applyScanPick(scanPick, {
                                    name: scanPick.detectedName || scanPick.name,
                                    evidence: "Added as its own game",
                                  })
                                }
                              >
                                Add as its own game
                              </button>
                            </footer>
                          </div>
                        </div>,
                      document.body
                    )}
                </div>
              ) : (
              <>
              <label className="field field-wide">
                <span>Game name <ReqTag /></span>
                {source === "metadata" ? (
                  <div className="wz-name-row">
                    <span className="wz-search-wrap">
                      <SearchIcon size={16} className="wz-search-ico" aria-hidden="true" />
                      <input
                        data-testid="wz-name"
                        required
                        maxLength={200}
                        autoFocus
                        placeholder="Search by title, e.g. God of War or Hades"
                        value={name}
                        onChange={event => changeName(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            findMetadata();
                          }
                        }}
                      />
                    </span>
                    <button
                      type="button"
                      className={"wz-search-btn" + (meta ? " is-secondary" : "")}
                      data-testid="wz-lookup"
                      disabled={!name.trim() || lookup.loading}
                      onClick={findMetadata}
                    >
                      {lookup.loading ? "Searching…" : "Search"}
                    </button>
                  </div>
                ) : (
                  <input
                    data-testid="wz-name"
                    required
                    maxLength={200}
                    autoFocus
                    placeholder="Game title"
                    value={name}
                    onChange={event => changeName(event.target.value)}
                  />
                )}
              </label>

              {source === "metadata" && metaLoading && (
                <p className="wz-fetching" data-testid="wz-fetching">
                  <span className="wz-spin" aria-hidden="true" />
                  Fetching details from IGN…
                </p>
              )}
              {source === "metadata" && lookup.error && (
                <p className="wz-note wz-warn" data-testid="wz-lookup-error">
                  Metadata lookup failed ({lookup.error}). You can still continue, or switch to Custom entry.
                </p>
              )}

              {source === "metadata" && lookup.loading && (
                <div className="wz-skel" data-testid="wz-skel" aria-hidden="true">
                  {[0, 1, 2].map(index => (
                    <div className="wz-skel-row" key={index}>
                      <span className="wz-skel-img" />
                      <span className="wz-skel-lines"><i /><i /></span>
                    </div>
                  ))}
                </div>
              )}

              {source === "metadata" && lookup.results && lookup.results.length > 0 && (
                <div className="wz-results-head" data-testid="wz-results-head">
                  <span>IGN results</span>
                  <em>{lookup.results.length} {lookup.results.length === 1 ? "match" : "matches"}</em>
                </div>
              )}

              {source === "metadata" && lookup.results && (
                <div className="wz-results" data-testid="wz-results" role="listbox" aria-label="IGN search results">
                  {lookup.results.length === 0 && (
                    <div className="wz-blank wz-blank-miss" data-testid="wz-noresults">
                      <span className="wz-blank-ico" aria-hidden="true"><Info size={17} /></span>
                      <div>
                        <b>No matches on IGN for “{name.trim()}”</b>
                        <p>Try a shorter title, or enter the game by hand.</p>
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="wz-noresults-custom"
                          onClick={() => switchSource("custom")}
                        >
                          Switch to Custom entry
                        </button>
                      </div>
                    </div>
                  )}
                  {lookup.results.map(item => (
                    <button
                      type="button"
                      key={item.slug}
                      className="wz-result"
                      data-testid={`wz-result-${item.slug}`}
                      onClick={() => chooseResult(item)}
                    >
                      {item.image ? (
                        <img className="wz-result-img" src={thumbUrl(item.image)} alt="" loading="lazy" />
                      ) : (
                        <span className="wz-result-img wz-result-noimg" aria-hidden="true">{item.name.slice(0, 1)}</span>
                      )}
                      <span className="wz-result-text">
                        <span className="wz-result-name-row">
                          <span className="wz-result-name">{item.name}</span>
                          {item.releaseDate && <span className="wz-result-year">{item.releaseDate.slice(0, 4)}</span>}
                        </span>
                        <span className="wz-result-studio">{(item.producers || []).join(", ") || "Studio unknown"}</span>
                        {item.platforms && item.platforms.length > 0 && (
                          <span className="wz-result-chips">
                            {item.platforms.slice(0, 4).map(platform => (
                              <i key={platform}>{shortPlatform(platform)}</i>
                            ))}
                            {item.platforms.length > 4 && <i className="wz-chip-more">+{item.platforms.length - 4}</i>}
                          </span>
                        )}
                      </span>
                      <ChevronRight size={16} className="wz-result-go" aria-hidden="true" />
                    </button>
                  ))}
                </div>
              )}

              {source === "metadata" && meta && (
                <div className="wz-metacard" data-testid="wz-meta-ok">
                  <div className="wz-metabanner">
                    {meta.image ? (
                      <img data-testid="wz-meta-banner" src={bannerUrl(meta.image)} alt={meta.name || ""} fetchPriority="high" />
                    ) : (
                      <span className="wz-metabanner-fallback" aria-hidden="true">{(meta.name || "?").slice(0, 1)}</span>
                    )}
                  </div>
                  <div className="wz-metabody">
                    <div className="wz-metahead">
                      <span className="wz-meta-kicker">Metadata downloaded</span>
                      <span className="wz-ign-badge">IGN</span>
                    </div>
                    <div className="wz-meta-title" data-testid="wz-meta-title">{meta.name || name}</div>
                    <div className="wz-metafacts">
                      <div className="wz-metafact">
                        <span>Release date</span>
                        <b>{meta.releaseDate ? prettyDate(meta.releaseDate) : "None"}</b>
                      </div>
                      <div className="wz-metafact">
                        <span>Developer</span>
                        <b data-testid="wz-meta-developer">{(meta.producers || []).join(", ") || "None"}</b>
                      </div>
                      <div className="wz-metafact">
                        <span>Publisher</span>
                        <b data-testid="wz-meta-publisher">{(meta.publishers || []).join(", ") || "None"}</b>
                      </div>
                    </div>
                    <div className="wz-metaplat">
                      <span className="wz-metacell-label">Platforms</span>
                      <span className="wz-result-chips">
                        {(meta.platforms || []).map(platform => (
                          <i key={platform}>{shortPlatform(platform)}</i>
                        ))}
                        {(!meta.platforms || !meta.platforms.length) && <em>None</em>}
                      </span>
                    </div>
                    {(meta.review && meta.review.score != null) || (meta.hltb && meta.hltb.main) || (meta.community && meta.community.score != null) ? (
                      <div className="wz-metastats">
                        {meta.review && meta.review.score != null && (
                          <div className="wz-metastat wz-metastat-ign">
                            <span>IGN review</span>
                            <div className="wz-metastat-line">
                              <b>
                                {meta.review.score}
                                <small>/10</small>
                              </b>
                              {meta.review.verdict ? <em>{meta.review.verdict}</em> : null}
                            </div>
                          </div>
                        )}
                        {meta.hltb && meta.hltb.main && (
                          <div className="wz-metastat wz-metastat-hltb">
                            <span>How long to beat</span>
                            <div className="wz-metastat-line">
                              <b>
                                {meta.hltb.main}
                                <small>h</small>
                              </b>
                              <em>main story</em>
                            </div>
                          </div>
                        )}
                        {meta.community && meta.community.score != null && (
                          <div className="wz-metastat wz-metastat-comm" data-testid="wz-meta-community">
                            <span>Player reviews</span>
                            <div className="wz-metastat-line">
                              <b>
                                {meta.community.score}
                                <small>/10</small>
                              </b>
                              <em>{compactCount(meta.community.count)} rated</em>
                            </div>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}

              {source === "custom" && (
                <div className="wz-sec-head"><span>Details</span><OptTag /></div>
              )}
              {source === "custom" && (
                <div className="wz-grid2">
                  <label className="field">
                    <span>Release date</span>
                    <input type="date" data-testid="wz-release" value={releaseDate} onChange={event => setReleaseDate(event.target.value)} />
                  </label>
                  <label className="field">
                    <span>Developer</span>
                    <input data-testid="wz-developer" maxLength={60} value={developer} onChange={event => setDeveloper(event.target.value)} />
                  </label>
                  <label className="field">
                    <span>Publisher</span>
                    <input data-testid="wz-publisher" maxLength={60} value={publisher} onChange={event => setPublisher(event.target.value)} />
                  </label>
                </div>
              )}

              {source === "custom" && (
                <DescriptionField prefix="wz" value={description} onChange={setDescription} />
              )}

              {(source === "custom" || meta) && (
                <div className="wz-sec-head">
                  <span>Version{source === "custom" || dlcOptions.length > 0 ? " & DLC" : ""}</span>
                  <OptTag />
                </div>
              )}
              {source === "custom" ? (
                <div className="wz-grid-2col">
                  <label className="field">
                    <span>Version</span>
                    <input
                      data-testid="wz-version"
                      maxLength={80}
                      placeholder="e.g. v1.0.12 or Build 204.2"
                      value={version}
                      onChange={event => setVersion(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>DLC</span>
                    <input
                      data-testid="wz-dlc"
                      maxLength={2000}
                      placeholder="Comma separated DLC names"
                      value={dlc}
                      onChange={event => setDlc(event.target.value)}
                    />
                  </label>
                </div>
              ) : meta ? (
                <>
                  <label className="field field-wide">
                    <span>Version{version && /^Build \d+$/.test(version) ? " (latest Steam build)" : ""}</span>
                    <input
                      data-testid="wz-version"
                      maxLength={80}
                      placeholder="Enter version if known"
                      value={version}
                      onChange={event => setVersion(event.target.value)}
                    />
                  </label>
                  {dlcOptions.length > 0 && (
                    <DlcField prefix="wz" options={dlcOptions} selected={[...dlcSelected]} onToggle={toggleDlc} />
                  )}
                </>
              ) : null}
              </>
              )}
            </>
          )}

          {step === 1 && (
            <>
              {source === "metadata" && !meta && (
                <p className="wz-pullnote" data-testid="wz-nometa-note">
                  {mode === "multiplayer"
                    ? "No metadata for this game. Pick the play style by hand."
                    : "No metadata for this game. Pick the play style and genres by hand."}
                </p>
              )}
              {source === "metadata" && meta && howtoLoading && (
                <p className="wz-pullnote" data-testid="wz-howto-loading">
                  Pulling genres &amp; tags from Steam…
                </p>
              )}
              <p className="wz-q">How do you play it? <ReqTag /></p>
              <PlayStyleField prefix="wz" mode={mode} sub={sub} onMode={pickMode} onSub={setSub} />

              {mode !== "multiplayer" && (
                <div className="wz-group" data-testid="wz-genre-group">
                  <span className="wz-group-label">Genres <OptTag /></span>
                  <ChipRow
                    prefix="wz"
                    kind="genre"
                    chips={genreList}
                    isOn={label => genreNames.has(label)}
                    onToggle={toggleGenreChip}
                    onAdd={addCustomGenre}
                    emptyText="No genres came back with the metadata."
                  />
                </div>
              )}

              {(tagList.length > 0 || hasMetaChips || manualChips) && (
                <div className="wz-group" data-testid="wz-tag-group">
                  <span className="wz-group-label">Tags <OptTag /></span>
                  <ChipRow
                    prefix="wz"
                    kind="tag"
                    chips={tagList}
                    isOn={label => tagNames.has(label)}
                    onToggle={toggleTagChip}
                    onAdd={addCustomTag}
                    emptyText="No tags came back with the metadata."
                  />
                </div>
              )}
              <div className="wz-group wz-store-group" data-testid="wz-store-group">
                <div className="wz-group-head">
                  <span className="wz-group-label">Store <OptTag /></span>
                  <span className="wz-group-hint" data-testid="wz-store-hint">
                    {stores.length > 0 ? `Select any that apply · ${stores.length} selected` : "Select any that apply"}
                  </span>
                </div>
                <StoreField
                  prefix="wz"
                  stores={allStores}
                  isOn={store => stores.includes(store.id)}
                  onToggle={store => toggleStore(store.id)}
                >
                  <StoreBuilder
                    prefix="wz"
                    customStores={pickerStores}
                    onStoreSaved={(entry, { isNew }) => {
                      setCustomStores(listCustomStores());
                      if (isNew) addStore(entry.id);
                    }}
                    onStoreRemoved={id => {
                      setCustomStores(listCustomStores());
                      setStores(prev => prev.filter(item => item !== id));
                    }}
                  />
                </StoreField>
              </div>
            </>
          )}

          {step === 2 && (
            <RunFields
              prefix="wz"
              requiredTarget
              value={run}
              onChange={patch => setRun(prev => ({ ...prev, ...patch }))}
              onTargetChange={setRunCheck}
              gameName={displayName}
              appid={meta && meta.steamAppId ? String(meta.steamAppId) : ""}
            />
          )}

          {step === 3 && (
            <>
              <div className="wz-summary">
                <div className="wz-summary-art">
                  {artCover ? (
                    <img src={artCover} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    <ImageIcon size={22} aria-hidden="true" />
                  )}
                </div>
                <div className="wz-summary-body">
                  <b className="wz-summary-name" data-testid="wz-review-name">{name.trim() || "Untitled game"}</b>
                  <div className="wz-summary-meta">
                    {[
                      summaryDate ? prettyDate(summaryDate) : "",
                      developer,
                      meta && meta.platforms && meta.platforms.length ? meta.platforms.join(", ") : "",
                    ]
                      .filter(Boolean)
                      .map((line, index) => (
                        <span key={index}>{line}</span>
                      ))}
                  </div>
                </div>
              </div>

              {duplicateName && (
                <div className="wz-dup" role="status" data-testid="wz-dup-review">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <span><b>Already in your library.</b> Creating this adds a second entry.</span>
                </div>
              )}
              <dl className="wz-facts" data-testid="wz-review">
                <div><dt>Store</dt><dd className={storeLabel ? undefined : "wz-empty"}>{storeLabel || "None"}</dd></div>
                <div>
                  <dt>How you play</dt>
                  <dd className={modeDef ? undefined : "wz-empty"}>
                    {modeDef ? modeDef.label + (subLabel ? ` (${subLabel})` : "") : "None"}
                  </dd>
                </div>
                <div><dt>Version</dt><dd className={version ? undefined : "wz-empty"}>{version || "None"}</dd></div>
                <div><dt>DLC</dt><dd className={dlcValue ? undefined : "wz-empty"}>{dlcValue || "None"}</dd></div>
              </dl>

              {mode !== "multiplayer" && (
                <div className="wz-reviewrow">
                  <span className="wz-group-label">Genres</span>
                  <div className="wz-staticchips" data-testid="wz-review-genres">
                    {genreNames.size === 0 && <span className="muted-text">None</span>}
                    {[...genreNames].map(label => (
                      <span key={label} className="wz-staticchip wz-staticchip-genre">{label}</span>
                    ))}
                  </div>
                </div>
              )}

              <div className="wz-reviewrow">
                <span className="wz-group-label">Tags</span>
                <div className="wz-staticchips" data-testid="wz-review-tags">
                  {tagNames.size === 0 && <span className="muted-text">None</span>}
                  {[...tagNames].map(label => (
                    <span key={label} className="wz-staticchip">{label}</span>
                  ))}
                </div>
              </div>

              {mode !== "multiplayer" && (
                <div className="wz-bucket-row" data-testid="wz-bucket-row">
                  <BucketField
                    prefix="wz"
                    value={bucketOverride}
                    autoLabel={autoOptionLabel}
                    customLabels={uniqueByCase([
                      ...addedGenres,
                      ...[...tagNames].filter(
                        label =>
                          addedTags.some(tag => tag.toLowerCase() === label.toLowerCase()) &&
                          !TAG_SUGGESTIONS.some(stock => stock.toLowerCase() === label.toLowerCase())
                      ),
                    ])}
                    onChange={chooseBucket}
                  />
                </div>
              )}

              <div className="wz-reviewrow">
                <span className="wz-group-label">Categories</span>
                <div className="wz-cat-block">
                  <div className="wz-catchips" data-testid="wz-cat-preview">
                  {storeDefs.map(def => (
                    <span className="wz-catchip" data-testid="wz-cat-store" key={def.id}>
                      <em>Store</em>
                      <StoreLogo id={def.id} image={def.image} size={14} />
                      <b>{storeDisplayName(def.id)}</b>
                    </span>
                  ))}
                  {modeDef && (
                    <span className="wz-catchip" data-testid="wz-cat-playable">
                      <em>Playable</em>
                      <ModeGlyph id={modeDef.id} size={14} />
                      <b>{modeDef.label}</b>
                      {subLabel && (
                        <span className="wz-catchip-sub">
                          <SubGlyph id={sub} size={12} /> {subLabel}
                        </span>
                      )}
                      {effectiveBucket && (
                        <span className="wz-catchip-sub">
                          <GenreGlyph id={effectiveBucket.id} label={effectiveBucket.label} size={13} /> {effectiveBucket.label}
                        </span>
                      )}
                    </span>
                  )}
                    {!storeDefs.length && !modeDef && <span className="muted-text">None yet. Go back to pick how you play.</span>}
                  </div>
                  <p className="wz-cat-caption">This is the card this game sits under in the Library hub. It uses the primary genre; other selected genres and tags refine matching.</p>
                </div>
              </div>

              <span className="wz-group-label">Artwork</span>
              <div className="wz-artsearch" data-testid="wz-artpick">
                {ARTWORK_KINDS.map(item => {
                  const [current, update] = artState[item.id];
                  return (
                    <ArtworkSearch
                      key={item.id}
                      kind={item.id}
                      label={item.label}
                      value={current}
                      defaultQuery={name.trim()}
                      testId={`wz-art-${item.id}`}
                      onPick={url => {
                        artTouchedRef.current[item.id] = true;
                        update(url);
                      }}
                      onClear={() => {
                        artTouchedRef.current[item.id] = true;
                        update("");
                      }}
                    />
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="wz-actions">
          {scanPhase === "importing" ? (
            <button
              type="button"
              className="btn btn-ghost"
              data-testid="fscan-cancel-import"
              disabled={scanCancelling}
              onClick={cancelScanImport}
            >
              {scanCancelling ? "Cancelling…" : "Cancel import"}
            </button>
          ) : scanPhase === "scanning" ? (
            <button
              type="button"
              className="btn btn-ghost"
              data-testid="fscan-cancel-scan"
              disabled={scanCancelling}
              onClick={cancelFolderScan}
            >
              {scanCancelling ? "Cancelling…" : "Cancel scan"}
            </button>
          ) : step > 0 ? (
            <button type="button" className="btn" data-testid="wz-back" onClick={() => setStep(step - 1)}>
              Back
            </button>
          ) : (
            <button type="button" className="btn btn-ghost" data-testid="wz-cancel" onClick={onClose}>
              Cancel
            </button>
          )}
          <span className="pnl-spacer" />
          {scanPhase === "importing" && scanCopy && (
            <span className="wz-next-hint is-progress" data-testid="fscan-progress" role="status">
              Copying game data ({scanCopy.index} of {scanCopy.total}) — {scanCopy.name}
            </span>
          )}
          {scanPhase !== "importing" && scanImportNotice && (
            <span className="wz-next-hint" data-testid="fscan-cancel-notice" role="status">
              {scanImportNotice}
            </span>
          )}
          {!canNext && !(scanPhase === "importing" && scanCopy) && (
            <span
              className={"wz-next-hint" + (step === 2 && runCheck.state === "error" ? " is-error" : "")}
              data-testid="wz-next-hint"
              role="status"
            >
              {step === 2 && runCheck.state === "error" && <AlertTriangle size={12} aria-hidden="true" />}
              {nextHint}
            </span>
          )}
          {duplicateName && step === 0 && source !== "folder" && (
            <span className="wz-foot-dup" role="status" data-testid="wz-dup-foot">
              <AlertTriangle size={14} aria-hidden="true" />
              Already in your library. Adding it again creates a second entry.
            </span>
          )}
          {source === "folder" ? (
            <button
              type="button"
              className="btn btn-primary"
              data-testid="wz-folder-add"
              disabled={!scanSelected.size || scanPhase === "importing"}
              onClick={() => importScanned()}
            >
              {folderAddLabel}
            </button>
          ) : step < steps.length - 1 ? (
            <button
              type="button"
              className="btn btn-primary"
              data-testid="wz-next"
              disabled={!canNext}
              onClick={() => setStep(step + 1)}
            >
              Next
            </button>
          ) : (
            <button type="button" className="btn btn-primary" data-testid="wz-create" disabled={saving} onClick={create}>
              {saving ? "Creating…" : "Create game"}
            </button>
          )}
        </div>
      </div>
      {scanNotice && scanNoticeRows.length > 0 &&
        createPortal(
          <div
            className="fscan-pick-backdrop"
            role="presentation"
            onMouseDown={event => {
              if (event.target === event.currentTarget) closeScanNotice();
            }}
          >
            <div
              ref={scanNoticeRef}
              tabIndex={-1}
              className="fscan-pick fscan-data-notice"
              role="dialog"
              aria-modal="true"
              aria-label="Game data detected"
              data-testid="fscan-data-notice"
            >
              <header className="fscan-pick-head">
                <span className="fscan-panel-ico" aria-hidden="true">
                  <Info size={15} />
                </span>
                <div className="fscan-pick-titles">
                  <h3>Game data detected</h3>
                  <p>
                    Saves from another launcher were found for {scanNoticeRows.length} selected{" "}
                    {scanNoticeRows.length === 1 ? "game" : "games"}.
                  </p>
                </div>
                <button
                  type="button"
                  className="fscan-pick-x"
                  aria-label="Close"
                  data-testid="fscan-data-close"
                  onClick={closeScanNotice}
                >
                  ×
                </button>
              </header>
              <div className="fscan-pick-body fscan-data-body">
                {scanNoticeRows.map(item => {
                  const candidates = scanHomes[item.installPath] || [];
                  const preferred = candidates.find(candidate => candidate.hasData) || candidates[0];
                  const value = scanPrefix[item.installPath] ?? (preferred ? `copy|${preferred.path}` : "");
                  return (
                    <div className="fscan-data-row" key={item.installPath} data-testid="fscan-data-row">
                      <div className="fscan-data-info">
                        <b>{item.name}</b>
                        <em title={item.installPath}>{shortScanPath(item)}</em>
                      </div>
                      <label className="fscan-data-pick">
                        <span>Game data</span>
                        <Select
                          className="fscan-exe fscan-data"
                          data-testid="fscan-data-choice"
                          aria-label={`Game data for ${item.name}`}
                          value={value}
                          onChange={event =>
                            setScanPrefix(prev => ({ ...prev, [item.installPath]: event.target.value }))
                          }
                        >
                          {scanDataOptions(candidates)}
                        </Select>
                      </label>
                    </div>
                  );
                })}
              </div>
              <footer className="fscan-pick-foot">
                <span className="fscan-data-note">
                  Copies go into MySweetLauncher’s own prefix; the other launcher’s data stays untouched.
                </span>
                <span className="pnl-spacer" />
                <button
                  type="button"
                  className="btn btn-ghost"
                  data-testid="fscan-data-cancel"
                  onClick={closeScanNotice}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="fscan-data-confirm"
                  onClick={() => {
                    closeScanNotice();
                    importScanned(true);
                  }}
                >
                  Add {scanSelected.size} {scanSelected.size === 1 ? "game" : "games"}
                </button>
              </footer>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
