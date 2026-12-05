# Install and open Hodges

The Windows app and browser offer the same review tools, but they don't share connections or saved reviews. You don't need a repository token or model API key to install Hodges.

| If you want to…                                      | Choose this route                                                                                                                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install an app on your Windows x64 PC                | [Install the Windows APPX and its public signing certificate](../windows-packaging.md#install-the-appx-from-a-release).                                                                       |
| Try the Windows app without installing a certificate | [Use the portable ZIP](../windows-packaging.md#use-the-portable-zip).                                                                                                                         |
| Review in a browser                                  | If your team runs Hodges, open the address they gave you. To run it yourself, [start the published Docker image](../../DEVELOPERGUIDE.md#run-with-docker), then open `http://localhost:3000`. |

On a Windows 11 Arm PC, the same x64 download relies on [Windows emulation](https://learn.microsoft.com/en-us/windows/arm/apps-on-arm-x86-emulation). Hodges doesn't publish a native Arm64 package, and this setup hasn't been tested on Arm hardware. On Windows 10 on Arm, use the browser version instead.

If Windows marks the download as blocked, first check that it came from the [Hodges release you intended](https://github.com/irarainey/hodges/releases). For a download you trust, right-click the APPX or ZIP in File Explorer, open **Properties → General**, select **Unblock** if shown, then choose **OK** before installing or extracting it.

If you're developing Hodges itself, you can also [run it from source](../../DEVELOPERGUIDE.md#run-locally); that isn't required to use the published app.

**Next: [Set up your account connection](setup.md)** · [Guide contents](../../USERGUIDE.md)
