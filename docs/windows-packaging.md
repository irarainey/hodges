# Hodges for Windows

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

If you can't install a certificate, use the [portable ZIP](#use-the-portable-zip) from the same release instead.

## Build the Windows packages

Build the release packages from the repository root on Windows x64 with x64 Bun and Node. Install the [local prerequisites and dependencies](../DEVELOPERGUIDE.md#run-locally) and the Windows 10/11 SDK Signing Tools. Both build commands sign the executable and use the version in the root [`package.json`](../package.json).

| Command            | Output in the repository's top-level `dist` directory                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `bun run dist:win` | Signed `Hodges-<version>-<arch>.appx`, portable `Hodges-<version>-<arch>.zip` and public `Hodges-Local.cer`. |
| `bun run dist:zip` | Portable ZIP and public certificate; no APPX.                                                                |

Both formats ship the native Copilot runtime outside the app archive. They keep US and UK English for Electron's built-in UI and omit dependency type declarations, source maps and Zod's development sources. The local debug build can still include source maps. The build does not install the app, trust a certificate or publish a release.

Hodges releases only Windows x64 packages. They omit the SDK's unused search tools and automation plugins. On an Arm PC, the same x64 Electron and SDK binaries rely on [Windows 11 x64 emulation](https://learn.microsoft.com/en-us/windows/arm/apps-on-arm-x86-emulation); Windows 10 on Arm does not support x64 emulation.

The Windows executable and its windows use the same multi-size `icon.ico`. The APPX ships opaque, DPI-scaled installer and Start tiles, plus transparent taskbar and app-list icons for light and dark surfaces. If you change [`images/logo-1000.png`](../images/logo-1000.png), regenerate the Windows artwork with Python and Pillow from the repository root:

```powershell
python packages\desktop\scripts\build-windows-art.py
```

Commit the regenerated `packages/desktop/resources` files with the logo. Normal builds use those files and don't require Python.

The [signing script](../packages/desktop/scripts/local-signing.ps1) reuses a valid matching self-issued code-signing certificate with a private key in `Cert:\CurrentUser\My`. If none exists, it creates one with a non-exportable key. Only the public certificate is copied to `dist`. A build on a different machine may have the same publisher name but a different certificate. Before trusting your own build, verify the exported certificate's thumbprint against the build machine's certificate, then follow the [APPX installation steps](#install-the-appx-from-a-release).

## Use the portable ZIP

Download the Windows x64 `.zip` for the version you want from [GitHub Releases](https://github.com/irarainey/hodges/releases), extract the entire ZIP and run `Hodges.exe`. No package installation or certificate import is needed. Windows may warn about an unfamiliar publisher. Desktop credentials and settings use the user's profile, not the extracted folder. Credentials are protected by Electron's OS-backed `safeStorage`.
