import { useEffect, useMemo, useRef, useState } from "react";
import { Database, EyeOff, Gamepad2, Heart, Image, Info, Rocket, Tags } from "lucide-react";
import {
  GENRES,
  MODES,
  STORES,
  TAG_SUGGESTIONS,
  genreIcon,
  isBuiltinGenre,
  isKnownGenreLabel,
  isStoreCategory,
  matchSignature,
  parsePlayableCategory,
  smartGenreBucket,
  smartPlayableCategory,
  storeCategory,
  storeLabelFromCategory,
  toggleStoreCategory,
  withPlayableCategory,
} from "./categories.mjs";
import { listCustomStores } from "./customStores.mjs";
import { artworkUrl } from "./smartCollections.mjs";
import ArtworkSearch from "./ArtworkSearch.jsx";
import { BucketField, ChipRow, DescriptionField, DlcField, PlayStyleField, StoreBuilder, StoreField, chipSlug } from "./editorFields.jsx";
import {
  ARTWORK_POLICY_VERSION,
  MODE_WORDS,
  epicNamespaceFor,
  fetchArtworkForKind,
  isEpicImported,
  verifiedHowToPlay,
  clearArtworkManual,
  markArtworkManual,
  readEnrichMarks,
  uniqueByCase,
  writeEnrichMarks,
} from "./enrich.mjs";
import RunFields from "./RunFields.jsx";
import Select from "./Select.jsx";
import { YearPicker } from "./YearPicker.jsx";
import SeriesPicker from "./SeriesPicker.jsx";
import MetadataMatchDialog from "./MetadataMatch.jsx";
import UnlinkMetadataDialog from "./MetadataUnlink.jsx";
import { getEpicGame, getHowToPlay, getIgnGame } from "./discoverApi.mjs";

/** Keep a trusted link appid when verification rejects it only because of a renamed title;
 * when the how-to-play retry resolved a different, name-verified Steam appid use that instead. */
function verifyReplacementAppid(howto, knownAppid) {
  const replacement = howto && howto.matched ? normalizeSteamAppid(howto.appid) : "";
  return replacement && replacement !== knownAppid ? replacement : knownAppid;
}
import {
  applyMetadataPick,
  artworkReviewRow,
  isIgnUrl,
  metadataReviewRows,
  replaceMetadataFields,
  unlinkForm,
  unlinkRows,
  UNLINK_FIELD_KEYS,
} from "./metadataMatch.mjs";
import { normalizeSteamAppid, parseLinksText as parseLinks, steamAppIdFromLinks } from "./steamMatch.mjs";
import { beginActivity } from "./integration.mjs";
import { GenreGlyph, ModeGlyph, StoreLogo, SubGlyph } from "./wizardIcons.jsx";

const api = () => window.electron.msp.library;

export function cleanError(error) {
  return (error?.message || String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ""
  );
}

function splitList(value) {
  return String(value || "")
    .split(",")
    .map(item => item.trim())
    .filter(Boolean);
}

function scoringTagsFor(tags, genres, tagVotes) {
  if (!tagVotes) return tags;
  const have = new Set(tags.map(tag => String(tag).toLowerCase()));
  const genreLower = new Set(genres.map(genre => String(genre).toLowerCase()));
  const extra = Object.keys(tagVotes).filter(tag => {
    const lower = tag.toLowerCase();
    return !have.has(lower) && (genreLower.has(lower) || MODE_WORDS.has(lower));
  });
  return [...tags, ...extra];
}

function initialBucketManual(game) {
  if (game?.bucketManual === true) return true;
  if (game?.bucketManual !== null) return false;
  // Legacy rows (no bucketmanual flag): only infer a pin when the stored Playable genre differs
  // from what the stored genres/tags score now — unrelated category edits (Store tiles) set
  // manual.fields.categories but should not freeze the Library card genre.
  if (!game?.manual?.fields?.categories) return false;
  const playable = parsePlayableCategory(
    (game.categories || []).map(c => c.name).find(name => /^\s*Playable\s*:/i.test(name)) || ""
  );
  if (!playable || !playable.bucketLabel) return false;
  const genres = (game.genres || []).map(g => g.name);
  const tags = (game.tags || []).map(t => t.name);
  const auto = smartGenreBucket({
    genres,
    tags: scoringTagsFor(tags, genres, game.tagVotes || null),
    tagVotes: game.tagVotes || null,
  });
  if (auto && auto.label.toLowerCase() === playable.bucketLabel.toLowerCase()) return false;
  const selected = [...genres, ...tags].some(name => name.toLowerCase() === playable.bucketLabel.toLowerCase());
  return selected || Boolean(playable.bucket);
}

function formFromGame(game) {
  const now = new Date();
  const initialGenres = (game?.genres || []).map(g => g.name);
  const genreLower = new Set(initialGenres.map(name => name.toLowerCase()));
  return {
    name: game?.name || "",
    status: game?.status?.name || "",
    completedYear: String(game?.completedYear || now.getFullYear()),
    completedQuarter: `Q${game?.completedQuarter || Math.floor(now.getMonth() / 3) + 1}`,
    favorite: !!game?.favorite,
    hidden: !!game?.hidden,
    releaseDate: game?.releaseDate || "",
    developer: game?.developer?.name || "",
    publisher: game?.publisher?.name || "",
    series: game?.series?.name || "",
    genres: initialGenres.join(", "),
    tags: (game?.tags || []).map(t => t.name).filter(name => !genreLower.has(name.toLowerCase())).join(", "),
    features: (game?.features || []).map(f => f.name).join(", "),
    source: game?.source || "",
    notes: game?.notes || "",
    description: game?.description || "",
    version: game?.version || "",
    dlc: game?.dlc || "",
    categories: (game?.categories || []).map(c => c.name).join(", "),
    links: (game?.links || []).map(l => (l.label ? `${l.label} | ${l.url}` : l.url)).join("\n"),
    installDir: game?.installDir || (game?.imported && game.imported.installPath) || "",
    installSizeBytes: game?.installSizeBytes ?? (game?.imported && game.imported.sizeBytes) ?? null,
    trackingMode: game?.trackingMode || "folder",
    launchRunner: game?.launchConfig?.runner || "native",
    launchExecutable: game?.launchConfig?.executable || "",
    launchArgs: game?.launchConfig?.args || "",
    launchProtonPath: (game?.launchConfig?.env && game.launchConfig.env.PROTONPATH) || "",
    // Stored launch configs have a concrete prefix string ("" = own/fresh prefix, a copied prefix
    // source, or a shared external prefix path). Entries with no launch config stay undecided
    // (null) so the Game data picker can ask where to copy saves from when Proton is selected.
    launchPrefix: game?.launchConfig ? game.launchConfig.prefix || "" : null,
    launchPrefixSource: game?.launchConfig?.prefixSource || "",
    launchPrefixCopiedAt: game?.launchConfig?.prefixCopiedAt || "",
    preLaunch: game?.scripts?.preLaunch || "",
    postLaunch: game?.scripts?.postLaunch || "",
    postExit: game?.scripts?.postExit || "",
  };
}

function ArtworkField({ game, kind, label, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!game) return null;
  const value = game.media?.[kind] ? artworkUrl(game, kind) : "";

  const run = async action => {
    setBusy(true);
    setError("");
    const task = beginActivity(`artwork-${game.id}-${kind}`, `Saving ${label.toLowerCase()}…`, {
      detail: game.name,
    });
    try {
      await action();
      await onChanged?.();
    } catch (e) {
      setError(cleanError(e));
    } finally {
      task.end();
      setBusy(false);
    }
  };

  return (
    <div className="art-field" data-testid={`gf-art-${kind}`}>
      <ArtworkSearch
        kind={kind}
        label={label}
        value={value}
        defaultQuery={game.name || ""}
        busy={busy}
        testId={`gf-${kind}`}
        onPick={url => run(async () => {
          await api().artworkFromUrl(game.id, kind, url);
          markArtworkManual(game.id, kind, "set");
        })}
        onClear={() => run(async () => {
          await api().removeArtwork(game.id, kind);
          markArtworkManual(game.id, kind, "cleared");
        })}
        onFile={() => run(async () => {
          await api().pickArtwork(game.id, kind);
          markArtworkManual(game.id, kind, "set");
        })}
      />
      {error && <div className="form-error">{error}</div>}
    </div>
  );
}

function yearOptions(current) {
  const now = new Date().getFullYear();
  const years = [];
  for (let year = now + 1; year >= 2015; year--) years.push(year);
  if (current && !years.includes(Number(current))) years.push(Number(current));
  return years;
}

const iconProps = { size: 13, "aria-hidden": true };

/** Baseline string after a launch-data copy: the copied prefix fields merge in, everything else is untouched. */
function launchBaseline(base, next) {
  return JSON.stringify({
    ...base,
    launchPrefix: next.launchPrefix,
    launchPrefixSource: next.launchPrefixSource,
    launchPrefixCopiedAt: next.launchPrefixCopiedAt,
  });
}

// Store labels are normalized the same way in tiles and categories (storeLabelFromCategory strips
// punctuation/emoji), so draft-category matching round-trips the label through storeCategory first.
const storeLabelKey = label => (label ? storeLabelFromCategory(storeCategory("other", label)).toLowerCase() : "");
const storeCategoryKey = name => storeLabelFromCategory(name).toLowerCase();

/** Live preview of the category rows a game belongs to (Store + Playable), mirroring the wizard. */
function CategoryPreview({ categories, testId, logos = {} }) {
  const list = Array.isArray(categories) ? categories : [];
  const playable = parsePlayableCategory(list.find(name => /^\s*Playable\s*:/i.test(name)) || "");
  const modeDef = playable ? MODES.find(mode => mode.id === playable.mode) : null;
  const subDef = modeDef && modeDef.subs ? modeDef.subs.find(sub => sub.id === playable.sub) : null;
  const stores = list.filter(isStoreCategory);
  if (!playable && !stores.length) return null;
  const logoFor = name => logos[storeLabelFromCategory(name).toLowerCase()] || { id: "other", image: "" };
  return (
    <div className="gf-cat-preview" data-testid={testId}>
      <span className="gf-cat-preview-title">Library card</span>
      <div className="wz-catchips">
        {stores.map(name => {
          const logo = logoFor(name);
          return (
            <span className="wz-catchip" data-testid={`${testId}-store`} key={name}>
              <em>Store</em>
              <StoreLogo id={logo.id} image={logo.image} size={14} />
              <b>{storeLabelFromCategory(name)}</b>
            </span>
          );
        })}
        {modeDef ? (
          <span className="wz-catchip" data-testid={`${testId}-playable`}>
            <em>Playable</em>
            <span className="wz-catchip-sub">
              <ModeGlyph id={modeDef.id} size={14} />
              {modeDef.label}
            </span>
            {subDef ? (
              <span className="wz-catchip-sub">
                <SubGlyph id={subDef.id} size={12} />
                {subDef.label}
              </span>
            ) : null}
            {playable.bucketLabel ? (
              <span className="wz-catchip-sub" data-testid={`${testId}-genre`}>
                <GenreGlyph id={playable.bucket || playable.bucketLabel} label={playable.bucketLabel} size={13} />
                {playable.bucketLabel}
              </span>
            ) : null}
          </span>
        ) : null}
      </div>
      <p className="gf-cat-caption">This is the card this game sits under in the Library hub. It uses the primary genre; other selected genres and tags refine matching.</p>
    </div>
  );
}

export default function GameForm({ open, initial, lookups, onClose, onSubmit, onArtworkChanged }) {
  const [form, setForm] = useState(() => formFromGame(initial));
  const [baseline, setBaseline] = useState(() => JSON.stringify(formFromGame(initial)));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [dataPending, setDataPending] = useState(false);
  const [copyOnSave, setCopyOnSave] = useState(false);
  const [tab, setTab] = useState("basics");
  const [metaOpen, setMetaOpen] = useState(false);
  const [metaNote, setMetaNote] = useState("");
  const [metaPicking, setMetaPicking] = useState(false);
  const [metaReview, setMetaReview] = useState(null);
  const [gameTagVotes, setGameTagVotes] = useState(() =>
    initial?.tagVotes && typeof initial.tagVotes === "object" && !Array.isArray(initial.tagVotes)
      ? initial.tagVotes
      : null
  );
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinkMark, setUnlinkMark] = useState({});
  const [dlcOptions, setDlcOptions] = useState([]);
  const [customStores, setCustomStores] = useState(() => listCustomStores());
  const [dlcFor, setDlcFor] = useState(""); // the app id the options belong to (pending = mismatch)
  // Custom genres typed in this edit session: they become the Playable genre part (same as the wizard).
  const [typedGenres, setTypedGenres] = useState([]);
  const typedGenresRef = useRef([]);
  const [bucketManual, setBucketManual] = useState(() => initialBucketManual(initial));
  const [iconFailed, setIconFailed] = useState(false);
  const metaBusyRef = useRef(false);
  const unlockFieldsRef = useRef([]);
  const nameRef = useRef(null);
  const bodyRef = useRef(null);
  const formRef = useRef(form);
  formRef.current = form;
  const editing = Boolean(initial?.id);
  const dirty = JSON.stringify(form) !== baseline;
  // Parsed once per baseline change — the unlink rows, the metadata review and the data merge compare against it.
  const baselineObj = useMemo(() => {
    try {
      return JSON.parse(baseline) || {};
    } catch {
      return {};
    }
  }, [baseline]);

  // Reset only when the modal opens or switches to another game — artwork uploads
  // reload `initial` but must not wipe unsaved edits.
  useEffect(() => {
    if (open) {
      const next = formFromGame(initial);
      setForm(next);
      setBaseline(JSON.stringify(next));
      setError("");
      setSaving(false);
      setDataPending(false);
      setTab("basics");
      setMetaOpen(false);
      setMetaNote("");
      setMetaPicking(false);
      setMetaReview(null);
      setUnlinkOpen(false);
      setCustomStores(listCustomStores());
      setTypedGenres([]);
      typedGenresRef.current = [];
      setBucketManual(initialBucketManual(initial));
      unlockFieldsRef.current = [];
      setIconFailed(false);
      // stale copy/decision flags must not leak into the next open or another game
      setCopyOnSave(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initial?.id]);

  useEffect(() => {
    if (!open) return undefined;
    const id = requestAnimationFrame(() => nameRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open, initial?.id]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key !== "Escape" || saving || metaOpen || unlinkOpen) return;
      // an open combobox inside the dialog (Select / SeriesPicker) owns this Escape first
      const target = event.target;
      if (target && target.getAttribute && target.getAttribute("role") === "combobox" && target.getAttribute("aria-expanded") === "true")
        return;
      // the inline "Add your own" chip editor (shared ChipRow) cancels itself on Escape
      if (target && target.closest && target.closest(".wz-chipadd")) return;
      // capture + stop: don't also trip the library's Esc handlers behind the modal
      event.stopPropagation();
      onClose?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, saving, onClose, metaOpen, unlinkOpen]);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [tab]);

  // DLC chip options: the same Steam list the Add game wizard shows, fetched once per app id while
  // the dialog is open. Entries without a Steam link keep the free-text DLC field.
  const dlcAppid = editing
    ? normalizeSteamAppid(steamAppIdFromLinks(parseLinks(form.links))) || normalizeSteamAppid(initial && initial.steam && initial.steam.appid)
    : "";
  useEffect(() => {
    if (!open || !dlcAppid) {
      setDlcOptions([]);
      setDlcFor("");
      return undefined;
    }
    setDlcOptions([]); // a new app id (or a failed lookup) must never keep the previous game's list
    setDlcFor(""); // pending until THIS app id's answer lands (switching A→B→A must not look settled)
    let cancelled = false;
    getHowToPlay("", dlcAppid)
      .then(data => {
        if (!cancelled && data && data.matched && Array.isArray(data.dlc)) setDlcOptions(uniqueByCase(data.dlc));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDlcFor(dlcAppid);
      });
    return () => {
      cancelled = true;
    };
  }, [open, dlcAppid]);
  // first paint included: the answer for THIS app id has not landed yet → "Checking Steam…" row
  const dlcPending = Boolean(dlcAppid) && dlcFor !== dlcAppid;

  if (!open) return null;

  const tabs = [
    { id: "basics", label: "Basics", icon: Info },
    { id: "details", label: "Details", icon: Tags },
    ...(editing
      ? [
          { id: "launch", label: "Launch", icon: Rocket },
          { id: "artwork", label: "Artwork", icon: Image },
        ]
      : []),
  ];
  const activeTab = tabs.some(item => item.id === tab) ? tab : "basics";
  const categoryList = splitList(form.categories);
  const playable = parsePlayableCategory(categoryList.find(name => /^\s*Playable\s*:/i.test(name)) || "");
  const playableMode = playable ? MODES.find(mode => mode.id === playable.mode) : null;
  const genreNames = splitList(form.genres);
  const tagNames = splitList(form.tags);
  // Saved Steam tag vote counts (persisted with enrichment) keep the auto bucket identical to the
  // wizard/enrichment result; re-include only raw vote tags hidden by the genre/mode filter, never
  // tags the owner unticked as chips.
  const scoreTagsFor = tags => scoringTagsFor(tags, genreNames, gameTagVotes);
  const scoringTags = scoreTagsFor(tagNames);
  // Chips: the entry's own values first, then the standard genre buckets / tag suggestions.
  const genreChips = (() => {
    const selected = uniqueByCase(genreNames);
    const seen = new Set(selected.map(name => name.toLowerCase()));
    return [...selected, ...GENRES.map(genre => genre.label).filter(label => !seen.has(label.toLowerCase()))];
  })();
  const tagChips = (() => {
    const selected = uniqueByCase(tagNames);
    const seen = new Set(selected.map(name => name.toLowerCase()));
    return [
      ...selected,
      ...TAG_SUGGESTIONS.filter(
        tag =>
          !seen.has(tag.toLowerCase()) &&
          !MODE_WORDS.has(tag.toLowerCase()) &&
          !GENRES.some(genre => genre.label.toLowerCase() === tag.toLowerCase())
      ),
    ];
  })();
  // a user-typed genre (not one of the GENRES buckets) stored as the Playable genre part stays editable
  const playableCustomLabel = playable && !playable.bucket ? playable.bucketLabel || "" : "";
  const hasLabel = label => {
    const lower = String(label || "").toLowerCase();
    return (
      genreNames.some(name => name.toLowerCase() === lower) ||
      tagNames.some(name => name.toLowerCase() === lower)
    );
  };
  const hasGenre = label => genreNames.some(name => name.toLowerCase() === String(label || "").toLowerCase());
  const storedCustomActive = playableCustomLabel && hasLabel(playableCustomLabel) ? playableCustomLabel : "";
  const typedCustomActive =
    typedGenres.find(label => !isBuiltinGenre(label) && hasLabel(label)) || "";
  const customGenreNames = genreNames.filter(label => !isBuiltinGenre(label));
  const customPrimaryLabel = typedCustomActive || storedCustomActive || customGenreNames[0] || "";
  const autoBucket = smartGenreBucket({ genres: genreNames, tags: scoringTags, tagVotes: gameTagVotes });
  // Manual entries with only custom tags still get a readable Library card genre: custom genres
  // win, then the scored bucket, then the first custom tag that isn't a stock suggestion.
  const customTagFallback =
    tagNames.find(
      label =>
        !isBuiltinGenre(label) &&
        !TAG_SUGGESTIONS.some(tag => tag.toLowerCase() === label.toLowerCase())
    ) || "";
  const customLabelFor = (genres, tags, storedCustom = playableCustomLabel) => {
    const scored = scoringTagsFor(tags, genres, gameTagVotes);
    // Curated Signature first: a combination like Cartoony/Ragdoll/Physics/Explosives must become
    // a meaningful subgenre (Physics Brawler), not just the first custom token.
    const signature = matchSignature({ genres, tags: scored, tagVotes: gameTagVotes });
    if (signature) return signature.label;
    const genreLower = new Set(genres.map(name => name.toLowerCase()));
    const tagLower = new Set(tags.map(name => name.toLowerCase()));
    const present = label => genreLower.has(label.toLowerCase()) || tagLower.has(label.toLowerCase());
    const typed = typedGenresRef.current.find(label => !isBuiltinGenre(label) && present(label));
    const stored = storedCustom && present(storedCustom) ? storedCustom : "";
    const selectedGenre = genres.find(label => !isBuiltinGenre(label)) || "";
    const custom = typed || stored || selectedGenre;
    if (custom) return custom;
    const bucket = smartGenreBucket({ genres, tags: scored, tagVotes: gameTagVotes });
    if (bucket) return bucket.label;
    return (
      tags.find(
        label =>
          !isBuiltinGenre(label) &&
          !TAG_SUGGESTIONS.some(tag => tag.toLowerCase() === label.toLowerCase())
      ) || ""
    );
  };
  const autoLabel = customLabelFor(genreNames, tagNames, "") || (autoBucket ? autoBucket.label : "");
  const bucketValue = playable ? playable.bucket || (playableCustomLabel ? `custom:${playableCustomLabel}` : "") : "";
  const customGenreOptions = uniqueByCase([
    ...(playableCustomLabel ? [playableCustomLabel] : []),
    ...typedGenres.filter(label => !isBuiltinGenre(label) && hasLabel(label)),
    ...genreNames,
    ...tagNames,
  ].filter(label => label && !isBuiltinGenre(label)));
  const storeTiles = (() => {
    const tiles = STORES.map(store => ({
      key: store.id,
      label: store.label,
      logoId: store.id,
      image: "",
      category: storeCategory(store.id),
    }));
    for (const item of customStores) {
      tiles.push({
        key: item.id,
        label: item.label,
        logoId: "other",
        image: item.icon || "",
        category: storeCategory("other", item.label),
      });
    }
    const storeKey = text => storeLabelFromCategory(text).toLowerCase();
    const seen = new Set(tiles.map(tile => storeKey(tile.label)));
    categoryList.forEach((name, index) => {
      if (!isStoreCategory(name)) return;
      const label = storeLabelFromCategory(name);
      if (seen.has(storeKey(label))) return;
      seen.add(storeKey(label));
      tiles.push({ key: `other-${index}`, label, logoId: "other", image: "", category: name });
    });
    return tiles;
  })();
  const activeStoreLabels = new Set(
    categoryList.filter(isStoreCategory).map(name => storeLabelFromCategory(name).toLowerCase())
  );
  const previewLogos = Object.fromEntries(
    storeTiles.map(tile => [tile.label.toLowerCase(), { id: tile.logoId || "other", image: tile.image }])
  );

  const formSteam = steamAppIdFromLinks(parseLinks(form.links));
  const hostSteam = initial && initial.steam && initial.steam.appid ? String(initial.steam.appid) : "";
  const steamLinked = formSteam || hostSteam;
  const ignLinked = parseLinks(form.links).some(link => isIgnUrl(link.url));
  const identityArt = initial?.media?.icon && !iconFailed ? artworkUrl(initial, "icon") : "";

  // Unlink dialog rows: metadata fields the entry holds a value for + the artwork a match fetched.
  // Hand-edited fields are still listed, but start unticked so nothing you typed is wiped unseen.
  // (`unlinkMark` is the enrich mark snapshot taken when the dialog opens — localStorage is not
  // parsed on every keystroke.)
  const unlinkChoices = (() => {
    if (!initial?.id) return [];
    const mark = unlinkMark;
    const manualFields = {
      ...((initial.manual && initial.manual.fields) || {}),
      ...((mark.manual && mark.manual.fields) || {}),
    };
    // unsaved edits count as hand-edited, exactly like the metadata review
    for (const key of UNLINK_FIELD_KEYS) {
      if (String(form[key] ?? "") !== String(baselineObj[key] ?? "")) manualFields[key] = true;
    }
    const manualArt = {
      ...((initial.manual && initial.manual.art) || {}),
      ...((mark.manual && mark.manual.art) || {}),
    };
    const artLabels = { icon: "Icon", cover: "Cover image", background: "Background image" };
    const art = ["icon", "cover", "background"]
      .filter(kind => initial.media && initial.media[kind])
      .map(kind => ({
        key: `art:${kind}`,
        label: artLabels[kind],
        value: "Image stored with this game",
        manual: Boolean(manualArt[kind]),
        thumb: artworkUrl(initial, kind),
      }));
    return [...unlinkRows(form, manualFields), ...art];
  })();

  // Picking an IGN or Epic page fetches its metadata; differing fields are reviewed before anything changes.
  const applyMetadataMatch = async item => {
    if (!item || (!item.slug && item.provider !== "epic") || metaBusyRef.current) return;
    metaBusyRef.current = true;
    setMetaPicking(true);
    const task = beginActivity(`metadata-${initial?.id || "new"}`, "Updating metadata…", {
      detail: formRef.current.name || item.name || "",
    });
    try {
      const current = formRef.current;
      let ign = null;
      let howto = null;
      let epic = null;
      let resolvedAppid = "";
      const epicPick = item.provider === "epic";
      if (epicPick) {
        const result = await getEpicGame(
          item.title || item.name || current.name,
          item.namespace || ""
        );
        if (!result || !result.matched) throw new Error("Epic Games has no metadata for that title.");
        epic = result;
        // Epic games that also list on Steam keep the Steam how-to-play / appid link path.
        const knownAppid =
          normalizeSteamAppid(steamAppIdFromLinks(parseLinks(current.links))) ||
          normalizeSteamAppid(initial && initial.steam && initial.steam.appid);
        const titleForSteam = epic.title || current.name;
        const verified = await verifiedHowToPlay(
          { getHowToPlay },
          titleForSteam,
          titleForSteam,
          knownAppid
        );
        howto = verified.howto;
        if (verified.rejected && knownAppid) {
          resolvedAppid = verifyReplacementAppid(howto, knownAppid);
        } else {
          resolvedAppid =
            knownAppid || normalizeSteamAppid(howto && howto.matched ? howto.appid : "");
        }
      } else {
        const detail = await getIgnGame(item.slug, item.region || "");
        ign = { ...item, ...((detail && detail.data) || {}) };
        // IGN's embedded steamAppId is an HLTB mapping and has pointed at other Steam games
        // (Tiny Glade → Age of Mythology): verify it against the how-to-play name, retry by name,
        // and only keep the appid the verified Steam payload actually returns. The IGN result's
        // own name is the comparison title so a renamed library entry stays valid.
        const ignTitle = ign.name || formRef.current.name;
        const ignAppid = normalizeSteamAppid(ign.steamAppId);
        const verified = await verifiedHowToPlay({ getHowToPlay }, ignTitle, ignTitle, ignAppid);
        howto = verified.howto;
        resolvedAppid = normalizeSteamAppid(howto && howto.matched ? howto.appid : "");
        if (isEpicImported(initial)) {
          try {
            const result = await getEpicGame(
              ign.name || formRef.current.name,
              epicNamespaceFor(initial)
            );
            if (result && result.matched) epic = result;
          } catch {
            epic = null;
          }
        }
      }
      const picked = applyMetadataPick(current, ign, howto, { appid: resolvedAppid, epic });
      const title = (ign && ign.name) || (epic && epic.title) || item.name || current.name || "metadata";
      task.update({ detail: title });
      const rows = metadataReviewRows(current, picked);
      // Fields the owner edited by hand (or has unsaved edits in) start unchecked; automatic
      // fields can update as before. The owner can still tick any field to replace it.
      const marks = readEnrichMarks();
      const manualFields = {
        ...((initial && initial.manual && initial.manual.fields) || {}),
        ...((marks[initial?.id]?.manual && marks[initial.id].manual.fields) || {}),
      };
      const manualArt = {
        ...((initial && initial.manual && initial.manual.art) || {}),
        ...((marks[initial?.id]?.manual && marks[initial.id].manual.art) || {}),
      };
      const sources =
        [epic ? "Epic Games" : "", resolvedAppid ? "Steam" : "", ign ? "IGN" : ""].filter(Boolean).join(" / ") ||
        "IGN";
      const artRow = initial?.id ? artworkReviewRow(manualArt, `Fetched from ${sources}`) : null;
      if (!rows.length && !artRow) {
        setMetaOpen(false);
        setMetaReview(null);
        setError("");
        setMetaNote(`Fetched ${title} — no metadata fields differ from this entry.`);
        return;
      }
      const baseObj = baselineObj;
      const reviewRows = [
        ...rows.map(row => ({
          ...row,
          manual:
            Boolean(manualFields[row.key]) ||
            String(current[row.key] ?? "") !== String(baseObj[row.key] ?? ""),
        })),
        ...(artRow ? [artRow] : []),
      ];
      setMetaReview({
        title,
        ign,
        howto,
        epic,
        sources,
        appid: resolvedAppid,
        proposedForm: picked.form,
        rows: reviewRows,
      });
      setError("");
    } catch (error) {
      // close the opaque dialog first so the GameForm error banner is visible
      setMetaOpen(false);
      setMetaReview(null);
      setMetaNote("");
      setError(cleanError(error));
    } finally {
      task.end();
      metaBusyRef.current = false;
      setMetaPicking(false);
    }
  };

  // Apply only the fields ticked in the review step; unlock them so auto-refresh can maintain them again.
  const applyMetadataReview = async keys => {
    const review = metaReview;
    if (!review) return;
    const chosen = Array.isArray(keys) ? keys : [];
    setMetaReview(null);
    setMetaOpen(false);
    if (!chosen.length) {
      setMetaNote(`Kept this entry as it is — nothing replaced from ${review.title}.`);
      return;
    }
    const current = formRef.current;
    const { form: next, applied } = replaceMetadataFields(current, review.proposedForm, review.rows, chosen);
    const artRow = review.rows.find(row => row.key === "artwork");
    const resetKinds = chosen.includes("artwork") && artRow ? artRow.artworkKinds : [];
    if (!applied.length && !resetKinds.length) {
      setMetaNote(`No fields changed from ${review.title}.`);
      return;
    }
    if (applied.length) {
      setForm(next);
      if (chosen.includes("categories")) setBucketManual(false);
      unlockFieldsRef.current = [...new Set([...(unlockFieldsRef.current || []), ...applied])];
    }
    if (review.howto && Array.isArray(review.howto.dlc) && review.howto.dlc.length) setDlcOptions(uniqueByCase(review.howto.dlc));
    const tagsRowInReview = review.rows.some(row => row.key === "tags");
    const votesAccepted = tagsRowInReview
      ? chosen.includes("tags")
      : chosen.includes("categories") || chosen.includes("genres");
    if (
      votesAccepted &&
      review.howto &&
      review.howto.tagVotes &&
      typeof review.howto.tagVotes === "object" &&
      !Array.isArray(review.howto.tagVotes)
    ) {
      setGameTagVotes(review.howto.tagVotes);
    }
    setError("");
    const task = beginActivity(`metadata-apply-${initial?.id || "new"}`, "Updating metadata…", {
      detail: review.title,
    });
    let artText = "";
    try {
      if (initial?.id) {
        const media = initial.media || {};
        let marks = readEnrichMarks();
        let got = [];
        if (resetKinds.length) {
          // Release the DB manual locks and the localStorage artwork markers first so the fetcher is
          // allowed to write new files and the next review no longer reports the art as edited by you.
          await api().update(initial.id, {}, { unlockArt: resetKinds });
          clearArtworkManual(initial.id, resetKinds);
          marks = readEnrichMarks();
          const remainingManualArt = { ...((initial.manual && initial.manual.art) || {}) };
          for (const kind of resetKinds) delete remainingManualArt[kind];
          const clearedGame = {
            ...initial,
            manual: { ...((initial.manual && initial.manual) || {}), art: remainingManualArt },
          };
          const resetGot = (
            await Promise.all(
              resetKinds.map(async kind => {
                try {
                  const url = await fetchArtworkForKind({
                    api: window.electron.msp.library,
                    game: clearedGame,
                    kind,
                    ign: review.ign,
                    appid: review.appid,
                    title: review.title,
                    epic: review.epic || null,
                  });
                  return url ? { kind, url } : null;
                } catch {
                  return null;
                }
              })
            )
          ).filter(Boolean);
          got = [...got, ...resetGot];
          artText = resetGot.length
            ? `, artwork reset (${resetGot.map(entry => entry.kind).join(", ")})`
            : ", artwork locks released (no fetched artwork found)";
        }
        const autoArt = (marks[initial.id]?.applied?.art) || {};
        const lockedArt = {
          ...((initial.manual && initial.manual.art) || {}),
          ...((marks[initial.id]?.manual && marks[initial.id].manual.art) || {}),
        };
        const autoKinds = ["icon", "cover", "background"].filter(
          kind => !lockedArt[kind] && !resetKinds.includes(kind) && (!media[kind] || autoArt[kind])
        );
        const autoGot = (
          await Promise.all(
            autoKinds.map(async kind => {
              try {
                const url = await fetchArtworkForKind({
                  api: window.electron.msp.library,
                  game: initial,
                  kind,
                  ign: review.ign,
                  appid: review.appid,
                  title: review.title,
                  epic: review.epic || null,
                });
                return url ? { kind, url } : null;
              } catch {
                return null;
              }
            })
          )
        ).filter(Boolean);
        if (autoGot.length) {
          got = [...got, ...autoGot];
          artText += `, artwork fetched (${autoGot.map(entry => entry.kind).join(", ")})`;
        }
        if (got.length) {
          const mark = marks[initial.id] || { name: initial.name, at: Date.now(), artV: ARTWORK_POLICY_VERSION };
          mark.applied = { ...(mark.applied || {}) };
          mark.applied.art = { ...(mark.applied.art || {}) };
          for (const entry of got) mark.applied.art[entry.kind] = entry.url;
          marks[initial.id] = mark;
          writeEnrichMarks(marks);
        }
        // Re-read the game after any artwork reset even when no replacement art was found: the
        // parent refresh clears the stale manual-art state that the next review reads.
        if (got.length || resetKinds.length) await onArtworkChanged?.();
      }
      const saveHint = applied.length && initial?.id ? " Press Save changes to apply." : "";
      if (applied.length) {
        setMetaNote(
          `Replaced ${applied.length} ${applied.length === 1 ? "field" : "fields"} from ${review.title}${artText}.${saveHint}`
        );
      } else if (artText) {
        setMetaNote(`${artText.replace(/^, /, "").replace(/^./, ch => ch.toUpperCase())} from ${review.title}.`);
      } else {
        setMetaNote(`No changes applied from ${review.title}.`);
      }
    } catch (error) {
      setError(cleanError(error));
      setMetaNote("");
    } finally {
      task.end();
    }
  };

  // "Unlink metadata": empty the chosen fields in the form (Save applies them) and drop the
  // chosen artwork straight away, the same way the Artwork tab does. Cleared fields become
  // owner-chosen values on save, so enrichment will not refill them from the same wrong match.
  const applyUnlink = async keys => {
    const chosen = new Set(keys || []);
    setUnlinkOpen(false);
    const clearedKeys = UNLINK_FIELD_KEYS.filter(key => chosen.has(key) && String(formRef.current[key] || "").trim());
    const artKinds = ["icon", "cover", "background"].filter(kind => chosen.has(`art:${kind}`) && initial?.media?.[kind]);
    if (clearedKeys.length) {
      setForm(unlinkForm(formRef.current, clearedKeys));
      // never auto-unlock a field that was just unlinked (metadata-replaced fields would be)
      unlockFieldsRef.current = (unlockFieldsRef.current || []).filter(key => !clearedKeys.includes(key));
      if (error) setError("");
    }
    const artRemoved = [];
    if (artKinds.length && initial?.id) {
      const task = beginActivity(`unlink-art-${initial.id}`, "Removing artwork…", { detail: formRef.current.name });
      try {
        for (const kind of artKinds) {
          try {
            await api().removeArtwork(initial.id, kind);
            markArtworkManual(initial.id, kind, "cleared");
            artRemoved.push(kind);
          } catch (e) {
            setError(cleanError(e)); // one bad kind must not skip the rest
          }
        }
        if (artRemoved.length) {
          try {
            await onArtworkChanged?.();
          } catch (e) {
            setError(cleanError(e)); // a failed refresh must not skip the note below
          }
        }
      } finally {
        task.end();
      }
    }
    const parts = [];
    if (clearedKeys.length) parts.push(`${clearedKeys.length} ${clearedKeys.length === 1 ? "field" : "fields"}`);
    if (artRemoved.length) parts.push(`${artRemoved.length} ${artRemoved.length === 1 ? "image" : "images"}`);
    if (!parts.length) {
      setMetaNote("Nothing was removed.");
      return;
    }
    setMetaNote(`Unlinked ${parts.join(" and ")} from this entry.${clearedKeys.length ? " Press Save changes to apply." : ""}`);
  };
  // DLC chips: current comma-separated names merged with the Steam list so existing values
  // stay visible and toggleable even when Steam does not know them.
  const dlcNames = form.dlc.split(",").map(name => name.trim()).filter(Boolean);
  const dlcChipList = uniqueByCase([...dlcOptions, ...dlcNames]);
  const dlcSelected = name => dlcNames.some(entry => entry.toLowerCase() === name.toLowerCase());
  const toggleDlc = name => {
    const next = dlcSelected(name)
      ? dlcNames.filter(entry => entry.toLowerCase() !== name.toLowerCase())
      : [...dlcNames, name];
    setForm(prev => ({ ...prev, dlc: next.join(", ") }));
    if (error) setError("");
  };
  const bind = key => ({
    value: form[key],
    onChange: event => {
      setForm(prev => ({ ...prev, [key]: event.target.value }));
      if (error) setError("");
    },
  });
  const flip = key => {
    setForm(prev => ({ ...prev, [key]: !prev[key] }));
    if (error) setError("");
  };
  const updateCategories = mutate => {
    setForm(prev => ({ ...prev, categories: mutate(splitList(prev.categories)).join(", ") }));
    if (error) setError("");
  };
  const setListField = (key, mutate) => {
    setForm(prev => ({ ...prev, [key]: mutate(splitList(prev[key])).join(", ") }));
    if (error) setError("");
  };
  // Changing genres or tags re-derives the Playable bucket automatically unless the stored genre
  // was picked by hand (a stored bucket that disagrees with what Auto would pick stays pinned).
  const setGenreOrTag = (key, mutate) => {
    setForm(prev => {
      const prevGenres = splitList(prev.genres);
      const prevTags = splitList(prev.tags);
      const nextList = mutate(key === "genres" ? [...prevGenres] : [...prevTags]);
      const nextGenres = key === "genres" ? nextList : prevGenres;
      const nextTags = key === "tags" ? nextList : prevTags;
      const cats = splitList(prev.categories);
      // Genres and Tags are mutually exclusive vocabularies: the list the user just edited wins,
      // so the same label never sits selected in both sections.
      const mergedGenres = key === "genres" ? nextList : [...prevGenres];
      const mergedTags = key === "tags" ? nextList : [...prevTags];
      const finalGenres =
        key === "genres"
          ? mergedGenres
          : mergedGenres.filter(name => !mergedTags.some(tag => tag.toLowerCase() === name.toLowerCase()));
      const finalTags =
        key === "tags"
          ? mergedTags
          : mergedTags.filter(tag => !mergedGenres.some(name => name.toLowerCase() === tag.toLowerCase()));
      const parsed = parsePlayableCategory(cats.find(name => /^\s*Playable\s*:/i.test(name)) || "");
      let nextCats = cats;
      if (parsed && !bucketManual) {
        const nextAuto = customLabelFor(finalGenres, finalTags, "");
        const customNext = nextAuto && !isKnownGenreLabel(nextAuto) ? nextAuto : "";
        const scoreNext = scoringTagsFor(finalTags, finalGenres, gameTagVotes);
        const bucketNext = customNext ? null : smartGenreBucket({ genres: finalGenres, tags: scoreNext, tagVotes: gameTagVotes });
        const nextPlayable = smartPlayableCategory({
          mode: parsed.mode,
          sub: parsed.sub,
          genres: finalGenres,
          tags: scoreNext,
          tagVotes: gameTagVotes,
          bucketId: customNext ? "" : (bucketNext ? bucketNext.id : ""),
          genreLabel: customNext,
        });
        nextCats = withPlayableCategory(cats, nextPlayable);
      }
      return {
        ...prev,
        genres: finalGenres.join(", "),
        tags: finalTags.join(", "),
        categories: nextCats.join(", "),
      };
    });
    if (error) setError("");
  };
  const toggleChip = (key, label) => {
    if (key === "genres" || key === "tags") {
      setGenreOrTag(key, list => {
        const index = list.findIndex(item => item.toLowerCase() === label.toLowerCase());
        if (index >= 0) list.splice(index, 1);
        else list.push(label);
        return list;
      });
      return;
    }
    setListField(key, list => {
      const index = list.findIndex(item => item.toLowerCase() === label.toLowerCase());
      if (index >= 0) list.splice(index, 1);
      else list.push(label);
      return list;
    });
  };
  const addChip = (key, text) => {
    const label = text.trim().replace(/\s+/g, " ");
    if (!label) return;
    if (key === "genres" && !isBuiltinGenre(label)) {
      // a new custom genre becomes the primary Playable genre (same as the wizard's "Add your own")
      const next = uniqueByCase([...typedGenresRef.current, label]);
      typedGenresRef.current = next;
      setTypedGenres(next);
    }
    if (key === "genres" || key === "tags") {
      setGenreOrTag(key, list => {
        if (!list.some(item => item.toLowerCase() === label.toLowerCase())) list.push(label);
        return list;
      });
      return;
    }
    setListField(key, list => {
      if (!list.some(item => item.toLowerCase() === label.toLowerCase())) list.push(label);
      return list;
    });
  };
  const pickMode = modeId => {
    const modeDef = MODES.find(mode => mode.id === modeId);
    let sub = "";
    if (modeId === "multiplayer") {
      const keepSub = playable && playable.mode === "multiplayer" && playable.sub;
      sub = keepSub || "casual";
    } else if (modeDef?.subs?.length) {
      sub = modeDef.subs[0].id;
    }
    const keepBucket = modeId === "multiplayer" ? "" : (playable && playable.bucket) || "";
    const keepCustom =
      modeId === "multiplayer"
        ? ""
        : keepBucket
          ? ""
          : customPrimaryLabel || playableCustomLabel || "";
    const next = smartPlayableCategory({
      mode: modeId,
      sub,
      genres: splitList(form.genres),
      tags: scoringTags,
      ...(gameTagVotes ? { tagVotes: gameTagVotes } : {}),
      bucketId: keepBucket,
      genreLabel: keepCustom,
    });
    updateCategories(list => withPlayableCategory(list, next));
  };
  const pickSub = subId => {
    if (!playable || !playableMode?.subs?.length) return;
    const next = smartPlayableCategory({
      mode: playable.mode,
      sub: subId,
      genres: splitList(form.genres),
      tags: scoreTagsFor(splitList(form.tags)),
      tagVotes: gameTagVotes,
      bucketId: playable.bucket || undefined,
      genreLabel: playable.bucket ? "" : customPrimaryLabel || playableCustomLabel || "",
    });
    updateCategories(list => withPlayableCategory(list, next));
  };
  const pickBucket = value => {
    if (!playable) return;
    setBucketManual(Boolean(value));
    const custom = value.startsWith("custom:") ? value.slice(7) : "";
    const auto = customLabelFor(genreNames, tagNames, "");
    const autoSignature = Boolean(auto) && isKnownGenreLabel(auto);
    const next = smartPlayableCategory({
      mode: playable.mode,
      sub: playable.sub,
      genres: genreNames,
      tags: scoringTags,
      tagVotes: gameTagVotes,
      bucketId: custom || !value ? "" : value,
      genreLabel: custom || (value ? "" : autoSignature ? "" : auto),
    });
    updateCategories(list => withPlayableCategory(list, next));
  };
  const onTabsKey = event => {
    const index = tabs.findIndex(item => item.id === activeTab);
    let next = null;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    const id = tabs[next].id;
    setTab(id);
    requestAnimationFrame(() => document.querySelector(`[data-testid="gf-tab-${id}"]`)?.focus());
  };

  // one-click detach / refresh: copy the data home now, no Save needed
  async function copyDataNow(sourcePath) {
    if (!initial?.id) return;
    setError("");
    const task = beginActivity(`data-copy-${initial.id}`, "Copying game data…", { detail: formRef.current.name });
    try {
      const updated = await window.electron.msp.library.copyData({ gameId: initial.id, sourcePath });
      const lc = (updated && updated.launchConfig) || {};
      const next = {
        ...formRef.current,
        launchPrefix: "",
        launchPrefixSource: lc.prefixSource || sourcePath,
        launchPrefixCopiedAt: lc.prefixCopiedAt || "",
      };
      setForm(next);
      // only the launch data was persisted — merge it into the baseline so other unsaved edits stay dirty
      setBaseline(launchBaseline(baselineObj, next));
      setCopyOnSave(false);
      onArtworkChanged?.();
    } catch (e) {
      setError(cleanError(e));
    } finally {
      task.end();
    }
  }

  function applyDataResult(res) {
    const lc = (res && res.game && res.game.launchConfig) || {};
    const next = {
      ...formRef.current,
      launchPrefix: lc.prefix || "",
      launchPrefixSource: lc.prefixSource || "",
      launchPrefixCopiedAt: lc.prefixCopiedAt || "",
    };
    setForm(next);
    setBaseline(launchBaseline(baselineObj, next));
    setCopyOnSave(false);
    onArtworkChanged?.();
    return res;
  }

  async function deleteDataNow(setId) {
    if (!initial?.id) return null;
    setError("");
    const task = beginActivity(`data-delete-${initial.id}`, "Removing game data…", { detail: formRef.current.name });
    try {
      const res = await window.electron.msp.library.deleteData({
        gameId: initial.id,
        setId: setId || "",
      });
      return applyDataResult(res);
    } catch (e) {
      setError(cleanError(e));
      throw e;
    } finally {
      task.end();
    }
  }

  async function selectDataNow(setId) {
    if (!initial?.id) return null;
    setError("");
    const task = beginActivity(`data-select-${initial.id}`, "Switching game data…", { detail: formRef.current.name });
    try {
      const res = await window.electron.msp.library.selectData({ gameId: initial.id, setId: setId || "" });
      return applyDataResult(res);
    } catch (e) {
      setError(cleanError(e));
      throw e;
    } finally {
      task.end();
    }
  }

  async function newDataNow() {
    if (!initial?.id) return null;
    setError("");
    const task = beginActivity(`data-new-${initial.id}`, "Preparing new game data…", { detail: formRef.current.name });
    try {
      const res = await window.electron.msp.library.newData({ gameId: initial.id });
      return applyDataResult(res);
    } catch (e) {
      setError(cleanError(e));
      throw e;
    } finally {
      task.end();
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (!form.name.trim()) {
      setError("Give the game a name first.");
      setTab("basics");
      return;
    }
    setSaving(true);
    setError("");
    const payload = {
      name: form.name,
      status: form.status,
      ...(form.status === "Completed"
        ? {
            completedYear: Number(form.completedYear),
            completedQuarter: Number(String(form.completedQuarter).replace(/^Q/, "")),
          }
        : {}),
      favorite: form.favorite,
      hidden: form.hidden,
      releaseDate: form.releaseDate || null,
      developer: form.developer,
      publisher: form.publisher,
      series: form.series,
      genres: splitList(form.genres),
      tags: splitList(form.tags),
      bucketManual: Boolean(bucketManual),
      features: splitList(form.features),
      source: form.source,
      notes: form.notes,
      description: form.description,
      version: form.version,
      dlc: form.dlc,
      // The Completed: 🏆(YYYY | Qn)🏆 category is written by the backend from status + period.
      categories: splitList(form.categories).filter(name => !/^\s*(Completed|Abandoned)\s*:/i.test(name)),
      links: parseLinks(form.links),
      installDir: form.installDir.trim(),
      installSizeBytes: form.installSizeBytes ?? null,
      trackingMode: form.trackingMode,
      scripts: { preLaunch: form.preLaunch, postLaunch: form.postLaunch, postExit: form.postExit },
    };
    const launchTouched =
      Boolean(initial?.launchConfig) ||
      form.launchRunner !== "native" ||
      form.launchExecutable.trim() !== "" ||
      form.launchArgs.trim() !== "" ||
      form.launchProtonPath !== "" ||
      (form.launchPrefix || "") !== (initial?.launchConfig?.prefix || "") ||
      Boolean(form.launchPrefixSource) ||
      copyOnSave;
    if (launchTouched) {
      const env = { ...(initial?.launchConfig?.env || {}) };
      if (form.launchProtonPath) env.PROTONPATH = form.launchProtonPath;
      else delete env.PROTONPATH;
      payload.launchConfig = {
        runner: form.launchRunner,
        executable: form.launchExecutable.trim(),
        args: form.launchArgs,
        workingDir: initial?.launchConfig?.workingDir || "",
        env,
        prefix: form.launchPrefix || "",
        prefixSource: form.launchPrefixSource || "",
        prefixCopiedAt: form.launchPrefixCopiedAt || "",
        // a freshly picked "Copy from …" clones the source into this game's prefix on save
        copyPrefix: Boolean(copyOnSave && form.launchPrefixSource && !form.launchPrefix),
      };
    }
    const task = beginActivity(`save-game-${initial?.id || "new"}`, editing ? "Saving changes…" : "Adding game…", {
      detail: form.name,
    });
    try {
      await onSubmit(payload, { unlockFields: unlockFieldsRef.current || [] });
      unlockFieldsRef.current = [];
    } catch (e) {
      setError(cleanError(e));
      setSaving(false);
    } finally {
      task.end();
    }
  }

  return (
    <div className="modal-backdrop">
      <form
        className="modal gf-modal msp-editor"
        data-testid="game-form"
        role="dialog"
        aria-modal="true"
        aria-label={editing ? "Edit game" : "Add game"}
        onSubmit={handleSubmit}
      >
        <header className="gf-head">
          <span className="gf-id" aria-hidden="true">
            {identityArt ? <img src={identityArt} alt="" onError={() => setIconFailed(true)} /> : <Gamepad2 size={20} />}
          </span>
          <div className="gf-head-titles">
            <h2>{editing ? "Edit game" : "Add game"}</h2>
            <p className="gf-sub">{editing ? initial?.name || "" : "Saved to your local library"}</p>
          </div>
          <button type="button" className="gf-close" aria-label="Close" data-testid="gf-close" onClick={onClose}>
            ×
          </button>
        </header>

        <nav className="gf-tabs" role="tablist" aria-label="Edit sections" onKeyDown={onTabsKey}>
          {tabs.map(item => {
            const Icon = item.icon;
            const selected = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`gf-tab-${item.id}`}
                aria-selected={selected}
                aria-controls={`gf-pane-${item.id}`}
                tabIndex={selected ? 0 : -1}
                className={"gf-tab" + (selected ? " active" : "")}
                data-testid={`gf-tab-${item.id}`}
                onClick={() => setTab(item.id)}
              >
                <Icon {...iconProps} />
                {item.label}
              </button>
            );
          })}
        </nav>

        {error && (
          <div className="form-error gf-error" role="alert" data-testid="gf-error">
            {error}
          </div>
        )}

        <div className="gf-body" ref={bodyRef}>
          <div
            className="gf-pane"
            role="tabpanel"
            id="gf-pane-basics"
            aria-labelledby="gf-tab-basics"
            hidden={activeTab !== "basics"}
            data-testid="gf-pane-basics"
          >
              <div className={"gf-steam gf-meta" + (ignLinked ? " is-linked" : "")} data-testid="gf-meta">
                <span className="gf-steam-ico" aria-hidden="true">
                  <Database size={18} />
                </span>
                <span className="gf-steam-text">
                  <strong>Metadata</strong>
                  <span>
                    {ignLinked
                      ? "IGN page linked — change the match, or unlink it to remove what came from it"
                      : "Search IGN to fill name, description, credits, release date, genres and links"}
                  </span>
                </span>
                <span className="gf-meta-actions">
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="gf-meta-open"
                    onClick={() => {
                      setMetaReview(null);
                      setMetaOpen(true);
                    }}
                  >
                    {ignLinked || dirty || Object.keys((initial && initial.manual && initial.manual.fields) || {}).length
                      ? "Change metadata"
                      : "Search metadata"}
                  </button>
                  {unlinkChoices.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm gf-meta-unlink"
                      data-testid="gf-meta-unlink"
                      title="Remove the metadata that came from a match"
                      onClick={() => {
                        setUnlinkMark(initial?.id ? readEnrichMarks()[initial.id] || {} : {});
                        setUnlinkOpen(true);
                      }}
                    >
                      Unlink
                    </button>
                  )}
                </span>
              </div>
              {metaNote && (
                <p className="gf-steam-note" role="status" data-testid="gf-meta-note">
                  {metaNote}
                </p>
              )}

              <h3 className="gf-sec">Game</h3>
              <div className="gf-grid gf-grid-3">
                <label className="field field-wide">
                  <span>Name</span>
                  <input
                    ref={nameRef}
                    data-testid="gf-name"
                    required
                    maxLength={200}
                    spellCheck={false}
                    {...bind("name")}
                  />
                </label>
                <label className="field">
                  <span>Release date</span>
                  <input type="date" data-testid="gf-release" {...bind("releaseDate")} />
                </label>
                <label className="field">
                  <span>Developer</span>
                  <input
                    data-testid="gf-developer"
                    list="gf-companies"
                    maxLength={60}
                    spellCheck={false}
                    {...bind("developer")}
                  />
                </label>
                <label className="field">
                  <span>Publisher</span>
                  <input
                    data-testid="gf-publisher"
                    list="gf-companies"
                    maxLength={60}
                    spellCheck={false}
                    {...bind("publisher")}
                  />
                </label>
              </div>
              <datalist id="gf-companies">
                {(lookups?.companies || []).map(c => (
                  <option key={c.id} value={c.name} />
                ))}
              </datalist>

              <h3 className="gf-sec">Library</h3>
              <div className="gf-grid">
                <label className="field">
                  <span>Status</span>
                  <Select data-testid="gf-status" {...bind("status")}>
                    <option value="">No status</option>
                    {(lookups?.completionStatuses || []).map(s => (
                      <option key={s.id} value={s.name}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </label>
                {form.status === "Completed" && (
                  <div className="gf-contents" data-testid="gf-state-row">
                    <label className="field">
                      <span>Completed in</span>
                      <YearPicker
                        testId="gf-completed-year"
                        ariaLabel="Completion year"
                        value={form.completedYear}
                        options={yearOptions(form.completedYear)}
                        onChange={year => {
                          setForm(prev => ({ ...prev, completedYear: String(year) }));
                          if (error) setError("");
                        }}
                      />
                    </label>
                    <label className="field">
                      <span>Quarter</span>
                      <Select data-testid="gf-completed-quarter" {...bind("completedQuarter")}>
                        {["Q1", "Q2", "Q3", "Q4"].map(quarter => (
                          <option key={quarter} value={quarter}>{quarter}</option>
                        ))}
                      </Select>
                    </label>
                  </div>
                )}
              </div>

              <div className="gf-flags">
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.favorite}
                  className={"gf-flag" + (form.favorite ? " on" : "")}
                  data-testid="gf-favorite"
                  onClick={() => flip("favorite")}
                >
                  <span className="gf-flag-ico" aria-hidden="true"><Heart size={14} /></span>
                  <span className="gf-flag-text">Favorite</span>
                  <span className="gf-switch" aria-hidden="true"><span className="gf-switch-knob" /></span>
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={form.hidden}
                  className={"gf-flag" + (form.hidden ? " on" : "")}
                  data-testid="gf-hidden"
                  onClick={() => flip("hidden")}
                >
                  <span className="gf-flag-ico" aria-hidden="true"><EyeOff size={14} /></span>
                  <span className="gf-flag-text">Hidden from library</span>
                  <span className="gf-switch" aria-hidden="true"><span className="gf-switch-knob" /></span>
                </button>
              </div>

              <h3 className="gf-sec">How you play</h3>
              <div className="gf-play" data-testid="gf-play">
                <PlayStyleField
                  prefix="gf"
                  mode={playable ? playable.mode : ""}
                  sub={playable ? playable.sub : ""}
                  onMode={pickMode}
                  onSub={pickSub}
                />
                {playable && playable.mode !== "multiplayer" ? (
                  <BucketField
                    prefix="gf"
                    className="gf-bucket"
                    value={bucketValue}
                    autoLabel={autoLabel}
                    customLabels={customGenreOptions}
                    onChange={pickBucket}
                  />
                ) : null}
                {!playable ? (
                  <p className="gf-hint">Pick how you play it and the game lands in the right hub row.</p>
                ) : null}
              </div>
              <CategoryPreview categories={categoryList} testId="gf-cat-preview-play" logos={previewLogos} />

              <h3 className="gf-sec">Store</h3>
              <StoreField
                prefix="gf"
                stores={storeTiles.map(tile => ({
                  id: tile.key,
                  label: tile.label,
                  image: tile.image,
                  logoId: tile.logoId,
                  brand: tile.logoId,
                  category: tile.category,
                }))}
                isOn={store => activeStoreLabels.has(storeLabelFromCategory(store.label).toLowerCase())}
                onToggle={store => updateCategories(list => toggleStoreCategory(list, store.category))}
              >
                <StoreBuilder
                  prefix="gf"
                  customStores={customStores.filter(entry => entry.id !== "folder-scan")}
                  onStoreSaved={(entry, { isNew, previousLabel = "", savedLabel = "" }) => {
                    setCustomStores(listCustomStores());
                    const wanted = storeLabelKey(entry.label);
                    const previous = storeLabelKey(savedLabel || previousLabel);
                    const category = storeCategory("other", entry.label);
                    updateCategories(list => {
                      // a rename moves the draft category too: Store: old -> Store: new
                      const renamed =
                        previous && previous !== wanted
                          ? list.map(name => (isStoreCategory(name) && storeCategoryKey(name) === previous ? category : name))
                          : list;
                      if (!isNew) return renamed;
                      // a freshly added store is selected straight away (same as the Add game wizard)
                      return renamed.some(name => isStoreCategory(name) && storeCategoryKey(name) === wanted)
                        ? renamed
                        : [...renamed, category];
                    });
                  }}
                  onStoreRemoved={id => {
                    const removed = customStores.find(entry => entry.id === id);
                    setCustomStores(listCustomStores());
                    if (!removed) return;
                    const wanted = storeLabelKey(removed.label);
                    updateCategories(list => list.filter(name => !(isStoreCategory(name) && storeCategoryKey(name) === wanted)));
                  }}
                />
              </StoreField>
          </div>

          <div
            className="gf-pane"
            role="tabpanel"
            id="gf-pane-details"
            aria-labelledby="gf-tab-details"
            hidden={activeTab !== "details"}
            data-testid="gf-pane-details"
          >
              <h3 className="gf-sec">Classification</h3>
              <div className="gf-grid">
                <label className="field field-wide">
                  <span>Series</span>
                  <SeriesPicker
                    data-testid="gf-series"
                    value={form.series}
                    options={lookups?.series || []}
                    onChange={event => {
                      setForm(prev => ({ ...prev, series: event.target.value }));
                      if (error) setError("");
                    }}
                  />
                </label>
                <label className="field field-wide">
                  <span>Features</span>
                  <input data-testid="gf-features" placeholder="Comma separated" spellCheck={false} {...bind("features")} />
                </label>
              </div>
              <div className="field field-wide gf-chipfield">
                <span>Genres</span>
                <ChipRow
                  prefix="gf"
                  kind="genre"
                  chips={genreChips}
                  isOn={label => genreNames.some(name => name.toLowerCase() === label.toLowerCase())}
                  onToggle={label => toggleChip("genres", label)}
                  onAdd={raw => addChip("genres", raw)}
                />
              </div>
              <div className="field field-wide gf-chipfield">
                <span>Tags</span>
                <ChipRow
                  prefix="gf"
                  kind="tag"
                  chips={tagChips}
                  isOn={label => tagNames.some(name => name.toLowerCase() === label.toLowerCase())}
                  onToggle={label => toggleChip("tags", label)}
                  onAdd={raw => addChip("tags", raw)}
                />
              </div>
              <CategoryPreview categories={categoryList} testId="gf-cat-preview" logos={previewLogos} />

              <h3 className="gf-sec">Version</h3>
              <div className="gf-grid">
                <label className="field">
                  <span>Version</span>
                  <input data-testid="gf-version" maxLength={80} placeholder="e.g. v1.0.12" spellCheck={false} {...bind("version")} />
                </label>
                {dlcPending ? (
                  <div className="field field-wide" data-testid="gf-dlc-busy">
                    <span>
                      DLC <em className="gf-hint">Checking Steam…</em>
                    </span>
                  </div>
                ) : dlcOptions.length > 0 ? (
                  <div className="field field-wide">
                    <DlcField
                      prefix="gf"
                      options={dlcChipList}
                      selected={dlcNames}
                      onToggle={toggleDlc}
                      chipTestId={name => `gf-dlc-chip-${chipSlug(name)}`}
                    />
                  </div>
                ) : (
                  <label className="field field-wide">
                    <span>DLC</span>
                    <input data-testid="gf-dlc" maxLength={2000} placeholder="Comma separated" spellCheck={false} {...bind("dlc")} />
                  </label>
                )}
              </div>

              <h3 className="gf-sec">Description &amp; notes</h3>
              <DescriptionField
                prefix="gf"
                value={form.description}
                onChange={text => {
                  setForm(prev => ({ ...prev, description: text }));
                  if (error) setError("");
                }}
              />
              <label className="field">
                <span>Notes</span>
                <textarea data-testid="gf-notes" rows={3} {...bind("notes")} />
              </label>

              <h3 className="gf-sec">Links</h3>
              <label className="field">
                <span>Link entries</span>
                <textarea data-testid="gf-links" rows={2} placeholder={"Store | https://store.example/game"} {...bind("links")} />
                <em className="gf-hint">One per line: label, a vertical bar, then the URL.</em>
              </label>
          </div>

          {editing && (
            <div
              className="gf-pane"
              role="tabpanel"
              id="gf-pane-launch"
              aria-labelledby="gf-tab-launch"
              hidden={activeTab !== "launch"}
              data-testid="gf-pane-launch"
            >
            <RunFields
              key={initial?.id || "new"}
              prefix="gf"
              gameName={form.name}
              gameId={initial?.id || ""}
              appid={steamLinked || ""}
              links={form.links}
              active={activeTab === "launch"}
              onCopyData={copyDataNow}
              onDeleteData={deleteDataNow}
              onSelectData={selectDataNow}
              onNewData={newDataNow}
              onTargetChange={info => setDataPending(Boolean(info && info.dataPending))}
              editing={editing}
              previousSource={initial?.launchConfig?.prefixSource || ""}
              value={{
                runner: form.launchRunner,
                executable: form.launchExecutable,
                args: form.launchArgs,
                protonPath: form.launchProtonPath,
                prefix: form.launchPrefix,
                prefixSource: form.launchPrefixSource,
                prefixCopiedAt: form.launchPrefixCopiedAt,
                installDir: form.installDir,
                installSizeBytes: form.installSizeBytes,
                trackingMode: form.trackingMode,
                preLaunch: form.preLaunch,
                postLaunch: form.postLaunch,
                postExit: form.postExit,
              }}
              onChange={patch => {
                const map = {
                  runner: "launchRunner",
                  executable: "launchExecutable",
                  args: "launchArgs",
                  protonPath: "launchProtonPath",
                  prefix: "launchPrefix",
                  prefixSource: "launchPrefixSource",
                  installDir: "installDir",
                  installSizeBytes: "installSizeBytes",
                  trackingMode: "trackingMode",
                  preLaunch: "preLaunch",
                  postLaunch: "postLaunch",
                  postExit: "postExit",
                };
                const hasSource = Object.prototype.hasOwnProperty.call(patch, "prefixSource");
                const prev = formRef.current;
                const source = String((hasSource ? patch.prefixSource : prev.launchPrefixSource) || "");
                if (hasSource) {
                  // picking a "Copy from …" option always asks for a copy on save (re-picking = refresh)
                  setCopyOnSave(Boolean(source && !patch.prefix));
                }
                const clearCopied = hasSource && (source !== prev.launchPrefixSource || !source);
                setForm(cur => {
                  const next = { ...cur };
                  for (const [key, field] of Object.entries(map)) {
                    if (Object.prototype.hasOwnProperty.call(patch, key)) next[field] = patch[key];
                  }
                  if (clearCopied) next.launchPrefixCopiedAt = "";
                  return next;
                });
              }}
            />
            </div>
          )}

          {editing && (
            <div
              className="gf-pane"
              role="tabpanel"
              id="gf-pane-artwork"
              aria-labelledby="gf-tab-artwork"
              hidden={activeTab !== "artwork"}
              data-testid="gf-pane-artwork"
            >
            <div className="gf-art-stack">
              <p className="gf-hint gf-art-hint">Picked artwork saves straight away.</p>
              <ArtworkField game={initial} kind="icon" label="Icon" onChanged={onArtworkChanged} />
              <ArtworkField game={initial} kind="cover" label="Cover image" onChanged={onArtworkChanged} />
              <ArtworkField game={initial} kind="background" label="Background image" onChanged={onArtworkChanged} />
            </div>
            </div>
          )}
        </div>

        <footer className="gf-foot">
          {dataPending && (
            <span className="gf-foot-state" data-testid="gf-data-pending">
              Choose where the game data comes from in Launch to save
            </span>
          )}
          {dirty && (
            <span className="gf-foot-state" data-testid="gf-unsaved">
              Unsaved changes
            </span>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" data-testid="gf-save" disabled={saving || !dirty || dataPending}>
            {saving ? "Saving…" : editing ? "Save changes" : "Add game"}
          </button>
        </footer>
        {metaOpen && (
          <MetadataMatchDialog
            open
            initialQuery={form.name || ""}
            onClose={() => {
              setMetaOpen(false);
              setMetaReview(null);
            }}
            onPick={applyMetadataMatch}
            busy={metaPicking}
            epic={isEpicImported(initial)}
            review={metaReview}
            onApplyReview={applyMetadataReview}
            onReviewBack={() => setMetaReview(null)}
          />
        )}
        {unlinkOpen && (
          <UnlinkMetadataDialog
            open
            name={form.name || initial?.name || ""}
            rows={unlinkChoices}
            onClose={() => setUnlinkOpen(false)}
            onApply={applyUnlink}
          />
        )}
      </form>
    </div>
  );
}
