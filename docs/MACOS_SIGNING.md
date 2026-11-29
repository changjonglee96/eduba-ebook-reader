# macOS signing and distribution

## Current build: ad-hoc, not notarized

Run `npm run dmg` on an Apple Silicon Mac. This builds version 2.0.6 and produces
`release/Eduba-Reader-2.0.6-arm64-adhoc.dmg`. No Apple certificate/account is required.
The app and nested code have valid **ad-hoc signatures**. This is not a Developer ID
release, is not notarized, and does not promise Gatekeeper acceptance after downloading.
Do not describe it as Apple-approved. Never disable Gatekeeper globally for users.

The existing installed app is not patched in place. Install the newly built app normally.
The Library user-data path/app identifier are unchanged. macOS permissions (especially
Full Disk Access for Apple Books) may need to be re-granted after a signed rebuild.

### Root cause and signing order

The old build skipped signing when no Developer ID certificate was found. Its renamed
Electron executable retained only a linker-generated signature: `Identifier=Electron`,
`Info.plist=not bound`, `Sealed Resources=none`, with no `_CodeSignature/CodeResources`.
The result failed `codesign --verify --deep --strict` with
`code has no resources but signature indicates they must be present`.

The installed electron-builder **25.1.8** does not implement newer versions' built-in
`identity: "-"` handling. `mac.sign` calls `scripts/sign-macos.cjs`, which uses pinned
`@electron/osx-sign` **1.3.1** to replace old signatures from the deepest Mach-O/bundle
outward and seal the final app after packaging. No resources are modified after signing.
`--deep` is used for verification, not as a substitute for signing nested objects.

Hardened runtime is enabled. Main/helper entitlements grant V8 JIT and library loading
without a Team ID (`allow-jit`, `disable-library-validation`). Chromium's renderer
sandbox remains enabled in application code; no App Sandbox/MAS entitlement is added.
No timestamp server is used for ad-hoc signatures (`timestamp: 'none'`).
The osx-sign 1.3.1 `strictVerify: true` bug generates invalid `--strict=true`; leaving
that option undefined emits `--strict`, and the hook additionally runs the exact
`codesign --verify --deep --strict --verbose=2` command.

### Validation

`npm run dmg` automatically verifies the DMG checksum, mounts it read-only, copies the
app out with `ditto`, checks every nested bundle/Mach-O and the final app signature,
checks zero bundled corpus SQLite files, and launches the extracted signed executable
with an isolated test Library. It verifies Library → Markdown Reader while retaining
hardened runtime and sandboxing. No production Library is used. Mount/temp files are
cleaned up. `npm run verify:dmg -- --smoke` repeats this check; pass a DMG path to inspect
another artifact. `EDUBA_KEEP_VERIFIED_APP=1` optionally retains the verified copy under
`release/verified-dmg/` for diagnostics.

Existing packaged-ASAR integration smoke also covers preload, Markdown TOC/edit/save,
PDF export and live localization: `./node_modules/.bin/electron tests/packageSmoke.electron.cjs`.
This ASAR smoke runs through the development Electron host; the separate native smoke
is required to test the signed executable/framework/helper launch path.

## Future Developer ID + notarization

After obtaining a Developer ID Application certificate, install/import it into a keychain
(or use electron-builder's CSC_LINK/CSC_KEY_PASSWORD certificate inputs). Set
`EDUBA_DEVELOPER_ID_IDENTITY` to its full name, e.g.
`Developer ID Application: Your Name (TEAMID)`.

Provide one supported notarization credential method outside the repository:

- `APPLE_KEYCHAIN_PROFILE` (optional `APPLE_KEYCHAIN`) for a notarytool credentials profile.
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
- `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`.

Then run `npm run dmg:developer-id`. `electron-builder.developer-id.cjs` retains the
existing app/file-association/settings configuration, requires certificate and credentials,
uses the Developer ID signer, enables notarization and secure timestamps, and outputs
`Eduba-Reader-2.0.6-arm64.dmg` without the ad-hoc label. Verification additionally requires
Developer ID signatures on all nested code and `xcrun stapler validate` on the extracted app.
Builder 25 notarizes/staples the app; the DMG is the delivery container.

The certified path is configured but **not exercised** on this Mac (no certificate).
Before a real certified release, verify notarization logs/tickets and Gatekeeper on a
quarantined downloaded artifact (`spctl --assess --type execute --verbose=4`) and another
Mac. Do not claim notarized status merely because the signing command succeeded.

Official references:
- [Electron signing guide](https://www.electronjs.org/docs/latest/tutorial/code-signing)
- [electron-builder signing guide](https://www.electron.build/docs/features/code-signing/code-signing-mac/)

The installed builder's local code/schema is authoritative for option placement; newer
online docs move signing options under `mac.sign`, unlike version 25's custom hook.
