# Desktop auto-update

> **Current status: the shipped desktop updater runtime is disabled.**
>
> The shipped desktop app does **not** currently check for or install
> updates:
>
> - In `frontend/src-tauri/tauri.conf.json`, `plugins.updater.active` is
>   `false`. The Tauri updater configuration is inactive, and its configured
>   endpoint is not polled.
> - In `frontend/src/components/Desktop/UpdateChecker.tsx`, `checkForUpdate`
>   is intentionally a no-op
>   (`// Auto-update phone-home removed: never contacts an update server.`).
>   The component currently does not perform a real update check.
>
> The release pipeline still builds, signs, and verifies updater artifacts and
> publishes `latest.json` manifests so the release channels are ready, but
> Phase 1 does not activate the updater or change its endpoint. Activating the
> runtime belongs to Phase 2.

## Intended flow (currently inactive)

When the updater is enabled in a later phase, the intended flow is:

```
on launch / every 30 min
        │
        ▼
GET https://github.com/codeWithNitish01/OpenUltron/releases/download/desktop-latest/latest.json
        │
        ▼
Parse manifest: { "version": "X.Y.Z", "platforms": { ... } }
        │
        ▼
If manifest.version > installed_version:
   download signed updater artifact (.app.tar.gz / .AppImage / .msi / arm64-setup.exe)
   verify against the minisign pubkey baked into the app
   prompt user to install
```

The frontend code lives in
[`frontend/src/components/Desktop/UpdateChecker.tsx`](../frontend/src/components/Desktop/UpdateChecker.tsx);
the Tauri wiring is in
[`frontend/src-tauri/tauri.conf.json`](../frontend/src-tauri/tauri.conf.json)
under `plugins.updater` (currently inactive).

Updater artifacts use Tauri's updater formats rather than the full standalone
installers:

| Platform | Updater artifact |
|---|---|
| macOS | `Dexter_<version>_universal.app.tar.gz` (with `+` normalized to `.` in uploaded names) |
| Linux x86_64 | `Dexter_<version>_amd64.AppImage` |
| Windows x86_64 | `Dexter_<version>_x64_en-US.msi` |
| Windows ARM64 | `Dexter_<version>_arm64-setup.exe` (NSIS) |

The user-facing stable release also ships `.dmg`, `.deb`, `.rpm`, and NSIS
setup installers; the updater manifest points at the signed updater artifacts
listed above.

Windows ARM64 releases use an NSIS `arm64-setup.exe` installer, with a separate
`windows-aarch64` updater entry. Windows x64 keeps its `windows-x86_64` entry.
Release verification requires both entries and their matching signature assets,
so an ARM64 app cannot be offered an x64 package by the release manifest.

## How releases reach the update endpoint

The `Desktop Build & Release` GitHub Action
([`.github/workflows/desktop.yml`](../.github/workflows/desktop.yml))
builds signed binaries plus a `latest.json` manifest with the
`tauri-action` step (`uploadUpdaterJson: true` generates and uploads the
manifest automatically; the action is pinned to commit
`2bdb93444bec41549fade7826d20ae1631b599eb`). Where it publishes depends on
the trigger.

Three release streams exist:

- **`desktop-latest`** (stable update channel): prepared for the stable
  update manifest, but **not polled by the shipped app while the updater
  runtime is disabled**. It is *not* built directly — instead, when a stable
  `desktop-vX.Y.Z` release is published, the `refresh-stable-channel` job
  copies that release's `latest.json` into `desktop-latest`, so the channel
  stays ready for vetted stable builds.
- **`desktop-vX.Y.Z`** (tagged stable): created when someone pushes a
  `desktop-v*` git tag. The user-facing stable release with full
  installers; also the source of truth the stable channel mirrors.
- **`desktop-edge`** (rolling pre-release): rebuilt on every push to
  `main` (via the `autotag` → `desktop.yml` dispatch) and on manual
  `workflow_dispatch`. Carries the most recent CI build for testers.
  The shipped app does **not** poll this stream, so dev builds are never
  installed automatically onto stable users.

This split means security and telemetry-policy fixes reach users on
the next **stable** `desktop-v*` tag — cut one to ship an update.
Edge builds are available for anyone who wants to test `main` ahead of
a stable tag, without risking the stable population.

### Edge version ordering and SemVer build metadata

Edge builds encode the dev build number as SemVer build metadata in the
Tauri version (for example, `1.1.1.dev195` is bundled as `1.1.1+195`).
This keeps the version compatible with the desktop package formats while
leaving the PEP 440 tag unchanged for PyPI.

SemVer ignores build metadata when comparing precedence, so build metadata
such as `1.1.1+195` does **not** increase precedence over `1.1.1` — they
compare equal. Edge versions that differ only by build metadata — such as
`1.1.1+194` and `1.1.1+195` — also compare equal. Automatic updater ordering
between edge builds is therefore not supported, and testers should not rely
on the updater to prompt them from one edge build to a newer edge build.

For the same reason, publishing a stable release with the same base version
users already have (for example `1.1.1` after an edge `1.1.1+195`) cannot be
relied on to trigger an update. A stable release should use a higher base
version, such as `1.1.2`; otherwise users may need to reinstall manually to
move onto the stable release. Stable releases use plain `X.Y.Z` versions,
which follow normal SemVer precedence.

## Signing

Binaries are signed by `tauri-action` using the minisign key pair
referenced via these GitHub Actions secrets:

| Secret | Purpose |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | Private key (PEM-formatted minisign) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Passphrase for the private key |

The matching public key is baked into the app at
`tauri.conf.json:plugins.updater.pubkey`. If you ever need to rotate
the key, replace the public key in the JSON file *and* update both
secrets atomically — mismatched keys cause every update download to
fail signature verification with no recovery path other than a manual
reinstall.

## Disabling the updater locally

For frontend development, set `VITE_OPENJARVIS_NO_UPDATER=1` in your
shell before running `npm run tauri dev`. Vite injects any
`VITE_`-prefixed env var into `import.meta.env`, and the
`UpdateChecker.tsx` component honors it to skip the 30-minute poll.
Because `checkForUpdate` is currently a no-op and the updater runtime is
disabled, this flag currently has no practical effect; it remains available
for when the poll is restored.

```bash
export VITE_OPENJARVIS_NO_UPDATER=1
npm run tauri dev
```

This is purely a dev escape hatch — it has no effect on production
builds (where `import.meta.env.VITE_OPENJARVIS_NO_UPDATER` will be
`undefined` unless you explicitly set it at build time).

## Verifying a release manually

```bash
# Download the configured latest.json manifest and confirm it parses cleanly
curl -fsSL https://github.com/codeWithNitish01/OpenUltron/releases/download/desktop-latest/latest.json | jq .

# Fields:
#   version       — semver string, must match the tag (without leading "v")
#   notes         — release notes string
#   pub_date      — RFC3339 timestamp
#   platforms     — map keyed by "<target>-<arch>" e.g. "darwin-aarch64"
#                   each entry has { signature: "...", url: "..." }
```

A 404 on the manifest URL means the most recent desktop CI run
didn't complete or didn't have signing secrets — check the
`Desktop Build & Release` workflow logs. The configured manifest endpoint is
currently inactive in the shipped runtime and does not affect users while the
updater remains disabled.
