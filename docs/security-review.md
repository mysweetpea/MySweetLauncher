# Security review (Phase 16, 2026-12-20)

Scope: IPC guard, external links, path traversal, archive extraction, credential storage, updater,
input validation. Each line says what is enforced, where, and how it was checked.

## Checklist

| # | Area | Control | Where | Check |
|---|---|---|---|---|
| 1 | **IPC guard** | Every `ipcMain.handle` / `handleOnce` registered after `electron/modules/index.js` is wrapped by `security.installIpcMainGuard(ipcMain)`: the sender must be the main frame of a window registered via `registerTrustedWebContents` **and** its frame origin must be one of the app origins (`localhost/127.0.0.1:5173` dev, `:46870` packaged) **and** its URL an allowed app navigation. Anything else throws `Blocked IPC channel`. | `electron/modules/core/security.js` (`isTrustedIpcSender`, `createTrustedIpcListener`, `installIpcMainGuard`) | `tests/security.test.cjs` (untrusted/sender-less/subframe/other-origin all blocked; trusted passes); `tests/localServerPort.test.cjs` (port ownership: another program on 46870 is never trusted) |
| 2 | **Renderer isolation** | Main window: `contextIsolation: true`, `nodeIntegration: false`, preload exposes only the `msp:*` / vetted legacy channels. External/auth popups and replay windows: `sandbox: true`, `webSecurity: true`, no preload (`ipc-handlers.js` 392–481, `replay.js` 177–186, `window.js` 303–315). | `electron/modules/app/window.js`, `ipc-handlers.js`, `replay.js`, `preload.js` | code review; shell + library e2e smokes run with this configuration |
| 3 | **External links** | `window.open` / navigation: `setWindowOpenHandler` opens only `http(s)` URLs without credentials in the system browser (`isSafeExternalUrl`); auth popups limited to `accounts.google.com`, `*.firebaseapp.com`, `*.googleapis.com` over https with no port/credentials. `will-navigate` / `will-redirect` blocked unless in-app origin. `msp:app:openExternal` accepts `https://` only. | `security.js`, `window.js` 296–330, `library-ipc.js` 177–181 | `tests/security.test.cjs` (javascript:, file:, smb:, data:, creds, port, look-alike domains rejected) |
| 4 | **Path traversal — local server** | `resolvePublicFile(root, url)` decodes once, rejects `\\`, NUL, `:` and any `.`/`..` segment, allowlists only `/index.html`, `/no-image.png`, `/icon.(png|ico)`, `/assets/*`, `/sounds/*`, `/guide/*`, and re-checks the resolved path stays under the build root. Requests also require `Host` = `localhost/127.0.0.1:46870` with matching/null Origin and no `Sec-Fetch-Site: cross-site`. | `electron/modules/core/local-server-security.js` | `tests/security.test.cjs` (9 traversal/allowlist cases), `tests/localServerPort.test.cjs` |
| 5 | **Path traversal — plugins** | Plugin files/registry/downloads resolve through `resolveInside(root, relative)` (rejects absolute/`..` escapes); archive extraction (zip) checks **every entry** through the same helper before writing (zip-slip guard in `extractZip`: "Archive entry points outside the folder"); registry installs verify SHA-256 and per-file containment. | `electron/modules/app/plugin-manifest.js` (`resolveInside`), `plugins.js` (132–240, 356–440) | `tests/plugins.test.cjs`, `tests/officialPlugins.test.cjs` |
| 6 | **Path traversal — game updates (new in Phase 15)** | `game-updates.js` now validates every path from a user-supplied update pack (`_deleted.txt` lines, manifest entries, backup manifest on rollback) with `isSafeRelative` + `safeJoin(root, rel)`; absolute paths, drive letters, backslashes, dot segments and NUL are refused before any file is touched. | `electron/modules/core/game-updates.js` | `tests/game-updates.test.cjs` — "a deletion entry that escapes the install dir is refused" + all existing apply/rollback tests |
| 7 | **Archive extraction** | The launcher does not extract downloads in-process: HTTP archives are handled by external Gopeed (separate process, GPL boundary) and the packaged AscendaraDownloader helper. In-process extraction exists only for plugin zips (guarded, #5). | `electron/modules/downloads/*`, `plugins.js` | code review; downloads e2e smoke |
| 8 | **Credential storage** | Secrets (store logins/tokens) are sealed with Electron `safeStorage` (`ascsafe:v1:` prefix) whenever the keyring backend is not `basic_text`; the legacy obfuscated form is only a fallback when no keyring is available (`isSafeAvailable`), and sealed values are verified by round-trip before being written. Writes are atomic (`writeFileAtomic`, temp + rename) with `0600` permissions. | `electron/modules/core/secret-store.js` (seal/open/writeFileAtomic), `password-store.js` | `tests/secretStorage.test.cjs` |
| 9 | **Updater** | electron-updater only runs in the packaged AppImage (`app.isPackaged && APPIMAGE`, `MSP_DISABLE_UPDATER` off), lazy-required (no dev crash), `autoDownload=false`, `allowPrerelease=false`, no downgrade, feed fixed in `build.publish` (github mysweetpea/MySweetLauncher); while private the app needs `GH_TOKEN` in its env, nothing embedded. Release workflow rejects tags that don't match `package.json` and publishes the three expected assets only. | `electron/modules/core/updater.js`, `.github/workflows/msp-release.yml` | `tests/appUpdateCapability.test.cjs`, `appUpdateSettingsAuthority.test.cjs`, `updateLifecycle.test.cjs`; Phase 13 live 0.1.0 → 0.1.1 evidence |
| 10 | **Input validation** | Library writes validate every field (`readInput`: types, length caps, ISO dates, allowlisted `LOOKUP_TABLES`, integer counts); SQL uses prepared statements with whitelisted table/column fragments only (`lookupId`, `replaceJoin`, `homeRows` literals); download URLs/paths are normalised; theme import accepts only `kind: "theme-export"` whitelisted keys (foreign files rejected — `tests/appearance.test.mjs`). | `electron/modules/core/library.js`, `theme-ipc.js`, `library-ipc.js` | `tests/libraryRepo.test.cjs`, `tests/appearance.test.mjs` |
| 11 | **XSS surface** | No `dangerouslySetInnerHTML` / `innerHTML` in the shell; external strings render as text; links go through `openExternal` / `<a>` handled by the navigation guard. | `src/shell/**` | `grep` clean |

## Accepted risks (documented, not regressions)

- **Main window `webSecurity: false` + `sandbox: false`** — inherited from Ascendara: the window is pinned to
  `http://localhost:46870`, and the renderer talks to the discovery service cross-origin (CORS). The
  navigation guard (#3) + IPC guard (#1) keep foreign pages and untrusted senders out; the renderer has no
  dangerous HTML sink. **Follow-up (Phase 17/18):** move discovery fetches behind IPC and flip
  `webSecurity: true`; re-test images/trailers.
- **Legacy secrets fallback** — when no keyring is present (`basic_text` backend), `secret-store` refuses
  `safeStorage` and falls back to the legacy obfuscation. Documented in the module; not a leak of plaintext
  passwords on disk, but not real encryption either.
- **No CSP header on the local app server** — inline styles are part of the shell's dynamic theming
  (`style={{ width: percent }}` etc.); a strict CSP would need a nonce pass. The local server serves only
  the built bundle.
- **Downloaded archives / game files are untrusted by nature** — the launcher never executes update-pack
  scripts (installer/xdelta packs route to `reinstall`, memo `docs/game-updates.md`); apply is opt-in and
  backed up.

## Not in scope here (Phase 12)

Account sign-in, entitlement, cloud sync and telemetry are not shipped yet; they must be reviewed when
they land (auth flows, token storage, server-side validation).
