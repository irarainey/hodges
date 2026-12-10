# Hodges for Windows

## Install with the Setup EXE

Download only `Hodges-<version>-x64-setup.exe` from the intended [GitHub release](https://github.com/irarainey/hodges/releases) and run it. Setup installs Hodges for your Windows account and adds it to the Start menu. You don't need administrator rights or a certificate import. The installer is unsigned, so Windows may show an unknown-publisher warning and some organizations may block it.

To update, close Hodges and run the newer Setup EXE. Run the **same version** again to choose **Repair** (restore the application files in their existing folder) or **Remove** (open the uninstaller for confirmation). You can also uninstall from **Settings → Apps → Installed apps → Hodges**. Neither option removes the credentials, settings or reviews in your user profile. Silent installs, including WinGet upgrades, do not show the maintenance choices.

## Install the APPX from a release

1. On [GitHub Releases](https://github.com/irarainey/hodges/releases), choose the version you're installing. Download the Windows x64 `.appx` and `Hodges-Local.cer` (the public signing certificate) from that release's **Assets**. Save both files in the same folder.
2. Double-click `Hodges-Local.cer`. On the **General** tab, select **Install Certificate… → Local Machine** and approve the administrator prompt. Choose **Place all certificates in the following store → Browse → Trusted People**, then **OK → Next → Finish**. Use **Trusted People**, not **Trusted Root Certification Authorities**. You only need to do this once per signing certificate on each PC.
3. As the Windows user who will use Hodges, double-click the `.appx` and select **Install**. You don't need administrator rights for this step.

If you prefer PowerShell, open it **as administrator**, change to the folder containing the downloaded certificate, and run:

```powershell
Import-Certificate -FilePath '.\Hodges-Local.cer' -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople'
```

Then open a **non-elevated** PowerShell window in the download folder and install the package using its actual filename:

```powershell
Add-AppxPackage -Path (Read-Host 'Enter the downloaded .appx filename')
```

If you can't install a certificate, use the [Setup EXE](#install-with-the-setup-exe) or the [portable ZIP](#use-the-portable-zip) from the same release instead.

## Use the portable ZIP

Download the Windows x64 `.zip` from [GitHub Releases](https://github.com/irarainey/hodges/releases), extract the whole ZIP and run `Hodges.exe`. You don't need to install the app or import a certificate. Windows may warn about an unfamiliar publisher. Hodges keeps credentials and settings in your Windows user profile, not in the extracted folder. It uses the operating system to protect saved credentials.

## Build the Windows packages

Build the release packages from the repository root on Windows x64 with x64 Bun and Node. Install the [local prerequisites and dependencies](../DEVELOPERGUIDE.md#run-locally) and the Windows 10/11 SDK Signing Tools. For `dist:win`, also install [Inno Setup 6.6 or later in the 6.x series](https://jrsoftware.org/isdl.php) for the light and dark wizard theme. If you installed it outside its default location, set `ISCC_PATH` to the full path of `ISCC.exe`. Both build commands sign the application executable and use the version in the root [`package.json`](../package.json).

| Command            | Output in the repository's top-level `dist` directory                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun run dist:win` | Unsigned `Hodges-<version>-x64-setup.exe`, signed `Hodges-<version>-x64.appx`, portable `Hodges-<version>-x64.zip` and public `Hodges-Local.cer`. |
| `bun run dist:zip` | Portable ZIP and public certificate only; no Inno Setup dependency.                                                                               |

The packages are x64 only. See the [installation guide](guide/install.md) for options on Arm PCs. Building the packages doesn't install the app, trust a certificate or publish a release. Attach the four files from `dist:win` to the matching GitHub release.

The packages keep the native Copilot runtime outside the app archive. They include US and UK English for Electron's built-in UI and leave out unused SDK search tools and automation plugins, dependency type declarations, source maps and Zod's development sources. Local debug builds can still include source maps.

The Windows executable and its windows use the same multi-size `icon.ico`. The Setup wizard uses transparent Hodges artwork on the welcome and finish pages and in the page header; its Polar theme follows the Windows light or dark setting. The APPX ships opaque, DPI-scaled installer and Start tiles, plus transparent taskbar and app-list icons for light and dark surfaces. If you change [`images/logo-1000.png`](../images/logo-1000.png), regenerate the Windows artwork with Python and Pillow from the repository root:

```powershell
python packages\desktop\scripts\build-windows-art.py
```

Commit the regenerated `packages/desktop/resources` files with the logo. Normal builds use those files and don't require Python.

The [signing script](../packages/desktop/scripts/local-signing.ps1) reuses a valid matching self-issued code-signing certificate with a private key in `Cert:\CurrentUser\My`. If none exists, it creates one with a non-exportable key. Only the public certificate is copied to `dist`. A build on a different machine may have the same publisher name but a different certificate. Before trusting your own build, verify the exported certificate's thumbprint against the build machine's certificate, then follow the [APPX installation steps](#install-the-appx-from-a-release).

## Publish the installer to WinGet

`bun run dist:win` also writes the `irarainey.Hodges` manifests to `dist\winget\<version>`. They tell WinGet to install the Setup EXE silently for the current user and verify its SHA-256 hash. The APPX and certificate aren't used by WinGet.

1. Upload the **same Setup EXE** to the public GitHub release. The generated `InstallerUrl` assumes the tag is the version number. If the tag has a `v` prefix, update that URL in the `.installer.yaml` file to match the release asset.
2. From the repository root, run `winget validate --manifest "dist\winget\<version>"`, replacing `<version>` with the release version. On a clean Windows test account with local manifests enabled, use `winget install --manifest "dist\winget\<version>" --silent` to test the published download.
3. Submit the validated directory with [`wingetcreate submit "dist\winget\<version>"`](https://github.com/microsoft/winget-create/blob/main/doc/submit.md). Once the submission is accepted and indexed in the community catalog, users can run `winget install --id irarainey.Hodges --exact --source winget`.
