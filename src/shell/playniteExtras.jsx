import { useEffect, useState } from "react";

const pn = () => window.electron?.msp?.playnite;

function normName(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

function hoursText(seconds) {
  const s = Number(seconds) || 0;
  if (s <= 0) return "0h";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  return `${(s / 3600).toFixed(1)}h`;
}

let hltbPromise = null;

function loadHltbStats() {
  if (!hltbPromise) hltbPromise = pn()?.hltbUserStats?.().catch(() => null) || Promise.resolve(null);
  return hltbPromise;
}

/** Your own HowLongToBeat tracking row for this game (imported from the Playnite HLTB plugin). */
export function YourHltb({ name }) {
  const [stats, setStats] = useState(null);

  useEffect(() => {
    let cancelled = false;
    loadHltbStats().then(value => {
      if (!cancelled) setStats(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!stats || !Array.isArray(stats.titles)) return null;
  const target = normName(name);
  if (!target) return null;
  const match = stats.titles.find(title => normName(title.name) === target) ||
    stats.titles.find(title => {
      const candidate = normName(title.name);
      return candidate && (candidate.includes(target) || target.includes(candidate));
    });
  if (!match) return null;

  return (
    <div className="detail-section" data-testid="detail-hltb">
      <h2 className="detail-heading">HowLongToBeat (your tracking)</h2>
      <p className="muted-text hltb-line" data-testid="hltb-line">
        <strong>{match.name}</strong> — played {hoursText(match.currentSeconds)} · to beat {hoursText(match.timeToBeatSeconds)}
        {match.remainingSeconds > 0 ? ` · ${hoursText(match.remainingSeconds)} left` : ""}
        {stats.login ? ` · HLTB user ${stats.login}` : ""}
      </p>
    </div>
  );
}

/** SystemChecker per-game requirements + the imported PC profile. */
export function SystemRequirements({ gameId }) {
  const [requirements, setRequirements] = useState(null);
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      pn()?.gameRequirements?.(gameId).catch(() => null) || Promise.resolve(null),
      pn()?.systemProfile?.().catch(() => null) || Promise.resolve(null),
    ]).then(([req, prof]) => {
      if (cancelled) return;
      setRequirements(req);
      setProfile(prof);
    });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  if (!requirements || !Array.isArray(requirements.items) || requirements.items.length === 0) return null;

  return (
    <div className="detail-section" data-testid="detail-requirements">
      <h2 className="detail-heading">System requirements</h2>
      <ul className="req-list" data-testid="req-list">
        {requirements.items.map((item, index) => (
          <li key={index} className="req-item" data-testid="req-item">
            <span className="req-label">{item.minimum ? "Minimum" : "Recommended"}</span>
            <div className="req-values">
              {item.os.length > 0 && <div>OS: {item.os.join(", ")}</div>}
              {item.cpu.length > 0 && <div>CPU: {item.cpu.join(" / ")}</div>}
              {item.gpu.length > 0 && <div>GPU: {item.gpu.join(" / ")}</div>}
              {item.ram && <div>RAM: {item.ram}</div>}
              {item.storage && item.storage !== "0.0 bytes" && <div>Storage: {item.storage}</div>}
            </div>
          </li>
        ))}
      </ul>
      {profile && (
        <p className="muted-text req-pc" data-testid="req-pc">
          This PC: {profile.cpu}
          {profile.bench?.cpu ? ` (benchmark rank ${profile.bench.cpu.Rank}, mark ${Math.round(profile.bench.cpu.Mark)})` : ""} ·{" "}
          {profile.gpu}
          {profile.bench?.gpu ? ` (rank ${profile.bench.gpu.Rank}, mark ${Math.round(profile.bench.gpu.Mark)})` : ""} · {profile.ramLabel || `${Math.round((Number(profile.ramBytes) || 0) / 1073741824)} GB`}
        </p>
      )}
    </div>
  );
}

/** Settings card: the PC profile imported from the Playnite SystemChecker plugin. */
export function SystemProfileCard() {
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    let cancelled = false;
    pn()?.systemProfile?.()
      .then(value => {
        if (!cancelled) setProfile(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!profile) return null;
  return (
    <div className="card" data-testid="settings-this-pc">
      <h2 className="card-title">This PC (Playnite SystemChecker)</h2>
      <dl className="kv">
        <dt>Machine</dt>
        <dd>{profile.name || "—"}</dd>
        <dt>CPU</dt>
        <dd>
          {profile.cpu || "—"}
          {profile.bench?.cpu ? ` · rank ${profile.bench.cpu.Rank} / ${profile.counts?.cpus ?? "?"} · mark ${Math.round(profile.bench.cpu.Mark)}` : " · no benchmark match"}
        </dd>
        <dt>GPU</dt>
        <dd>
          {profile.gpu || "—"}
          {profile.bench?.gpu ? ` · rank ${profile.bench.gpu.Rank} / ${profile.counts?.gpus ?? "?"} · mark ${Math.round(profile.bench.gpu.Mark)}` : " · no benchmark match"}
        </dd>
        <dt>RAM</dt>
        <dd>{profile.ramLabel || `${Math.round((Number(profile.ramBytes) || 0) / 1073741824)} GB`}</dd>
        <dt>OS</dt>
        <dd>{profile.os || "—"}</dd>
        <dt>Display</dt>
        <dd>{profile.resolution || "—"}</dd>
      </dl>
    </div>
  );
}
