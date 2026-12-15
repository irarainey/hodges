# Hodges for Windows

## Install with the Setup EXE

Download `Hodges-<version>-x64-setup.exe` from the intended [GitHub release](https://github.com/irarainey/hodges/releases). Open it as your normal Windows user. Setup won't run as administrator, even for a silent install or repair. The installer is unsigned, so Windows may warn about an unknown publisher and some organisations may block it.

Setup adds **Hodges** and **Uninstall Hodges** to the **Hodges** folder in your Start menu. **Create a desktop shortcut** is off by default. Setup remembers your choice on updates. On a first install, leave **Launch Hodges** checked to open the app when you select **Finish**. Updates, repairs and silent installs don't launch Hodges.

Setup checks for the [WebView2 Runtime](guide/install.md) before installing or repairing Hodges. If it's missing, choose **Yes** to run Microsoft's Evergreen installer. It needs internet access. Setup checks again before continuing. For a silent deployment, install WebView2 first: silent Setup stops if it's missing. You can remove Hodges without WebView2.

**Upgrading from 1.x:** Uninstall the 1.x APPX or Setup installation first. The 2.x installer can't import those repository connections. Follow the [installation guide](guide/install.md) to start with a new profile.

If you already installed Hodges 2.x using the Setup EXE, close Hodges and run the newer Setup EXE to update. Run the **same version** again to choose **Repair** (restore the application files in their existing folder) or **Remove** (open the uninstaller for confirmation). You can also uninstall from **Settings → Apps → Installed apps → Hodges**. Neither option removes the credentials, settings or reviews in your user profile. Silent installs do not show the maintenance choices.

## Use the portable ZIP

1. Download `Hodges-<version>-x64.zip` from [GitHub Releases](https://github.com/irarainey/hodges/releases).
2. In File Explorer, right-click the ZIP and choose **Extract All**. Use a new folder each time you update.
3. Open the extracted folder and double-click **hodges.exe**. If Windows hides file extensions, look for **hodges** with the Hodges icon and the type **Application**.

Keep `hodges.exe`, `bin` and `Resources` together. To move Hodges, move the whole folder. If you want a desktop shortcut, create one to `hodges.exe` rather than moving the executable. You don't need to open anything inside `bin` or install Bun.

If the launcher can't find [WebView2](guide/install.md), it offers to open Microsoft's download page. The ZIP doesn't install it for you. Install the Evergreen Runtime, then open `hodges.exe` again.

**Updating or switching builds:** Close Hodges before opening the new copy. Otherwise, opening Hodges again brings the existing window to the front, even if it's minimised. If you made a shortcut, point it to the new copy.

**What travels with the ZIP?** Only the application. Both Windows packages keep your connections, settings and saved reviews in `%LOCALAPPDATA%\HodgesElectrobun` for your Windows account. Deleting an old extracted folder doesn't delete your profile, and copying the folder to another PC doesn't transfer it.

## Build the Windows packages

Build from the repository root on Windows x64 with the [local prerequisites](../DEVELOPERGUIDE.md#run-locally) and the Windows 10/11 SDK Signing Tools. Both commands build the ZIP and use the .NET Framework C# compiler included with Windows (`%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe`). For `dist:win`, also install [Inno Setup 6.6 or later in the 6.x series](https://jrsoftware.org/isdl.php). If you installed it outside its default location, set `ISCC_PATH` to the full path of `ISCC.exe`. Both commands use the version in the root [`package.json`](../package.json).

| Command            | Release files in the repository's top-level `dist` directory                       |
| ------------------ | ---------------------------------------------------------------------------------- |
| `bun run dist:win` | Portable `Hodges-<version>-x64.zip` and unsigned `Hodges-<version>-x64-setup.exe`. |
| `bun run dist:zip` | Portable ZIP only; no Inno Setup dependency.                                       |

`dist:win` prints the full path of each finished file. After publishing the ZIP to `dist`, it downloads Microsoft's [Evergreen bootstrapper](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution) and verifies its Microsoft signature before including it in Setup. This step needs internet access. If it fails, the ZIP remains available. `dist:zip` doesn't download or bundle the bootstrapper.

The packages are x64 only. See the [installation guide](guide/install.md) for options on Arm PCs. Building the packages doesn't install the app or publish a release. Attach the ZIP and Setup EXE from `dist:win` to the matching GitHub release.

The packages include Bun, the shared UI and the matching native Copilot runtime. They don't bundle Electron or Chromium. Setup uses Electrobun's `bin\launcher.exe`. The ZIP's [root launcher](../packages/desktop/scripts/portable-launcher.cs) starts `bin\bun.exe` with the same `Resources\main.js` entry point. It sets `bin` as the working directory because Electrobun looks for `Resources` one level above it.

The Windows executable and its windows use the same multi-size `icon.ico`. The Setup wizard uses transparent Hodges artwork on the welcome and finish pages and in the page header; its Polar theme follows the Windows light or dark setting. If you change [`images/logo-1000.png`](../images/logo-1000.png), regenerate the Windows artwork with Python and Pillow from the repository root:

```powershell
python packages\desktop\scripts\build-windows-art.py
```

Commit the regenerated `packages/desktop/resources` files with the logo. Normal builds use those files and don't require Python.

The build signs the launcher (`hodges.exe` in the ZIP, `bin\launcher.exe` in Setup) and `bin\bun.exe`, not the Setup EXE or the ZIP itself. Only the launcher carries the Hodges icon in the ZIP. The [signing script](../packages/desktop/scripts/local-signing.ps1) uses a matching self-issued certificate in `Cert:\CurrentUser\My`, or creates one with a non-exportable private key.
