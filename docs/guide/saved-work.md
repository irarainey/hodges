# Manage your saved work

You can reopen a saved review or conversation without asking the model again. How long you can return to it depends on where you use Hodges.

| Where you work | What to expect                                                                                                                                                                                                                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Windows app    | Reviews and chats stay on this device for up to 90 days, or less if space runs low. Credentials are kept separately in a vault protected by the operating system.                                                                                                                                                        |
| Browser        | Reviews and chats belong to your signed-in session. It expires one hour after sign-in, even while you're using it. Keeping the same browser and [server data directory or Docker volume](../local-data.md#sessions-and-storage) lets you resume an unexpired session after a server restart; it doesn't extend the hour. |

Reviews can contain private code. Protect the device, the server's data directory and any backups as you would the repository. Browser preferences belong to that browser, not to your GitHub account.

## Reconnect, remove a repository or sign out

- **If GitHub asks you to sign in again**, try **Preferences → Account → Reconnect GitHub**. Approve the new code on GitHub. Unlike signing out, this doesn't make you set up repository access again.
- **If you're done with one repository**, use the trash button beside the repository picker or in **Setup → Saved repositories**. This clears its address, access and saved work from Hodges. It doesn't delete the repository or revoke a token at GitHub or Azure DevOps. Removing the last repository takes you back to Setup.
- **If you're done with the account**, choose **Preferences → Account → Sign out**. This clears credentials, reviews and chats. Preferences and saved repository addresses stay, but an address alone can't grant access. Sign in and reconnect the repositories when you return.

## If something fails

For a repository connection problem, start with the [provider-specific access steps](repository-access.md). For a model connection problem, try **Preferences → Account → Test connection** with the sample change.

If you need to report a problem, note the action, time and outcome. You can find these in the browser's developer tools under **Console**, in `logs\activity.log` in the Windows app's user-data folder, or in the [Docker logs](../local-data.md#startup-and-activity-logs). Don't share tokens, sign-in codes or a browser network trace.

[Guide contents](../../USERGUIDE.md)
