import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  Download,
  ExternalLink,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  RotateCw,
  RefreshCw,
  ShieldCheck,
  Smile,
  SkipBack,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
  Trophy,
  Wrench,
  X,
} from "lucide-react";
import Select from "./Select.jsx";
import PlaytimeDialog from "./PlaytimeDialog.jsx";
import { getSoundtrack, getTrainers, peekCache, subscribeCache, trainerCacheKey } from "./discoverApi.mjs";
import { activityChartData, activityFacts, bucketSessionSlices, defaultActivityPeriod, reviewAuthor, visualSessionSegments } from "./gameDetail.mjs";
import { groupSessionsByDay, playTip } from "./playtimeStats.mjs";
import { formatPlaytime } from "./playtimeFormat.mjs";
import { scoreTone, playtimeTone, sessionDurationTone, presenceTone } from "./statColors.mjs";
const REVIEW_FILTER_TONE = { up: "stat-good", down: "stat-bad" };

const openExternal = url => url && window.electron?.msp?.openExternal?.(url);
const fmtTime = seconds => {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const isRecommended = review => review.votedUp === true || review.votedUp === "true" || review.votedUp === "True";
const stripHtml = html => String(html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/* ---------- Reviews (Field Glass Pure Transparent anatomy) ---------- */

function pickReviewTip(str) {
  if (!str) return null;
  const lead = /^\s*(\d+(?:\.\d+)?)%\s*/.exec(String(str));
  if (!lead) return null;
  const countMatch = /of\s+(?:the\s+)?([\d,]+)\s+user reviews/i.exec(String(str));
  return {
    pct: Math.max(0, Math.min(100, Math.round(Number(lead[1])))),
    count: countMatch ? countMatch[1] : "",
    raw: String(str),
  };
}

function toSummaryPct(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function hasSummaryData(obj) {
  if (!obj || typeof obj !== "object") return false;
  return (obj.pct !== null && obj.pct !== undefined && obj.pct !== "") || Boolean(obj.verdict);
}

function summaryBlockFrom(obj, tipText, fallbackVerdict, defaultLabel) {
  if (obj && typeof obj === "object") {
    const pct = toSummaryPct(obj.pct);
    if (pct === null) {
      const tip = pickReviewTip(tipText);
      if (tip) {
        return {
          pct: tip.pct,
          count: obj.count || tip.count,
          verdict: fallbackVerdict || verdictWord(tip.pct),
          label: obj.label || defaultLabel,
        };
      }
    }
    const verdict = obj.verdict || fallbackVerdict || (pct !== null ? verdictWord(pct) : "");
    return { pct, count: obj.count || "", verdict, label: obj.label || defaultLabel };
  }
  const tip = pickReviewTip(tipText);
  if (!tip) return null;
  return { pct: tip.pct, count: tip.count, verdict: fallbackVerdict || verdictWord(tip.pct), label: defaultLabel };
}

function verdictWord(pct) {
  if (pct === null || pct === undefined) return "Steam";
  return pct >= 70 ? "Positive" : pct >= 40 ? "Mixed" : "Negative";
}

function ReviewRow({ review }) {
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const bodyRef = useRef(null);
  const text = review.text || "";
  const author = reviewAuthor(review);
  const up = isRecommended(review);
  const hrs = Number(review.hoursOnRecord ?? review.hours ?? 0);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const measure = () => {
      const wasClamped = el.classList.contains("is-clamped");
      el.classList.add("is-clamped");
      const clampedH = el.clientHeight;
      el.classList.remove("is-clamped");
      const fullH = el.scrollHeight;
      if (wasClamped) el.classList.add("is-clamped");
      setOverflows(fullH > clampedH + 2);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [text]);

  const postedRaw = review.posted ? String(review.posted).replace(/^posted[:\s]+/i, "").trim() : "";

  return (
    <article className="review-item" data-testid="pnd-review-card">
      <header className="rev-head">
        <div className="rev-author-line">
          <strong>{author}</strong>
          {hrs > 0 && <span className="rev-hrs">{hrs.toFixed(1)} hrs on record</span>}
        </div>
        <span className={"vote-pill " + (up ? "up" : "down")}>
          {up ? <ThumbsUp size={13} aria-hidden="true" /> : <ThumbsDown size={13} aria-hidden="true" />}
          {up ? "Recommended" : "Not recommended"}
        </span>
      </header>
      <div className="rev-body" id={review.reviewId ? `rev-${review.reviewId}` : undefined}>
        <p ref={bodyRef} className={"rev-text" + (open ? "" : " is-clamped")}>{text}</p>
        {overflows && (
          <button
            type="button"
            className="text-btn rev-more"
            data-testid="pnd-review-expand"
            aria-expanded={open}
            onClick={() => setOpen(value => !value)}
          >
            {open ? "Show less" : "Read more"}{" "}
            <span className="t-acc-chevron" aria-hidden="true"><ChevronDown size={14} /></span>
          </button>
        )}
      </div>
      <footer className="rev-foot">
        {postedRaw ? <span className="rev-date">Posted {postedRaw}</span> : <span className="rev-date">Steam review</span>}
        <span className="rev-stats">
          {Number(review.helpful) > 0 && <span className="rev-stat"><ThumbsUp size={12} aria-hidden="true" /> {Number(review.helpful).toLocaleString("en-US")} found this helpful</span>}
          {Number(review.funny) > 0 && <span className="rev-stat"><Smile size={12} aria-hidden="true" /> {Number(review.funny).toLocaleString("en-US")} funny</span>}
        </span>
      </footer>
    </article>
  );
}

export function FieldGlassReviews({ reviews }) {
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("helpful");
  const all = useMemo(() => (reviews && reviews.reviews) || [], [reviews]);
  const upCount = all.filter(isRecommended).length;
  const downCount = all.length - upCount;

  const shown = useMemo(() => {
    let list = all;
    if (filter === "up") list = all.filter(isRecommended);
    if (filter === "down") list = all.filter(r => !isRecommended(r));
    return list
      .map((r, i) => ({ r, i }))
      .sort((a, b) => {
        let diff = 0;
        if (sort === "helpful") diff = (Number(b.r.helpful) || 0) - (Number(a.r.helpful) || 0);
        if (sort === "funny") diff = (Number(b.r.funny) || 0) - (Number(a.r.funny) || 0);
        if (sort === "hours") diff = (Number(b.r.hoursOnRecord ?? b.r.hours ?? 0) || 0) - (Number(a.r.hoursOnRecord ?? a.r.hours ?? 0) || 0);
        return diff || a.i - b.i;
      })
      .slice(0, 30)
      .map(entry => entry.r);
  }, [all, filter, sort]);

  if (!reviews || (!all.length && !reviews.summary)) {
    return (
      <div className="fg-tabs fg-reviews" data-testid="pnd-reviews">
        <div className="empty-hero">
          <span className="empty-ico"><MessageSquare size={24} strokeWidth={1.6} aria-hidden="true" /></span>
          <h3 className="empty-title">No Steam reviews for this title right now</h3>
          <p className="empty-copy">Steam reviews load for games with a Steam app link. Check the Steam store page directly.</p>
        </div>
      </div>
    );
  }

  const tips = Array.isArray(reviews.tooltips) ? reviews.tooltips : [];
  const structRecent = reviews.recent && typeof reviews.recent === "object" ? reviews.recent : null;
  const structOverall = reviews.overall && typeof reviews.overall === "object" ? reviews.overall : null;
  const structAll = reviews.all && typeof reviews.all === "object" ? reviews.all : null;

  const recentSpecificTip = tips.find(t => /last 30 days/i.test(String(t))) || "";
  const hasRecentInfo = hasSummaryData(structRecent) || Boolean(recentSpecificTip);
  const recentFallbackTip = recentSpecificTip || (!structRecent ? tips[0] || "" : "");
  const recent = summaryBlockFrom(
    structRecent,
    recentFallbackTip,
    hasRecentInfo && !recentSpecificTip ? reviews.summary || "" : "",
    hasRecentInfo ? "Recent reviews" : "Reviews on Steam"
  );

  const overallSpecificTip = tips.find(t => /in your language/i.test(String(t))) || "";
  const overallFallbackTip = overallSpecificTip || tips.find(t => /for this game are positive|all languages/i.test(String(t))) || tips[0] || "";
  const overall = summaryBlockFrom(
    structOverall,
    overallFallbackTip,
    reviews.summary || "",
    "Overall in your language"
  );

  const allTip = structAll
    ? { pct: toSummaryPct(structAll.pct), count: structAll.count || "" }
    : pickReviewTip(tips.find(t => /all languages/i.test(String(t))) || "");

  return (
    <div className="fg-tabs fg-reviews" data-testid="pnd-reviews">
      <section className="rev-hero" data-testid="pnd-review-summary">
        <div className="rev-half" data-testid="pnd-review-recent">
          <span className="rev-k">{recent ? recent.label : "Recent reviews"}</span>
          {recent && recent.pct !== null ? (
            <>
              <div className="rev-metric-line">
                <span className={"rev-pct stat-" + scoreTone(recent.pct)}>{recent.pct}%</span>
                {recent.verdict && <span className={"verdict-chip tone-" + scoreTone(recent.pct)}>{recent.verdict}</span>}
              </div>
              <div
                className={"t-progress bar-" + scoreTone(recent.pct)}
                role="progressbar"
                aria-label="Recent positive reviews"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={recent.pct}
              >
                <div className="t-progress-fill" style={{ "--value": recent.pct / 100 }} />
              </div>
              <span className="rev-cap">
                {recent.label === "Recent reviews"
                  ? `Positive reviews in the last 30 days (${recent.count || "recent"} reviews)`
                  : `Positive reviews on Steam (${recent.count || "—"} reviews)`}
              </span>
            </>
          ) : (
            <>
              <div className="rev-metric-line">
                <span className="rev-pct stat-muted">—</span>
                {recent && recent.verdict ? (
                  <span className="verdict-chip tone-muted">{recent.verdict}</span>
                ) : (
                  <span className="verdict-chip tone-muted">No recent reviews</span>
                )}
              </div>
              <span className="rev-cap">
                {recent && recent.label !== "Recent reviews" ? "Steam player reviews" : "No Steam reviews in the last 30 days"}
              </span>
            </>
          )}
        </div>
        <div className="rev-half" data-testid="pnd-review-overall">
          <span className="rev-k">Overall in your language</span>
          {overall && overall.pct !== null ? (
            <>
              <div className="rev-metric-line">
                <span className={"rev-pct stat-" + scoreTone(overall.pct)}>{overall.pct}%</span>
                <span className={"verdict-chip tone-" + scoreTone(overall.pct)}>{overall.verdict}</span>
              </div>
              <div
                className={"t-progress bar-" + scoreTone(overall.pct)}
                role="progressbar"
                aria-label="Overall positive reviews"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={overall.pct}
              >
                <div className="t-progress-fill" style={{ "--value": overall.pct / 100 }} />
              </div>
              <span className="rev-cap">
                {`Positive reviews in your language (${overall.count || "—"} reviews)`}
                {allTip && allTip.pct !== null && allTip.count !== overall.count ? (
                  <span className="muted fg-cap-sub">{`Across all languages: ${allTip.count} reviews (${allTip.pct}% positive)`}</span>
                ) : null}
              </span>
            </>
          ) : (
            <div className="rev-metric-line">
              <span className="verdict-chip tone-muted">{reviews.summary || "Steam"}</span>
            </div>
          )}
        </div>
      </section>

      <div className="sec-head fg-rev-bar">
      <div className="toolbar fg-rev-toolbar">
        <div className="toolbar-l">
          <div className="seg" role="group" aria-label="Filter reviews">
            {[["all", "All", all.length], ["up", "Recommended", upCount], ["down", "Not recommended", downCount]].map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                className={"seg-btn" + (filter === id ? " on" : "")}
                data-testid={`pnd-review-filter-${id}`}
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
              >
                {label} <b className={REVIEW_FILTER_TONE[id]}>{n}</b>
              </button>
            ))}
          </div>
        </div>
        <div className="toolbar-r">
          <span className="sec-sub">Top {shown.length} from Steam</span>
          <div className="fg-sel">
            <Select data-testid="rev-sort" aria-label="Sort reviews" value={sort} onChange={event => setSort(event.target.value)}>
              <option value="helpful">Most helpful</option>
              <option value="funny">Funniest</option>
              <option value="hours">Most playtime</option>
            </Select>
          </div>
        </div>
      </div>
      </div>

      {shown.length ? (
        <div className="review-list">
          {shown.map((review, idx) => (
            <ReviewRow key={review.reviewId || `${reviewAuthor(review)}-${idx}`} review={review} />
          ))}
        </div>
      ) : (
        <p className="fg-note muted">No reviews match this filter.</p>
      )}
    </div>
  );
}

/* ---------- Activity (Field Glass Pure Transparent anatomy) ---------- */

function clockTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}

export function FieldGlassActivity({ game, onReload, onPlay }) {
  const [editOpen, setEditOpen] = useState(false);
  const activity = Array.isArray(game.activity) ? game.activity : [];
  const [period, setPeriod] = useState(() => defaultActivityPeriod(activity));
  const sessions = Array.isArray(game.sessions) ? game.sessions : [];
  const hasAny = (Number(game.playtimeSeconds) || 0) > 0 || sessions.length > 0 || activity.length > 0;
  const trackingMode = game.trackingMode || (game.launchConfig && game.launchConfig.trackingMode) || "folder";

  const saveDialog = editOpen ? (
    <PlaytimeDialog
      game={game}
      onClose={() => setEditOpen(false)}
      onSaved={async () => {
        setEditOpen(false);
        await onReload();
      }}
    />
  ) : null;

  if (!hasAny) {
    return (
      <div className="fg-tabs fg-activity" data-testid="pnd-activity">
        <section className="empty-hero empty-hero-v2">
          <h3 className="empty-title">Ready for the first drive</h3>
          <p className="empty-copy">
            No sessions have been recorded for {game.name} yet. Start it from MySweetLauncher and playtime, daily rhythm and session history will appear here.
          </p>
          <p className="empty-meta">
            {trackingMode === "process" ? "Process tracking" : "Folder tracking"} is {trackingMode === "none" ? "off" : "active"} for <b>{game.name}</b> on this PC.
          </p>
          <div className="empty-actions">
            {onPlay && (
              <button type="button" className="btn-play" data-testid="pnd-empty-play" onClick={onPlay}>
                <Play size={15} aria-hidden="true" /> Play {game.name}
              </button>
            )}
            <button type="button" className="btn-sec" data-testid="pnd-edit-playtime" onClick={() => setEditOpen(true)}>
              <Pencil size={14} aria-hidden="true" /> Add playtime manually
            </button>
          </div>
        </section>

        <div className="how-strip" aria-label="How activity tracking works">
          <div className="how-step"><span className="how-n">1</span><div><strong>Launch from the library</strong><span>Use Play here or the Play button at the top</span></div></div>
          <div className="how-step"><span className="how-n">2</span><div><strong>{trackingMode === "process" ? "Process watcher tracks play" : "Folder watcher tracks play"}</strong><span>Matches the game process in your launch environment</span></div></div>
          <div className="how-step"><span className="how-n">3</span><div><strong>Sessions appear here</strong><span>Daily chart, session lengths and last played</span></div></div>
        </div>
        {saveDialog}
      </div>
    );
  }

  const sessionCount = Number.isFinite(Number(game.sessionCount)) ? Number(game.sessionCount) : sessions.length;
  const facts = activityFacts(activity, { sessionCount, sessionLongestSeconds: game.sessionLongestSeconds });
  const recorded = Number(facts.trackedSeconds) || 0;
  const imported = Math.max(0, Number(game.playtimeSeconds || 0) - recorded);
  const chartData = activityChartData(activity, period);
  const buckets = (chartData && chartData.buckets) || [];
  const maxBucket = Math.max(1, ...buckets.map(b => b.seconds || 0));
  const chartTotal = buckets.reduce((sum, b) => sum + (b.seconds || 0), 0);
  const activeDays = buckets.filter(b => b.seconds > 0).length;
  const chartColumnGap = buckets.length > 24 ? "2px" : "8px";
  const groups = groupSessionsByDay(sessions).slice(0, 10);
  const maxSession = Math.max(1, ...sessions.map(s => s.seconds || 0));

  return (
    <div className="fg-tabs fg-activity" data-testid="pnd-activity">
      <div className="metric-strip">
        <div className="met-col">
          <span className="met-k">Total play time</span>
          <span className={"met-v stat-" + playtimeTone(game.playtimeSeconds)} data-testid="gd-stat-total">{formatPlaytime(game.playtimeSeconds)}</span>
          <span className="met-sub">{recorded > 0 ? `${formatPlaytime(recorded)} recorded` : "From imported hours"}</span>
        </div>
        <div className="met-col">
          <span className="met-k">Sessions</span>
          <span className={"met-v stat-" + presenceTone(sessionCount)} data-testid="gd-stat-sessions">{sessionCount}</span>
          <span className="met-sub">{sessions.length ? `${sessions.length} recent tracked` : "No tracked sessions yet"}</span>
        </div>
        <div className="met-col">
          <span className="met-k">Average session</span>
          <span className={"met-v stat-" + presenceTone(facts.averageSeconds)}>{facts.averageSeconds ? formatPlaytime(facts.averageSeconds) : "No data"}</span>
          <span className="met-sub">Per recorded session</span>
        </div>
        <div className="met-col">
          <span className="met-k">Longest session</span>
          <span className={"met-v stat-" + presenceTone(facts.longestSeconds, "good")}>{facts.longestSeconds ? formatPlaytime(facts.longestSeconds) : "No data"}</span>
          <span className="met-sub">{game.sessionLongestSeconds ? "Longest on record" : "From tracked sessions"}</span>
        </div>
      </div>

      <div className="fg-act-tools">
        {imported > 0 ? (
          <p className="fg-coverage muted" data-testid="pnd-activity-imported">
            {recorded > 0 ? (
              <><span className="stat-info">{formatPlaytime(recorded)}</span>{" recorded · "}<span className="stat-muted">{formatPlaytime(imported)}</span>{" imported with no session dates"}</>
            ) : (
              <><span className="stat-muted">{formatPlaytime(imported)}</span>{" imported, no sessions recorded yet"}</>
            )}
          </p>
        ) : (
          <p className="fg-coverage muted"><span className={"stat-" + playtimeTone(recorded)}>{formatPlaytime(recorded)}</span> recorded in launcher</p>
        )}
        <button type="button" className="btn-sec fg-btn-compact" data-testid="pnd-edit-playtime" onClick={() => setEditOpen(true)}>
          <Pencil size={13} aria-hidden="true" /> Correct playtime
        </button>
      </div>

      <div className="chart-wrap">
        <div className="chart-head">
          <h3 className="sec-title">Play time by day</h3>
          <div className="seg" role="group" aria-label="Chart period">
            {[["7d", "7 days"], ["30d", "30 days"], ["all", "All time"]].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={"seg-btn" + (period === id ? " on" : "")}
                data-testid={id === "all" ? "gd-chart-period-all" : undefined}
                aria-pressed={period === id}
                onClick={() => setPeriod(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div
          className="chart-bars"
          data-testid="pnd-chart"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, buckets.length)}, minmax(0, 1fr))`,
            columnGap: chartColumnGap,
          }}
        >
          {buckets.map(b => {
            const slices = visualSessionSegments(bucketSessionSlices(b, chartData.granularity, sessions), 8);
            const tip = playTip(b.seconds, b.sessions);
            const tipSub = b.seconds > 0 && slices.length > 1 ? `${tip} (${slices.map(sec => formatPlaytime(sec)).join(" + ")})` : tip;
            const segments = slices.map((sec, idx) => ({ sec, idx })).reverse();
            return (
              <button
                key={b.key}
                type="button"
                className={"chart-col gd-chart-col" + (b.seconds > 0 ? "" : " is-zero")}
                data-tip={b.fullLabel}
                data-tip-sub={tipSub}
                data-sessions={b.sessions}
                aria-label={`${b.fullLabel}: ${tip}`}
              >
                {b.seconds > 0 && slices.length > 1 ? (
                  <span
                    className="chart-bar gd-chart-bar gd-seg-stack"
                    style={{ height: `${Math.max(12, (b.seconds / maxBucket) * 100)}%`, transform: "none" }}
                  >
                    {segments.map(({ sec, idx }) => (
                      <span key={idx} className={`seg-tone-${idx % 4}`} style={{ flexGrow: Math.max(1, sec) }} />
                    ))}
                  </span>
                ) : (
                  <span
                    className="chart-bar gd-chart-bar"
                    style={{ transform: b.seconds > 0 ? `scaleY(${Math.max(0.06, b.seconds / maxBucket)})` : "none" }}
                  />
                )}
              </button>
            );
          })}
        </div>
        <div className="fg-chart-foot">
          <span className="sec-sub">{buckets[0]?.fullLabel || ""}</span>
          <span className="chart-summary" data-testid="gd-chart-summary"><b className="stat-info">{formatPlaytime(chartTotal)}</b> played across {activeDays} active days</span>
          <span className="sec-sub">{buckets[buckets.length - 1]?.fullLabel || ""}</span>
        </div>
      </div>


      {sessions.length > 0 && (
        <>
          <div className="sec-head fg-sec-head">
            <h3 className="sec-title">Recent sessions</h3>
            <span className="sec-sub">{sessionCount} tracked in total</span>
          </div>
          <div className="sess-wrap">
            {groups.map(g => (
              <section className="sess-day gd-sess-group" key={g.key}>
                <div className="sess-day-head">
                  <span>{g.label}</span>
                  <span className="muted">{g.count} session{g.count === 1 ? "" : "s"}</span>
                  <span className="sep-v"></span>
                  <span>{formatPlaytime(g.totalSeconds)}</span>
                </div>
                <ul className="sess-list">
                  {g.items.map(s => (
                    <li
                      className="sess-row"
                      key={s.id || s.startedAt}
                      data-testid="gd-session-row"
                      data-tip={`${clockTime(s.startedAt)} to ${clockTime(s.endedAt)}`}
                    >
                      <span className="sess-time">{clockTime(s.startedAt)}</span>
                      <span className="sess-bar"><i style={{ transform: `scaleX(${Math.max(0.04, (s.seconds || 0) / maxSession)})` }} /></span>
                      <strong className={"stat-" + sessionDurationTone(s.seconds)}>{formatPlaytime(s.seconds)}</strong>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
      {saveDialog}
    </div>
  );
}

/* ---------- Soundtrack (Steam tracklist + KHInsider stream player, mockup anatomy) ---------- */

function CoverBox({ src, className = "st-cover" }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (!src || failed) {
    return <div className={`${className} st-cover-ph`} aria-hidden="true"><Trophy size={28} /></div>;
  }
  return <img className={className} src={src} alt="" onError={() => setFailed(true)} />;
}

const soundtrackCombinedCache = new Map(); // name -> { steam, album, mode } so returning to Soundtrack paints instantly

export function FieldGlassSoundtrack({ name }) {
  const initSound = soundtrackCombinedCache.get(name) || null;
  const [mode, setMode] = useState(initSound ? initSound.mode : "this");
  const [steam, setSteam] = useState(() => (initSound ? initSound.steam : null));
  const [album, setAlbum] = useState(() => (initSound ? initSound.album : null));
  const [loading, setLoading] = useState(() => !initSound);
  const [err, setErr] = useState("");
  const [discIdx, setDiscIdx] = useState(0);
  const [playing, setPlaying] = useState("");
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [playErr, setPlayErr] = useState("");
  const [playerOpen, setPlayerOpen] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [durTime, setDurTime] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubValue, setScrubValue] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const userPickedRef = useRef(false);
  const audioRef = useRef(null);
  const loadedUrlRef = useRef("");
  const tracksRef = useRef([]);

  const load = useCallback(async () => {
    const cached = soundtrackCombinedCache.get(name);
    setLoading(!cached);
    setErr("");
    if (cached) {
      setSteam(cached.steam);
      setAlbum(cached.album);
    }
    const bridge = window.electron?.msp?.soundtrack;
    const steamPromise =
      bridge && typeof bridge.steam === "function" ? bridge.steam(name) : Promise.resolve(null);
    const [steamSettled, streamSettled] = await Promise.allSettled([
      steamPromise,
      getSoundtrack(name),
    ]);
    const steamRes = steamSettled.status === "fulfilled" ? steamSettled.value : null;
    const streamRes = streamSettled.status === "fulfilled" ? streamSettled.value : null;
    const hasSteam = Boolean(steamRes && Array.isArray(steamRes.discs) && steamRes.discs.length);
    const hasStream = Boolean(streamRes && streamRes.album && Array.isArray(streamRes.album.tracks) && streamRes.album.tracks.length);
    // Keep cached sources that failed to refresh this pass so offline/transient errors never wipe painted tracks.
    const nextSteam = hasSteam ? steamRes : (cached ? cached.steam : null);
    const nextAlbum = hasStream ? streamRes.album : (cached ? cached.album : null);
    setSteam(nextSteam);
    setAlbum(nextAlbum);
    if (hasSteam) setDiscIdx(0);
    if (nextSteam || nextAlbum) {
      soundtrackCombinedCache.set(name, {
        steam: nextSteam,
        album: nextAlbum,
        mode: nextSteam ? "this" : "stream",
      });
    }
    if (!userPickedRef.current) {
      setMode(nextSteam ? "this" : "stream");
    }
    const settledErr = s => (s && s.status === "rejected" && s.reason ? String(s.reason.message || s.reason) : "");
    const steamErrText = (steamRes && steamRes.error) || settledErr(steamSettled);
    const streamErrText = (streamRes && streamRes.error) || settledErr(streamSettled);
    if (!nextSteam && !nextAlbum && (steamErrText || streamErrText)) {
      setErr(String(steamErrText || streamErrText));
    }
    setLoading(false);
  }, [name]);

  useEffect(() => {
    userPickedRef.current = false;
  }, [name]);

  useEffect(() => {
    load();
  }, [load, attempt]);

  const tracks = useMemo(() => (album && Array.isArray(album.tracks) ? album.tracks : []), [album]);
  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);

  const play = useCallback(url => {
    const el = audioRef.current;
    if (!el || !url) return;
    setPlayErr("");
    loadedUrlRef.current = url;
    setScrubbing(false);
    setCurTime(0);
    setDurTime(0);
    el.src = url;
    el.load();
    setPlaying(url);
    setPlayerOpen(true);
    const p = el.play();
    if (p && typeof p.catch === "function") {
      p.catch(err => {
        if (err && err.name === "AbortError") return;
        if (loadedUrlRef.current === url) {
          setAudioPlaying(false);
          setPlayErr("This track could not be streamed right now.");
        }
      });
    }
  }, []);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return undefined;
    let raf = 0;
    const stopLoop = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    };
    const tick = () => {
      setCurTime(el.currentTime || 0);
      raf = !el.paused && !el.ended ? requestAnimationFrame(tick) : 0;
    };
    const onTime = () => setCurTime(el.currentTime || 0);
    const onMeta = () => setDurTime(Number.isFinite(el.duration) ? el.duration : 0);
    const onPlay = () => {
      setAudioPlaying(true);
      stopLoop();
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setAudioPlaying(false);
      stopLoop();
    };
    const onEnded = () => {
      stopLoop();
      setAudioPlaying(false);
      const list = tracksRef.current || [];
      if (list.length > 1) {
        const idx = list.findIndex(t => t.url === loadedUrlRef.current);
        const next = list[(idx + 1) % list.length];
        if (next) play(next.url);
      } else {
        setCurTime(0);
      }
    };
    const onError = () => {
      stopLoop();
      setAudioPlaying(false);
      if (loadedUrlRef.current) setPlayErr("This track could not be streamed right now.");
    };
    el.addEventListener("timeupdate", onTime);
    el.addEventListener("loadedmetadata", onMeta);
    el.addEventListener("durationchange", onMeta);
    el.addEventListener("play", onPlay);
    el.addEventListener("pause", onPause);
    el.addEventListener("ended", onEnded);
    el.addEventListener("error", onError);
    return () => {
      stopLoop();
      el.pause();
      el.removeEventListener("timeupdate", onTime);
      el.removeEventListener("loadedmetadata", onMeta);
      el.removeEventListener("durationchange", onMeta);
      el.removeEventListener("play", onPlay);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("error", onError);
    };
  }, [play]);

  const currentIdx = Math.max(0, tracks.findIndex(t => t.url === playing));
  const currentTrack = tracks[currentIdx] || null;

  const seekTo = useCallback(sec => {
    const el = audioRef.current;
    if (!el || !(Number.isFinite(el.duration) && el.duration > 0)) return;
    const clamped = Math.max(0, Math.min(el.duration, Number(sec) || 0));
    el.currentTime = clamped;
    setCurTime(clamped);
  }, []);

  const seekBy = delta => {
    const el = audioRef.current;
    if (!el) return;
    seekTo((Number(el.currentTime) || 0) + delta);
  };

  const stepTrack = delta => {
    if (!tracks.length) return;
    const next = tracks[(currentIdx + delta + tracks.length) % tracks.length];
    if (next) play(next.url);
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !playing) {
      if (tracks[0]) play(tracks[0].url);
      return;
    }
    if (el.paused) {
      const p = el.play();
      if (p && p.catch) p.catch(err => { if (!err || err.name !== "AbortError") setPlayErr("Playback could not start for this track."); });
    } else {
      el.pause();
    }
  };

  const pickMode = next => {
    userPickedRef.current = true;
    setMode(next);
  };

  const searchUrl = `https://www.khinsider.com/search?search=${encodeURIComponent(name)}`;
  const steamSearchUrl = `https://store.steampowered.com/search/?term=${encodeURIComponent(`${name} soundtrack`)}`;
  const safeDisc = steam && steam.discs ? Math.min(discIdx, steam.discs.length - 1) : 0;
  const disc = steam && steam.discs ? steam.discs[safeDisc] : null;
  let releaseYear = "";
  if (album && album.year) releaseYear = String(album.year);
  else if (steam && steam.year) releaseYear = String(steam.year);

  return (
    <div className={"fg-tabs fg-soundtrack" + (audioPlaying ? " is-playing-audio" : "")} data-testid="pnd-soundtrack">
      <audio ref={audioRef} preload="metadata" style={{ display: "none" }} data-testid="gd-audio" />
      <div className="panel-switch-row">
        <span className="sec-sub">Official Steam tracklist or community stream player</span>
        <div className="seg" role="group" aria-label="Soundtrack mode">
          <button
            type="button"
            className={"seg-btn" + (mode === "this" ? " on" : "")}
            data-st-mode="this"
            aria-pressed={mode === "this"}
            onClick={() => pickMode("this")}
          >
            Steam tracklist
          </button>
          <button
            type="button"
            className={"seg-btn" + (mode === "stream" ? " on" : "")}
            data-st-mode="stream"
            aria-pressed={mode === "stream"}
            onClick={() => pickMode("stream")}
          >
            Stream player
          </button>
        </div>
      </div>

      {loading ? (
        <div className="fg-st-loading">
          <p className="st-sub" data-testid="gd-st-msg">Looking up soundtrack and stream album for {name}…</p>
        </div>
      ) : err ? (
        <section className="empty-hero">
          <span className="empty-ico"><Trophy size={24} strokeWidth={1.6} aria-hidden="true" /></span>
          <h3 className="empty-title">Soundtrack lookup failed</h3>
          <p className="empty-copy">{err}</p>
          <div className="empty-actions">
            <button type="button" className="btn-inline primary" onClick={() => setAttempt(a => a + 1)}>Try again</button>
          </div>
        </section>
      ) : mode === "this" ? (
        <div className="st-view" data-st-view="this">
          {steam ? (
            <>
              <div className="st-album">
                <CoverBox src={steam.cover} className="st-cover" />
                <div className="st-meta">
                  <div className="st-title-line">
                    <h3 className="st-title">{steam.name}</h3>
                    {steam.year && <span className="chip">{steam.year}</span>}
                    <span className="chip">{steam.discs.length} {steam.discs.length === 1 ? "disc" : "discs"}</span>
                  </div>
                  {steam.developers && steam.developers.length > 0 && <p className="st-artist">{steam.developers.join(", ")}</p>}
                  {steam.description && <p className="st-sub">{stripHtml(steam.description)}</p>}
                  <div className="st-actions">
                    {steam.url && (
                      <button type="button" className="btn-inline primary" data-testid="gd-steam-soundtrack-link" onClick={() => openExternal(steam.url)}>
                        Open on Steam <ExternalLink size={14} aria-hidden="true" />
                      </button>
                    )}
                    <button type="button" className="btn-inline" onClick={() => pickMode("stream")}>
                      {album ? "Switch to stream player" : "Open stream player"}
                    </button>
                  </div>
                </div>
              </div>

              <div className="tracks-card">
                <div className="tracks-head">
                  <div className="seg" role="tablist" aria-label="Soundtrack discs">
                    {steam.discs.map((d, idx) => (
                      <button
                        key={d.disc || idx}
                        type="button"
                        role="tab"
                        aria-selected={safeDisc === idx}
                        className={"seg-btn" + (safeDisc === idx ? " on" : "")}
                        data-disc-btn={idx}
                        onClick={() => setDiscIdx(idx)}
                      >
                        Disc {d.disc || idx + 1}
                      </button>
                    ))}
                  </div>
                  <span className="sec-sub">Track titles and lengths from Steam</span>
                </div>
                {disc && (
                  <ol className="track-list" key={safeDisc} data-testid="gd-track-list">
                    {disc.tracks.map((t, i) => (
                      <li className="track-row" key={`${t.n}-${i}`}>
                        <span className="track-n">{String(t.n || i + 1).padStart(2, "0")}</span>
                        <span className="track-title">{t.title}</span>
                        <span className="track-dur">{t.duration}</span>
                      </li>
                    ))}
                    {disc.total && (
                      <li className="track-sum"><span>Disc {disc.disc || safeDisc + 1} total</span><span>{disc.total}</span></li>
                    )}
                  </ol>
                )}
              </div>
            </>
          ) : (
            <section className="empty-hero">
              <span className="empty-ico"><Trophy size={24} strokeWidth={1.6} aria-hidden="true" /></span>
              <h3 className="empty-title">No Steam soundtrack tracklist found</h3>
              <p className="empty-copy">Steam does not list a standalone soundtrack album matching “{name}”.</p>
              <div className="empty-actions">
                <button type="button" className="btn-inline primary" onClick={() => openExternal(steamSearchUrl)}>
                  Search Steam <ExternalLink size={14} aria-hidden="true" />
                </button>
                {album ? (
                  <button type="button" className="btn-inline" onClick={() => pickMode("stream")}>Switch to stream player</button>
                ) : (
                  <button type="button" className="btn-inline" onClick={() => pickMode("stream")}>Stream mode</button>
                )}
              </div>
            </section>
          )}
        </div>
      ) : (
        <div className="st-view" data-st-view="stream">
          {album ? (
            <>
              <div className="st-album has-square">
                <CoverBox src={album.image} className="st-cover square" />
                <div className="st-meta">
                  <div className="st-title-line">
                    <h3 className="st-title">{album.name}</h3>
                    {releaseYear && <span className="chip">{releaseYear}</span>}
                    <span className="chip">{tracks.length} tracks</span>
                  </div>
                  <p className="st-artist">{album.type || "Album"} · KHInsider</p>
                  <p className="st-sub">Audio streams from KHInsider's public archive. Click a track below to play.</p>
                  <div className="st-actions">
                    <button type="button" className="btn-inline primary" data-testid="gd-play-all" onClick={() => (playing ? togglePlay() : tracks[0] && play(tracks[0].url))}>
                      {playing && audioPlaying ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                      {playing ? (audioPlaying ? "Pause" : "Resume") : "Play"}
                    </button>
                    {album.url && (
                      <button type="button" className="btn-inline" onClick={() => openExternal(album.url)}>
                        Open on KHInsider <ExternalLink size={14} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="tracks-card">
                <div className="tracks-head">
                  <span className="sec-sub">Track titles and lengths from KHInsider</span>
                  {playErr && <span className="muted st-play-err">{playErr}</span>}
                </div>
                <ol className="track-list" data-testid="gd-track-list">
                  {tracks.map((t, idx) => {
                    const isCurrent = playing === t.url;
                    return (
                      <li key={t.url || idx}>
                        <button
                          type="button"
                          className={"st-track-btn" + (isCurrent ? " is-playing" : "")}
                          data-testid="gd-track-play"
                          aria-pressed={isCurrent}
                          onClick={() => (isCurrent ? togglePlay() : play(t.url))}
                        >
                          <span className="st-track-slot">
                            <span className="st-n">{String(t.n || idx + 1).padStart(2, "0")}</span>
                            <span className="st-ico" aria-hidden="true">
                              {isCurrent && audioPlaying ? <Pause size={15} /> : <Play size={15} />}
                            </span>
                            <span className="st-eq" aria-hidden="true"><i /><i /><i /></span>
                          </span>
                          <span className="st-track-title">{t.title}</span>
                          <span className="st-track-dur">{t.duration}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </>
          ) : (
            <section className="empty-hero">
              <span className="empty-ico"><Trophy size={24} strokeWidth={1.6} aria-hidden="true" /></span>
              <h3 className="empty-title">No stream album found on KHInsider</h3>
              <p className="empty-copy">KHInsider did not return a matching album for “{name}”. Search the archive directly or browse the Steam tracklist.</p>
              <div className="empty-actions">
                <button type="button" className="btn-inline primary" data-testid="gd-st-search" onClick={() => openExternal(searchUrl)}>
                  Search KHInsider <ExternalLink size={14} aria-hidden="true" />
                </button>
                <button type="button" className="btn-inline" onClick={() => pickMode("this")}>Switch to Steam tracklist</button>
              </div>
            </section>
          )}
        </div>
      )}

      {playerOpen && currentTrack && album &&
        createPortal(
          <div className="fg-tabs">
          <div className="player-bar fg-player-bar" role="region" aria-label="Soundtrack mini player" data-testid="gd-player-bar">
            <div className="pb-who">
              {album.image ? <img src={album.image} alt="" /> : null}
              <div>
                <div className="pb-title">{currentTrack.title}</div>
                <div className="pb-sub">{album.name}</div>
              </div>
            </div>
            <div className="pb-controls">
              <button type="button" className="pb-btn" aria-label="Back 15 seconds" title="Back 15 seconds" data-testid="gd-seek-back" onClick={() => seekBy(-15)}><RotateCcw size={14} /></button>
              <button type="button" className="pb-btn" aria-label="Previous track" onClick={() => stepTrack(-1)}><SkipBack size={15} /></button>
              <button type="button" className="pb-btn pb-play" aria-label={audioPlaying ? "Pause" : "Play"} onClick={togglePlay}>
                {audioPlaying ? <Pause size={16} /> : <Play size={16} />}
              </button>
              <button type="button" className="pb-btn" aria-label="Next track" onClick={() => stepTrack(1)}><SkipForward size={15} /></button>
              <button type="button" className="pb-btn" aria-label="Forward 15 seconds" title="Forward 15 seconds" data-testid="gd-seek-fwd" onClick={() => seekBy(15)}><RotateCw size={14} /></button>
            </div>
            <div className="pb-seek">
              <span>{fmtTime(scrubbing ? scrubValue : curTime)}</span>
              <input
                type="range"
                aria-label="Seek track"
                data-testid="gd-seek-range"
                min="0"
                max={durTime > 0 ? durTime : 1}
                step="0.5"
                value={durTime > 0 ? Math.min(scrubbing ? scrubValue : curTime, durTime) : 0}
                onPointerDown={() => {
                  setScrubbing(true);
                  setScrubValue(curTime);
                }}
                onChange={e => {
                  const next = Number(e.target.value);
                  setScrubValue(next);
                  seekTo(next);
                }}
                onPointerUp={e => {
                  seekTo(Number(e.currentTarget.value));
                  setScrubbing(false);
                }}
                onPointerCancel={() => setScrubbing(false)}
                onKeyUp={() => setScrubbing(false)}
                onBlur={() => setScrubbing(false)}
              />
              <span>{durTime ? fmtTime(durTime) : currentTrack.duration}</span>
            </div>
            <button
              type="button"
              className="pb-btn fg-pb-close"
              aria-label="Close player"
              onClick={() => {
                if (audioRef.current) audioRef.current.pause();
                setPlayerOpen(false);
              }}
            >
              <X size={14} />
            </button>
          </div>
          </div>,
          document.body
        )}
    </div>
  );
}

/* ---------- Trainers (FLiNG real status + prefix info strip, mockup anatomy) ---------- */

export function FieldGlassTrainers({ name, game }) {
  const [state, setState] = useState(() => {
    const hit = peekCache(trainerCacheKey(name));
    return hit ? { loading: false, data: hit.data, error: "" } : { loading: true, data: null, error: "" };
  });
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const hit = peekCache(trainerCacheKey(name));
    setState(hit ? { loading: false, data: hit.data, error: "" } : { loading: true, data: null, error: "" });
    const unsub = subscribeCache(trainerCacheKey(name), data => {
      if (!cancelled) setState({ loading: false, data, error: "" });
    });
    getTrainers(name)
      .then(data => {
        if (!cancelled) setState({ loading: false, data, error: "" });
      })
      .catch(e => {
        if (!cancelled) setState({ loading: false, data: null, error: e?.message || "Could not check trainers" });
      });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [name, attempt]);

  const lc = game.launchConfig || {};
  const prefixPath = lc.prefixPath || lc.prefix || "";
  const exePath = lc.executable || "";
  const exeName = exePath ? exePath.split(/[\\/]/).pop() : "";
  const installDir = game.installDir || lc.workingDir || "";
  const isWindowsExe = Boolean(exePath) && /\.exe$/i.test(exePath);
  const runsProton = lc.runner === "proton" || isWindowsExe;

  const openFolder = () => {
    if (installDir) window.electron?.msp?.openPath?.(installDir);
  };

  const copyPath = async () => {
    if (!prefixPath) return;
    try {
      await navigator.clipboard.writeText(prefixPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fg-tabs fg-trainers" data-testid="pnd-trainers">
      {state.loading ? (
        <div className="tr-empty" data-testid="gd-tr-msg">
          <div className="tr-ico-box"><Wrench size={26} strokeWidth={1.5} aria-hidden="true" /></div>
          <div className="tr-body">
            <h3>Looking for a FLiNG trainer…</h3>
            <p>Checking flingtrainer.com for {name}.</p>
          </div>
        </div>
      ) : state.error ? (
        <div className="tr-empty" data-testid="gd-tr-msg">
          <div className="tr-ico-box"><Wrench size={26} strokeWidth={1.5} aria-hidden="true" /></div>
          <div className="tr-body">
            <h3>Could not check FLiNG right now</h3>
            <p>{state.error}</p>
          </div>
          <div className="tr-actions">
            <button type="button" className="btn-inline primary" onClick={() => setAttempt(a => a + 1)}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          </div>
        </div>
      ) : state.data && state.data.supported && state.data.trainer ? (
        (() => {
          const tr = state.data.trainer;
          const searchUrl = state.data.searchUrl || `https://flingtrainer.com/?s=${encodeURIComponent(name)}`;
          return (
            <section className="trainer-found" data-testid="gd-trainer">
              <div className="tf-head">
                <div>
                  <div className="tf-title-row"><h3 data-testid="gd-trainer-title">{tr.title || `${name} Trainer`}</h3></div>
                  <p className="muted fg-tf-sub">
                    {tr.options ? `${tr.options} options` : "Options listed on the trainer page"}
                    {tr.version ? ` | Game version ${tr.version}` : ""}
                  </p>
                </div>
                <span className="tier-chip t-uncommon">FLiNG</span>
              </div>
              <div className="tf-actions">
                <button
                  type="button"
                  className="btn-inline primary"
                  data-testid="gd-trainer-download"
                  disabled={!(tr.pageUrl || tr.downloadUrl)}
                  onClick={() => openExternal(tr.pageUrl || tr.downloadUrl)}
                >
                  Download trainer <Download size={14} aria-hidden="true" />
                </button>
                <button type="button" className="btn-inline" onClick={() => openExternal(searchUrl)}>Search FLiNG</button>
              </div>
              <p className="tf-note">
                Third-party Windows executables: run a trainer inside this game&apos;s Proton prefix{prefixPath ? " shown below" : ""} so it attaches to {exeName || `${name}.exe`}. MySweetLauncher never runs trainers automatically.
              </p>
            </section>
          );
        })()
      ) : (
        <div className="tr-empty" data-testid="gd-tr-msg">
          <div className="tr-ico-box"><Wrench size={26} strokeWidth={1.5} aria-hidden="true" /></div>
          <div className="tr-body">
            <h3>No FLiNG trainer listed for {name}</h3>
            <p>FLiNG's catalogue has no trainer matching this game right now. You can check the site directly for recent or unlisted uploads.</p>
          </div>
          <div className="tr-actions">
            <button
              type="button"
              className="btn-inline primary"
              data-testid="gd-trainer-search"
              onClick={() =>
                openExternal(
                  (state.data && state.data.searchUrl) || `https://flingtrainer.com/?s=${encodeURIComponent(name)}`
                )
              }
            >
              Search FLiNG <ExternalLink size={14} aria-hidden="true" />
            </button>
            <button type="button" className="btn-inline" onClick={() => setAttempt(a => a + 1)}>
              <RefreshCw size={14} aria-hidden="true" /> Check again
            </button>
          </div>
        </div>
      )}

      <div className="info-strip">
        <div className="tr-ico-box"><ShieldCheck size={24} strokeWidth={1.6} aria-hidden="true" /></div>
        <div>
          <h4>{runsProton ? "Runs through Proton on this PC" : "Runs on this PC"}</h4>
          <p>
            {runsProton
              ? <>Your copy launches <b>{exeName || `${name}.exe`}</b> with Proton. Any Windows trainer you add must run inside this same prefix to attach to the game.</>
              : <>Your copy launches <b>{exeName || name}</b> on this PC. Trainers attach to the running game process.</>}
          </p>
          {prefixPath && (
            <span className="path-line"><code className="path-code" title={prefixPath}>{prefixPath}</code><button type="button" className="copy-btn" data-testid="pnd-copy-prefix" onClick={copyPath}>{copied ? "Copied" : "Copy path"}</button></span>
          )}
        </div>
        {installDir && (
          <button type="button" className="btn-inline" onClick={openFolder}>
            Open install folder
          </button>
        )}
      </div>
    </div>
  );
}
