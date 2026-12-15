# Hodges for Windows

## Install with the Setup EXE

Download `Hodges-<version>-x64-setup.exe` from the intended [GitHub release](https://github.com/irarainey/hodges/releases). Open it as your normal Windows user. It adds Hodges to your Start menu. Setup won't run as administrator, even for a silent install or repair. The installer is unsigned, so Windows may warn about an unknown publisher and some organisations may block it.

**Upgrading from 1.x:** Uninstall the 1.x APPX or Setup installation first. The 2.x installer can't import those repository connections. Follow the [installation guide](guide/install.md) to start with a new profile.

If you already installed Hodges 2.x using the Setup EXE, close Hodges and run the newer Setup EXE to update. Run the **same version** again to choose **Repair** (restore the application files in their existing folder) or **Remove** (open the uninstaller for confirmation). You can also uninstall from **Settings → Apps → Installed apps → Hodges**. Neither option removes the credentials, settings or reviews in your user profile. Silent installs do not show the maintenance choices.

## Use the portable ZIP

Download `Hodges-<version>-x64.zip` from [GitHub Releases](https://github.com/irarainey/hodges/releases), extract the whole ZIP to a folder and open `bin\launcher.exe`. Keep `bin` and `Resources` together. The app runs from that folder and requires the [WebView2 Runtime](guide/install.md).

The ZIP is portable, but your profile isn't stored beside it. Both Windows packages use `%LOCALAPPDATA%\HodgesElectrobun` for connections and saved reviews. Opening Hodges again brings the existing window to the front, even if it's minimised. To switch builds, close Hodges first. To update a ZIP installation, extract the new ZIP to a fresh folder and run its launcher.

## Build the Windows packages

Build from the repository root on Windows x64 with the [local prerequisites](../DEVELOPERGUIDE.md#run-locally) and the Windows 10/11 SDK Signing Tools. For `dist:win`, also install [Inno Setup 6.6 or later in the 6.x series](https://jrsoftware.org/isdl.php). If you installed it outside its default location, set `ISCC_PATH` to the full path of `ISCC.exe`. Both commands use the version in the root [`package.json`](../package.json).

| Command            | Release files in the repository's top-level `dist` directory                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| `bun run dist:win` | Portable `Hodges-<version>-x64.zip` and unsigned `Hodges-<version>-x64-setup.exe`. |
| `bun run dist:zip` | Portable ZIP only; no Inno Setup dependency.                                       |

`dist:win` prints the full path of each finished file. The ZIP is available in `dist` before Inno Setup starts; if the installer step fails, the ZIP remains there.

The packages are x64 only. See the [installation guide](guide/install.md) for options on Arm PCs. Building the packages doesn't install the app or publish a release. Attach the ZIP and Setup EXE from `dist:win` to the matching GitHub release.

The packages include the Electrobun launcher, Bun, the shared UI and the matching native Copilot runtime. They don't bundle Electron or Chromium. Setup and the ZIP contain the same application.

The Windows executable and its windows use the same multi-size `icon.ico`. The Setup wizard uses transparent Hodges artwork on the welcome and finish pages and in the page header; its Polar theme follows the Windows light or dark setting. If you change [`images/logo-1000.png`](../images/logo-1000.png), regenerate the Windows artwork with Python and Pillow from the repository root:

```powershell
python packages\desktop\scripts\build-windows-art.py
```

Commit the regenerated `packages/desktop/resources` files with the logo. Normal builds use those files and don't require Python.

The build signs `bin\launcher.exe` and `bin\bun.exe`, not the Setup EXE or the ZIP itself. The [signing script](../packages/desktop/scripts/local-signing.ps1) uses a matching self-issued certificate in `Cert:\CurrentUser\My`, or creates one with a non-exportable private key.
