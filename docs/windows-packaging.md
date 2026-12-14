# Hodges for Windows

## Install with the Setup EXE

Download only `Hodges-<version>-x64-setup.exe` from the intended [GitHub release](https://github.com/irarainey/hodges/releases) and open it normally. Setup installs Hodges for your Windows account and adds it to the Start menu. No certificate import is needed. Setup refuses to run with administrator rights, including from an elevated terminal, so it never installs, repairs or launches the per-user uninstaller with those rights. Silent installs have the same restriction. The installer is unsigned, so Windows may show an unknown-publisher warning and some organizations may block it.

**Switching from the Hodges 1.x APPX?** The Inno Setup installer can't transfer or import your existing repository connections. After installation, [connect your repositories again](guide/repository-access.md).

If you already installed Hodges using the Setup EXE, close Hodges and run the newer Setup EXE to update. Run the **same version** again to choose **Repair** (restore the application files in their existing folder) or **Remove** (open the uninstaller for confirmation). You can also uninstall from **Settings → Apps → Installed apps → Hodges**. Neither option removes the credentials, settings or reviews in your user profile. Silent installs do not show the maintenance choices.

## Use the portable ZIP

Download the Windows x64 `.zip` from [GitHub Releases](https://github.com/irarainey/hodges/releases), extract the whole ZIP and run `Hodges.exe`. You don't need to install the app or import a certificate. Windows may warn about an unfamiliar publisher. Hodges keeps credentials and settings in your Windows user profile, not in the extracted folder. It uses the operating system to protect saved credentials.

## Build the Windows packages

Build the release packages from the repository root on Windows x64 with x64 Bun and Node. Install the [local prerequisites and dependencies](../DEVELOPERGUIDE.md#run-locally) and the Windows 10/11 SDK Signing Tools. For `dist:win`, also install [Inno Setup 6.6 or later in the 6.x series](https://jrsoftware.org/isdl.php) for the light and dark wizard theme. If you installed it outside its default location, set `ISCC_PATH` to the full path of `ISCC.exe`. Both build commands sign the application executable and use the version in the root [`package.json`](../package.json).

| Command            | Release files in the repository's top-level `dist` directory                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| `bun run dist:win` | Portable `Hodges-<version>-x64.zip` and unsigned `Hodges-<version>-x64-setup.exe`. |
| `bun run dist:zip` | Portable ZIP only; no Inno Setup dependency.                                       |

The packages are x64 only. See the [installation guide](guide/install.md) for options on Arm PCs. Building the packages doesn't install the app, trust a certificate or publish a release. Attach the ZIP and Setup EXE from `dist:win` to the matching GitHub release.

The packages keep the native Copilot runtime outside the app archive. They include US and UK English for Electron's built-in UI and leave out unused SDK search tools and automation plugins, dependency type declarations, source maps and Zod's development sources. Local debug builds can still include source maps.

The Windows executable and its windows use the same multi-size `icon.ico`. The Setup wizard uses transparent Hodges artwork on the welcome and finish pages and in the page header; its Polar theme follows the Windows light or dark setting. If you change [`images/logo-1000.png`](../images/logo-1000.png), regenerate the Windows artwork with Python and Pillow from the repository root:

```powershell
python packages\desktop\scripts\build-windows-art.py
```

Commit the regenerated `packages/desktop/resources` files with the logo. Normal builds use those files and don't require Python.

The [signing script](../packages/desktop/scripts/local-signing.ps1) reuses a valid matching self-issued code-signing certificate with a private key in `Cert:\CurrentUser\My`. If none exists, it creates one with a non-exportable key. Neither download requires a separate certificate.
