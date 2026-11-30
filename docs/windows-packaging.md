# Hodges for Windows

## Install the APPX from a release

1. Download the [Windows x64 APPX](https://github.com/irarainey/hodges/releases/download/1.0.0/Hodges-1.0.0-x64.appx) and [Hodges-Local.cer](https://github.com/irarainey/hodges/releases/download/1.0.0/Hodges-Local.cer) (the public signing certificate) from the [Hodges 1.0.0 release](https://github.com/irarainey/hodges/releases/tag/1.0.0). Save both files in the same folder.
2. Double-click `Hodges-Local.cer`. On the **General** tab, select **Install Certificate… → Local Machine** and approve the administrator prompt. Choose **Place all certificates in the following store → Browse → Trusted People**, then **OK → Next → Finish**. Use **Trusted People**, not **Trusted Root Certification Authorities**. You only need to do this once per signing certificate on each PC.
3. As the Windows user who will use Hodges, double-click the `.appx` and select **Install**. You don't need administrator rights for this step.

If you prefer PowerShell, open it **as administrator**, change to the folder containing the downloaded certificate, and run:

```powershell
Import-Certificate -FilePath '.\Hodges-Local.cer' -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople'
```

Then open a **non-elevated** PowerShell window in the download folder and install the package using its actual filename:

```powershell
Add-AppxPackage -Path '.\Hodges-1.0.0-x64.appx'
```

If you can't install a certificate, use the [portable ZIP](#use-the-portable-zip) from the same release instead.

## Build the Windows packages

Build from the repository root on Windows x64 or ARM64, matching the target architecture. The Windows app, APPX and portable ZIP use the version in the root [`package.json`](../package.json), just like the Docker image. Install the [local prerequisites and dependencies](../DEVELOPERGUIDE.md#run-locally). For a locally signed build, install the Windows 10/11 SDK Signing Tools.

| Command            | Output in the repository's top-level `dist` directory                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `bun run dist:win` | Signed `Hodges-<version>-<arch>.appx`, portable `Hodges-<version>-<arch>.zip` and public `Hodges-Local.cer`. |
| `bun run dist:zip` | Portable ZIP with the locally signed executable.                                                             |

All formats ship the native Copilot runtime outside the app archive. The build does not install the app, trust a certificate or publish a release.

The Windows executable and its windows use the same multi-size `icon.ico`. The APPX ships opaque, DPI-scaled installer and Start tiles, plus transparent taskbar and app-list icons for light and dark surfaces. If you change [`images/logo-1000.png`](../images/logo-1000.png), regenerate the Windows artwork with Python and Pillow from the repository root:

```powershell
python packages\desktop\scripts\build-windows-art.py
```

Commit the regenerated `packages/desktop/resources` files with the logo. Normal builds use those files and don't require Python.

The build reuses or creates a non-exportable code-signing key in `Cert:\CurrentUser\My`. Only the public certificate is exported. To install your own build, follow the [APPX installation steps](#install-the-appx-from-a-release) using the files in `dist` and verify the thumbprint against the build machine's certificate.

## Use the portable ZIP

Download the [Hodges 1.0.0 portable ZIP for Windows x64](https://github.com/irarainey/hodges/releases/download/1.0.0/Hodges-1.0.0-x64.zip), extract the entire ZIP and run `Hodges.exe`. No package installation or certificate import is needed. Windows may warn about an unfamiliar publisher. Desktop credentials and settings use the user's profile, not the extracted folder. Credentials are protected by Electron's OS-backed `safeStorage`.
