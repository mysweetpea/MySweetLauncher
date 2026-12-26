# Release checklist

How a MySweetLauncher release is cut. Follow it top to bottom.

## Before tagging

1. `package.json` `version` is the version you are about to release (`x.y.z`).
2. `CHANGELOG.md` has a section for `x.y.z` (date + what changed).
3. `yarn test` passes (unit) and, for a feature release, `yarn test:e2e` passes locally or in CI.
4. `yarn build` passes.
5. Commit everything on `main` and push; wait for the `MySweetLauncher CI` check job to be green.

## Tag and publish

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

The `MySweetLauncher Release` workflow (`.github/workflows/msp-release.yml`) then:
- fails fast if the tag does not match `package.json` `version`;
- runs unit tests + renderer build;
- runs `electron-builder --linux --publish never` → `dist/MySweetLauncher-X.Y.Z.AppImage`,
  `dist/mysweetlauncher_X.Y.Z_amd64.deb`, `dist/latest-linux.yml`;
- verifies both artifacts + `latest-linux.yml` version;
- creates the GitHub release for the tag with generated notes and uploads the two artifacts plus
  `latest-linux.yml` (electron-updater's feed file).

## Verify the release (do this once per release)

1. Wait for the workflow to finish green; open the release page and confirm the three assets.
2. Download `MySweetLauncher-X.Y.Z.AppImage`, `chmod +x`, run it, and check Settings → This install
   shows `X.Y.Z`.
3. Auto-update check: keep the *previous* version installed, open Settings → App updates → Check for
   updates. It must report the new version, download, and restart into it
   (Settings → This install then shows the new version).
4. `.deb`: install `mysweetlauncher_X.Y.Z_amd64.deb` and confirm the `mysweetlauncher` launcher exists.
   (.deb installs do not self-update — reinstall the package for a new version.)

## Repository visibility / private releases

While the repository is private the packaged app needs `GH_TOKEN` in its environment to reach the
GitHub releases API (`build.publish.private: true` → electron-updater's PrivateGitHubProvider reads
`GH_TOKEN`/`GITHUB_TOKEN`). Once the repo is public: set `build.publish.private` to `false`, rebuild,
and token-free installs update themselves.

## Rollback

- Releases are immutable snapshots: to roll back, download the previous `AppImage` from its release
  page and replace the installed file (electron-updater never downgrades; a manual replace is the
  rollback). `.deb`: `sudo apt install ./mysweetlauncher_<old>_amd64.deb` (or `--allow-downgrades`).
- Do not delete old `latest-linux.yml` files: each release keeps its own assets; the updater only
  reads the newest non-draft, non-prerelease release.
- If a release is broken, mark it as a pre-release on GitHub (so the updater skips it), fix, and bump
  the patch version.

## Files involved

- `electron/modules/core/updater.js` — electron-updater wiring, IPC `msp:updater:*`, start-up check.
- `src/shell/Updates.jsx` — Settings → App updates card.
- `.github/workflows/msp-release.yml` — tag → artifacts → release.
- `package.json` `build` — appId, productName, linux targets (AppImage + deb), publish config, icons.
