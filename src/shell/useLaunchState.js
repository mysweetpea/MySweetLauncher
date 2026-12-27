import { useEffect, useState } from "react";

const api = () => window.electron?.msp?.launch;

/**
 * Games currently running, keyed by game id: `{ [gameId]: { gameId, startedAt, pid, pending, paused } }`.
 * `pending` = the launch was handed off (steam/xdg-open) and the game process is not visible yet.
 * `paused` = the playtime clock is paused (the game keeps running).
 * Loads the snapshot once and follows `msp:launch:state` broadcasts.
 */
export function useLaunchState() {
  const [running, setRunning] = useState({});

  useEffect(() => {
    let alive = true;
    api()
      ?.state?.()
      .then(list => {
        if (!alive) return;
        const map = {};
        for (const item of list || []) {
          map[item.gameId] = {
            gameId: item.gameId,
            startedAt: item.startedAt,
            pid: item.pid,
            pending: Boolean(item.pending),
            paused: Boolean(item.paused),
          };
        }
        setRunning(map);
      })
      .catch(() => {});
    const unsubscribe = api()?.onState?.(payload => {
      setRunning(prev => {
        const next = { ...prev };
        if (payload.running) {
          next[payload.gameId] = {
            gameId: payload.gameId,
            startedAt: payload.startedAt,
            pid: payload.pid,
            pending: Boolean(payload.pending),
            paused: Boolean(payload.paused),
          };
        } else {
          delete next[payload.gameId];
        }
        return next;
      });
    });
    return () => {
      alive = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, []);

  return running;
}
