# Install and open Hodges

The Windows app and browser show the same PRs, diffs and review tools. Choose the one that suits where you work. You don't need a repository token or model API key to install Hodges.

| If you want to…                                      | Choose this route                                                                                                                                                                                                                          |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Install an app on your Windows x64 PC                | [Install the Windows APPX](../windows-packaging.md#install-the-appx-from-a-release). Download the package and its public signing certificate from the release. Follow the certificate steps, then open the package and select **Install**. |
| Try the Windows app without installing a certificate | [Use the portable ZIP](../windows-packaging.md#use-the-portable-zip). Extract the entire ZIP, then run `Hodges.exe` from the extracted folder. Your settings stay in your Windows profile, not in that folder.                             |
| Review in a browser                                  | If your team runs Hodges, open the address they gave you. To run it yourself, [start the published Docker image](../../DEVELOPERGUIDE.md#run-with-docker), then open `http://localhost:3000`.                                              |

If you're developing Hodges itself, you can also [run it from source](../../DEVELOPERGUIDE.md#run-locally); that isn't required to use the published app.

On the welcome screen, choose **Set up Hodges** beneath the logo. The first step connects the account that will explain your changes. You choose the repositories separately.

**Next: [Set up your account connection](setup.md)** · [Guide contents](../../USERGUIDE.md)
