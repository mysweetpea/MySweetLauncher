import { useEffect, useRef, useState } from "react";
import { Gamepad2, Pause, Play, Trophy } from "lucide-react";

const TONE_LABELS = { common: "Common", uncommon: "Uncommon", rare: "Rare", ultra: "Ultra Rare" };

const CHIMES = {
  completion: [880, 1108.7, 1318.5, 1760],
  ultra: [1174.7, 1760],
  rare: [987.8, 1480],
  uncommon: [880, 1318.5],
  common: [783.99, 1174.7],
};

/** Same short WebAudio chime as the overlay page — plays with the in-launcher toast. */
function playChime(toast) {
  try {
    if (toast.sound === false) return;
    const volume = Math.max(0, Math.min(1, Number(toast.volume ?? 0.7)));
    if (volume <= 0) return;
    window.__mspInAppSound = { tone: toast.tone || "common", at: Date.now() };
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const chimeTone = toast.kind === "completion" ? "completion" : String(toast.tone || "common").toLowerCase();
    const notes = Object.prototype.hasOwnProperty.call(CHIMES, chimeTone) ? CHIMES[chimeTone] : CHIMES.common;
    const ctx = new Ctx();
    ctx.resume?.().catch?.(() => {});
    notes.forEach((freq, index) => {
      const at = ctx.currentTime + index * (toast.kind === "completion" ? 0.09 : 0.13);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const peak = 0.03 + 0.2 * volume;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.32);
    });
    setTimeout(() => ctx.close?.().catch?.(() => {}), 1200);
  } catch {
    // audio unavailable — the toast still shows
  }
}

const safeIcon = icon => typeof icon === "string" && /^(https:\/\/|data:image\/)/i.test(icon);

function ToastIcon({ icon, kind, tone }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [icon]);
  if (!safeIcon(icon) || failed) {
    let Fallback = Trophy;
    let fill = "none";
    if (kind === "playtime") {
      const key = String(tone || "").toLowerCase();
      if (key === "pause") {
        Fallback = Pause;
        fill = "currentColor";
      } else if (key === "resume") {
        Fallback = Play;
        fill = "currentColor";
      } else {
        Fallback = Gamepad2;
      }
    }
    return (
      <span className="ia-icon ia-icon-fallback" aria-hidden="true">
        <Fallback size={26} fill={fill} />
      </span>
    );
  }
  return <img className="ia-icon" src={icon} alt="" onError={() => setFailed(true)} />;
}

/**
 * Achievement and playtime toasts shown inside the launcher when it is the focused window — same
 * card anatomy (rectangle, rarity chip, drain bar, chime) as the desktop overlay toast, rendered
 * directly in the app instead of spawning an always-on-top window.
 */
export function InAppToasts() {
  const [toasts, setToasts] = useState([]);
  const nextId = useRef(1);
  const timers = useRef(new Set());
  useEffect(() => {
    const push = payload => {
      if (!payload || payload.inApp !== true) return;
      const id = nextId.current++;
      const ms = Math.max(2000, Number(payload.ms) || 6200);
      const maxStack = Math.max(1, Math.min(5, Number(payload.maxStack) || 4));
      setToasts(list => [...list, { id, payload, ms, leaving: false }].slice(-maxStack));
      playChime(payload);
      const leaveTimer = setTimeout(() => {
        timers.current.delete(leaveTimer);
        setToasts(list => list.map(item => (item.id === id ? { ...item, leaving: true } : item)));
      }, ms);
      const removeTimer = setTimeout(() => {
        timers.current.delete(removeTimer);
        setToasts(list => list.filter(item => item.id !== id));
      }, ms + 240);
      timers.current.add(leaveTimer);
      timers.current.add(removeTimer);
    };
    const unsubscribeUnlock = window.electron?.msp?.achievements?.onUnlock?.(push);
    const unsubscribePlaytime = window.electron?.msp?.playtime?.onNotice?.(push);
    return () => {
      if (typeof unsubscribeUnlock === "function") unsubscribeUnlock();
      if (typeof unsubscribePlaytime === "function") unsubscribePlaytime();
      for (const timer of timers.current) clearTimeout(timer);
      timers.current.clear();
    };
  }, []);
  if (!toasts.length) return null;
  const corner = toasts[toasts.length - 1]?.payload?.corner || "bottom-right";
  return (
    <div className="inapp-toasts" data-corner={corner} role="status" aria-live="polite">
      {toasts.map(({ id, payload, ms, leaving }) => {
        const completion = payload.kind === "completion";
        const status = payload.kind === "playtime";
        const toneKey = String(payload.tone || "").toLowerCase();
        let tone = toneKey || "common";
        if (status) tone = toneKey || "idle";
        else if (completion) tone = "completion";
        const pct = Number(payload.rarityPct);
        const rarityText =
          !status && !completion && payload.rarityRated && TONE_LABELS[toneKey]
            ? TONE_LABELS[toneKey] + (Number.isFinite(pct) && pct > 0 ? ` · ${pct < 1 ? "<1" : Math.round(pct)}%` : "")
            : "";
        const eyebrowText = payload.eyebrow || (completion ? "Game completed" : "Achievement unlocked");
        let fallbackName = "Achievement unlocked";
        if (status) fallbackName = "Playtime";
        else if (completion) fallbackName = "Game completed";
        return (
          <div
            key={id}
            className={
              "inapp-toast" +
              (completion ? " is-completion" : "") +
              (status ? " is-status" : "") +
              (leaving ? " is-leaving" : "")
            }
            data-tone={tone}
            data-toast-id={id}
            data-testid="inapp-toast"
          >
            <ToastIcon icon={payload.icon} kind={payload.kind} tone={payload.tone} />
            <div className="ia-body">
              <div className="ia-eyebrow">
                <span className="ia-eyebrow-main">
                  <i aria-hidden="true" />
                  {eyebrowText}
                </span>
                {rarityText ? <span className="ia-rarity">{rarityText}</span> : null}
              </div>
              <div className="ia-name">{payload.name || fallbackName}</div>
              {payload.gameName ? <div className="ia-game">{payload.gameName}</div> : null}
            </div>
            <span className="ia-bar" style={{ "--ia-ms": `${ms}ms` }} aria-hidden="true" />
          </div>
        );
      })}
    </div>
  );
}

export default InAppToasts;
