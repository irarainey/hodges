# Install and open Hodges

The Windows app and browser offer the same review tools, but they don't share connections or saved reviews. You don't need a repository token or model API key to install Hodges.

| If you want to…                           | Choose this route                                                                                                                                                                             |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install Hodges for your Windows account   | [Run the Setup EXE](../windows-packaging.md#install-with-the-setup-exe) as your normal Windows user.                                                                                          |
| Try the Windows app without installing it | [Download the portable ZIP](../windows-packaging.md#use-the-portable-zip), extract it and open `hodges.exe` in the extracted folder.                                                          |
| Review in a browser                       | If your team runs Hodges, open the address they gave you. To run it yourself, [start the published Docker image](../../DEVELOPERGUIDE.md#run-with-docker), then open `http://localhost:3000`. |

Both Windows downloads need the **Microsoft Edge WebView2 Runtime**. If it's missing, Setup asks before running Microsoft's Evergreen installer. The portable app offers to open [Microsoft's download page](https://developer.microsoft.com/microsoft-edge/webview2/consumer/) instead. Install the runtime, then open `hodges.exe` again. For an offline PC, use Microsoft's [Evergreen Standalone Installer](https://developer.microsoft.com/microsoft-edge/webview2/#download-the-webview2-runtime).

The ZIP and installer use the same connections and saved reviews for your Windows account. Close Hodges before switching between them, or Windows will bring the existing window to the front.

**Moving from Hodges 1.x?** If you installed the APPX or Setup EXE, close and uninstall it before running the 2.x installer. The new app can't import your 1.x repository connections, preferences or saved reviews. Sign in and [connect your repositories again](repository-access.md). Switching between the ZIP and installer **within 2.x** doesn't require this step.

On a Windows 11 Arm PC, the same x64 download relies on [Windows emulation](https://learn.microsoft.com/en-us/windows/arm/apps-on-arm-x86-emulation). Hodges doesn't publish a native Arm64 package. On Windows 10 on Arm, use the browser version instead.

If Windows marks the download as blocked, first check that it came from the [Hodges release you intended](https://github.com/irarainey/hodges/releases). For a download you trust, right-click the downloaded file in File Explorer, open **Properties → General**, select **Unblock** if shown, then choose **OK** before installing or extracting it.

If you're developing Hodges itself, you can also [run it from source](../../DEVELOPERGUIDE.md#run-locally); that isn't required to use the published app.

**Next: [Set up your account connection](setup.md)** · [Guide contents](../../USERGUIDE.md)
