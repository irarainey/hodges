# Windows packaging

Build from the repository root on Windows x64 or ARM64, matching the target architecture. Install the [local prerequisites and dependencies](../README.md#run-locally). For a locally signed build, install the Windows 10/11 SDK Signing Tools.

| Command            | Output in `packages/desktop/release`                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------ |
| `bun run dist:win` | Signed `Hodges-<version>-<arch>.appx`, portable `Hodges-<version>-<arch>.zip` and public `Hodges-Local.cer`. |
| `bun run dist:zip` | Portable ZIP with the locally signed executable.                                                             |

All formats ship the native Copilot runtime outside the app archive. The executable and window use artwork from `packages/web/public`; APPX tiles live in `packages/desktop/resources/appx`. The build does not install the app, trust a certificate or publish a release.

## Install a local APPX

The build reuses or creates a non-exportable code-signing key in `Cert:\CurrentUser\My`. Only the public certificate is exported. Before trusting it on a test machine, verify its thumbprint against the build machine's certificate.

Import the verified certificate once in an **elevated PowerShell**:

```powershell
Import-Certificate -FilePath '.\packages\desktop\release\Hodges-Local.cer' -CertStoreLocation Cert:\LocalMachine\TrustedPeople
```

Then install the matching APPX **as the intended user**. Replace the example version and architecture with those of your build:

```powershell
Add-AppxPackage -Path '.\packages\desktop\release\Hodges-0.1.0-x64.appx'
```

## Use the portable ZIP

Extract the entire ZIP and run `Hodges.exe`; no package installation or certificate import is needed. Windows may warn about an unfamiliar publisher. Desktop credentials and settings use the user's profile, not the extracted folder. Credentials are protected by Electron's OS-backed `safeStorage`.
