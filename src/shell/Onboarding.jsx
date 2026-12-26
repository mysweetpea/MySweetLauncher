import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSetting } from "./useSetting.js";
import { THEMES } from "./theme.mjs";
import {
  GAME_LAUNCHERS,
  LAUNCHERS_SETTING_KEY,
  normalizeLaunchers,
  suggestedLaunchers,
  syncGameLaunchers,
} from "./launchers.mjs";
import { StoreLogo } from "./wizardIcons.jsx";

/**
 * First-run onboarding (VG-10): a short welcome wizard — what the launcher is,
 * where to import your library, pick a look. Skippable; shown once
 * (mspOnboardingDone) unless the env guard MSP_DISABLE_ONBOARDING is set (e2e).
 */
const LAUNCHER_STEP = 2; // Welcome · Bring your library · Game launchers · Pick a look · You're set

export default function Onboarding({ onDone }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [theme, setTheme] = useSetting("mspTheme", "obsidian");
  const [storedLaunchers, setStoredLaunchers] = useSetting(LAUNCHERS_SETTING_KEY, null);
  const [launchers, setLaunchers] = useState(() => suggestedLaunchers());
  const [launcherTouched, setLauncherTouched] = useState(false);
  const nextRef = useRef(null);

  // Settings load asynchronously: adopt an existing launcher choice unless the user already toggled
  useEffect(() => {
    if (!launcherTouched && storedLaunchers && typeof storedLaunchers === "object") {
      setLaunchers(normalizeLaunchers(storedLaunchers));
    }
  }, [storedLaunchers, launcherTouched]);

  useEffect(() => {
    nextRef.current && nextRef.current.focus();
  }, [step]);

  useEffect(() => {
    const onKey = event => {
      if (event.key === "Escape") onDone?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  const finish = (goLibrary = false, saveLaunchers = true) => {
    if (saveLaunchers && step >= LAUNCHER_STEP) {
      const next = normalizeLaunchers(launchers);
      setStoredLaunchers(next);
      syncGameLaunchers(next);
    }
    onDone?.();
    if (goLibrary) navigate("/library");
  };

  const steps = [
    {
      title: "Welcome to MySweetLauncher",
      body: (
        <>
          <p className="page-lede">
            Your library, your emulators, your downloads and your achievements — one place, no account needed.
          </p>
          <p className="muted-text">
            This takes about a minute. Everything is stored on this computer.
          </p>
        </>
      ),
    },
    {
      title: "Bring your library",
      body: (
        <>
          <p className="page-lede">
            Import from a Playnite backup, Steam, Heroic (Epic/GOG), Lutris, ROM folders — or add games by hand.
          </p>
          <p className="muted-text">
            Everything is optional and re-runnable: the import buttons live under Library → Import.
          </p>
        </>
      ),
    },
    {
      title: "Game launchers",
      body: (
        <>
          <p className="page-lede">
            Pick the official launchers to import games from. Change this anytime in Settings.
          </p>
          <div className="onboarding-launchers" data-testid="onboarding-launchers">
            {GAME_LAUNCHERS.map(item => {
              const on = Boolean(launchers[item.id]);
              return (
                <button
                  key={item.id}
                  type="button"
                  role="switch"
                  aria-checked={on}
                  className={"onboarding-launcher" + (on ? " on" : "")}
                  data-testid={`onboarding-launcher-${item.id}`}
                  onClick={() => {
                    setLauncherTouched(true);
                    setLaunchers(prev => ({ ...prev, [item.id]: !prev[item.id] }));
                  }}
                >
                  <span className="onboarding-launcher-logo" aria-hidden="true">
                    <StoreLogo id={item.id} size={22} />
                  </span>
                  <span className="onboarding-launcher-text">
                    <b>{item.name}</b>
                    <em>{item.hint}</em>
                  </span>
                  <span className="onboarding-switch" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </>
      ),
    },
    {
      title: "Pick a look",
      body: (
        <div className="onboarding-themes" data-testid="onboarding-themes">
          {THEMES.map(item => (
            <button
              key={item.id}
              type="button"
              className={"theme-card" + (theme === item.id ? " active" : "")}
              data-testid={`onboarding-theme-${item.id}`}
              aria-pressed={theme === item.id}
              onClick={() => setTheme(item.id)}
            >
              <span className="theme-swatch" aria-hidden="true">
                {item.swatch.map(color => (
                  <span key={color} className="theme-swatch-dot" style={{ background: color }} />
                ))}
              </span>
              <span className="theme-card-body">
                <span className="theme-card-name">{item.name}</span>
              </span>
            </button>
          ))}
        </div>
      ),
    },
    {
      title: "You're set",
      body: (
        <>
          <p className="page-lede">That's it. A few things you can do next:</p>
          <ul className="onboarding-list">
            <li>Library → Add game, or Import from your Playnite backup</li>
            <li>Discover to look up prices and metadata for any game</li>
            <li>Downloads for DRM-free installs from your own links</li>
            <li>Settings → General to fine-tune themes, colours, density and motion anytime</li>
          </ul>
        </>
      ),
    },
  ];
  const current = steps[step];
  const last = step === steps.length - 1;

  return (
    <div className="onboarding-backdrop" data-testid="onboarding" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <div className="onboarding-card">
        <div className="onboarding-progress" aria-hidden="true">
          {steps.map((_, i) => (
            <span key={i} className={"onboarding-dot" + (i === step ? " active" : "")} />
          ))}
        </div>
        <h1 id="onboarding-title" className="onboarding-title">
          {current.title}
        </h1>
        <div className="onboarding-body" data-testid={`onboarding-step-${step}`}>
          {current.body}
        </div>
        <div className="onboarding-actions">
          <button type="button" className="btn" data-testid="onboarding-skip" onClick={() => finish(false, false)}>
            Skip
          </button>
          <span className="onboarding-spacer" />
          {step === 1 && (
            <button type="button" className="btn" data-testid="onboarding-import" onClick={() => finish(true, false)}>
              Go to Library
            </button>
          )}
          {last ? (
            <button type="button" className="btn btn-primary" data-testid="onboarding-finish" ref={nextRef} onClick={() => finish(true)}>
              Finish
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              data-testid="onboarding-next"
              ref={nextRef}
              onClick={() => setStep(step + 1)}
            >
              {step === 0 ? "Get started" : "Next"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
