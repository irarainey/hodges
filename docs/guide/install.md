# Install and open Hodges

The Windows app and browser offer the same review tools, but they don't share connections or saved reviews. You don't need a repository token or model API key to install Hodges.

| If you want to…                           | Choose this route                                                                                                                                                                             |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install Hodges for your Windows account   | [Run the Setup EXE](../windows-packaging.md#install-with-the-setup-exe). No administrator rights or certificate import required.                                                              |
| Install Hodges as a Windows app package   | [Install the APPX and its public signing certificate](../windows-packaging.md#install-the-appx-from-a-release).                                                                               |
| Try the Windows app without installing it | [Use the portable ZIP](../windows-packaging.md#use-the-portable-zip).                                                                                                                         |
| Review in a browser                       | If your team runs Hodges, open the address they gave you. To run it yourself, [start the published Docker image](../../DEVELOPERGUIDE.md#run-with-docker), then open `http://localhost:3000`. |

If the release is listed in the WinGet community catalog, you can install the same Setup EXE with `winget install --id irarainey.Hodges --exact --source winget`. If WinGet can't find it, use the Setup EXE from GitHub Releases instead.

On a Windows 11 Arm PC, the same x64 download relies on [Windows emulation](https://learn.microsoft.com/en-us/windows/arm/apps-on-arm-x86-emulation). Hodges doesn't publish a native Arm64 package. On Windows 10 on Arm, use the browser version instead.

If Windows marks the download as blocked, first check that it came from the [Hodges release you intended](https://github.com/irarainey/hodges/releases). For a download you trust, right-click the downloaded file in File Explorer, open **Properties → General**, select **Unblock** if shown, then choose **OK** before installing or extracting it.

If you're developing Hodges itself, you can also [run it from source](../../DEVELOPERGUIDE.md#run-locally); that isn't required to use the published app.

**Next: [Set up your account connection](setup.md)** · [Guide contents](../../USERGUIDE.md)
