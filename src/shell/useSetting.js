import { useCallback, useEffect, useState } from "react";

/**
 * Read/write one flat key in the main-process settings store
 * (`ascendarasettings.json`, via the existing settings IPC).
 * Stays in sync with `settings-updated` broadcasts.
 *
 * Returns `[value, setValue, loaded]` — `loaded` flips once the first
 * `getSettings()` read settles, for callers (start-page redirect) that must not
 * act on the fallback value before the stored one arrives.
 */
export function useSetting(key, fallback) {
  const [value, setValue] = useState(fallback);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    const request = window.electron?.getSettings?.();
    if (request && typeof request.then === "function") {
      request
        .then(settings => {
          if (alive && settings && key in settings) setValue(settings[key]);
        })
        .catch(() => {})
        .finally(() => {
          if (alive) setLoaded(true);
        });
    } else {
      setLoaded(true);
    }
    const unsubscribe = window.electron?.onSettingsChanged?.((_event, settings) => {
      if (settings && key in settings) setValue(settings[key]);
    });
    return () => {
      alive = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, [key]);

  const update = useCallback(
    next => {
      setValue(next);
      window.electron?.updateSetting?.(key, next).catch(() => {});
    },
    [key]
  );

  return [value, update, loaded];
}
