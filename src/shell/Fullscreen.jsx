import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

const api = () => window.electron?.msp?.library;
const launchApi = () => window.electron?.msp?.launch;

/**
 * Console mode (VG-09 / Phase 19 base): a 10-foot fullscreen shelf with
 * keyboard + gamepad navigation. D-pad/arrows move, A/Enter launches, B/Esc exits.
 */
export default function Fullscreen() {
  const navigate = useNavigate();
  const [games, setGames] = useState([]);
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState({});
  const [clock, setClock] = useState(() => new Date());
  const [message, setMessage] = useState("");
  const indexRef = useRef(0);
  const gridRef = useRef(null);

  useEffect(() => {
    indexRef.current = index;
  }, [index]);

  useEffect(() => {
    if (!api()) return;
    api()
      .list({ sort: "last_played", dir: "desc" })
      .then(list => setGames(list || []))
      .catch(() => {});
    const unsub = launchApi()?.onState?.(payload => {
      setRunning(prev => {
        const next = { ...prev };
        if (payload.running) next[payload.gameId] = { paused: Boolean(payload.paused) };
        else delete next[payload.gameId];
        return next;
      });
    });
    const timer = setInterval(() => setClock(new Date()), 30000);
    return () => {
      if (typeof unsub === "function") unsub();
      clearInterval(timer);
    };
  }, []);

  const cols = 6;
  const focused = games[index] || null;
  const focusedRunning = focused ? running[focused.id] : null;
  let runSuffix = "";
  if (focusedRunning) runSuffix = focusedRunning.paused ? " · ● Paused" : " · ● Running";

  const move = useCallback(
    (dx, dy) => {
      setIndex(prev => {
        const next = prev + dx + dy * cols;
        if (next < 0 || next >= games.length) return prev;
        return next;
      });
    },
    [games.length]
  );

  const launch = useCallback(() => {
    const game = games[indexRef.current];
    if (!game) return;
    launchApi()
      ?.play(game.id)
      .then(() => setMessage(`Launching ${game.name}…`))
      .catch(error => setMessage(error.message || String(error)));
  }, [games]);

  const exit = useCallback(() => navigate("/library"), [navigate]);

  useEffect(() => {
    const onKey = event => {
      if (event.key === "Escape") return exit();
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        return launch();
      }
      if (event.key === "ArrowLeft") return move(-1, 0);
      if (event.key === "ArrowRight") return move(1, 0);
      if (event.key === "ArrowUp") return move(0, -1);
      if (event.key === "ArrowDown") return move(0, 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exit, launch, move]);

  // Gamepad: poll with a small repeat throttle (no gamepad → loop is a no-op).
  useEffect(() => {
    let raf = 0;
    let last = 0;
    const state = { x: 0, y: 0, a: false, b: false };
    const tick = time => {
      raf = requestAnimationFrame(tick);
      if (time - last < 220) return;
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = pads && Array.from(pads).find(p => p && p.connected);
      if (!pad) return;
      const btn = i => Boolean(pad.buttons[i] && pad.buttons[i].pressed);
      const axisX = pad.axes[0] || 0;
      const axisY = pad.axes[1] || 0;
      const x = btn(15) || axisX > 0.5 ? 1 : btn(14) || axisX < -0.5 ? -1 : 0;
      const y = btn(13) || axisY > 0.5 ? 1 : btn(12) || axisY < -0.5 ? -1 : 0;
      const a = btn(0);
      const b = btn(1);
      if ((x || y) && (x !== state.x || y !== state.y)) {
        last = time;
        move(x, y);
      }
      if (a && !state.a) {
        last = time;
        launch();
      }
      if (b && !state.b) {
        last = time;
        exit();
      }
      state.x = x;
      state.y = y;
      state.a = a;
      state.b = b;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [move, launch, exit]);

  // Keep the focused tile in view.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const el = grid.querySelector(`[data-testid="fs-tile-${index}"]`);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [index]);

  const background = useMemo(() => {
    if (!focused) return "";
    return focused.background
      ? `msp-artwork://art/${focused.id}/background`
      : focused.cover
        ? `msp-artwork://art/${focused.id}/cover`
        : "";
  }, [focused]);

  return (
    <div className="fs-root" data-testid="fullscreen" role="application" aria-label="Console mode">
      {background && <div className="fs-bg" style={{ backgroundImage: `url(${background})` }} aria-hidden="true" />}
      <div className="fs-shade" aria-hidden="true" />
      <header className="fs-head">
        <div className="fs-brand">MySweetLauncher</div>
        <div className="fs-clock" data-testid="fs-clock">
          {clock.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </div>
      </header>

      <section className="fs-hero" aria-live="polite">
        {focused ? (
          <>
            <h1 className="fs-title" data-testid="fs-title">
              {focused.name}
            </h1>
            <p className="fs-meta" data-testid="fs-meta">
              {focused.platform?.name || "—"}
              {focused.status?.name ? ` · ${focused.status.name}` : ""}
              {focused.rating != null ? ` · ${focused.rating}/5` : ""}
              {focused.playtimeSeconds ? ` · ${Math.round(focused.playtimeSeconds / 3600)}h played` : ""}
              {runSuffix}
            </p>
            <button type="button" className="fs-play" data-testid="fs-play" onClick={launch}>
              {focusedRunning ? "▶ Playing" : "▶ Play"}
            </button>
          </>
        ) : (
          <h1 className="fs-title">No games yet</h1>
        )}
        {message && (
          <p className="fs-msg" data-testid="fs-msg">
            {message}
          </p>
        )}
      </section>

      <section className="fs-shelf" ref={gridRef} data-testid="fs-shelf" aria-label="Game shelf">
        {games.map((game, i) => (
          <button
            key={game.id}
            type="button"
            className={"fs-tile" + (i === index ? " focused" : "")}
            data-testid={`fs-tile-${i}`}
            onClick={() => {
              setIndex(i);
              if (i === index) launch();
            }}
          >
            {game.cover ? (
              <img src={`msp-artwork://art/${game.id}/cover`} alt="" loading="lazy" />
            ) : (
              <span className="fs-tile-letter">{game.name.slice(0, 1)}</span>
            )}
            <span className="fs-tile-name">{game.name}</span>
          </button>
        ))}
      </section>

      <footer className="fs-foot" data-testid="fs-foot">
        <span>✥ Move</span>
        <span>Ⓐ Play</span>
        <span>Ⓑ Exit</span>
        <span className="fs-count">{games.length} games</span>
      </footer>
    </div>
  );
}
