# Manage your saved work

You can reopen a saved review or conversation without asking the model again. How long you can return to it depends on where you use Hodges.

| Where you work | What to expect                                                                                                                                                                                                                                                                                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows app    | Reviews and chats are cached on this device for up to 90 days after they're saved. Older entries can be removed sooner to keep the cache within its size limit. Credentials are kept separately in an OS-protected vault.                                                                                                                            |
| Browser        | Reviews and chats belong to a session that expires one hour after it's created, even while you're using it. For GitHub sign-in that clock starts when Hodges issues the sign-in code, not when you approve it. The same browser can resume an unexpired session after a restart if the [server data](../local-data.md#sessions-and-storage) is kept. |

The credential vault does not protect review text, conversations or cached source: Hodges stores those separately without encrypting them. Protect the device, the server's data directory and any backups as you would the repository. Browser preferences belong to that browser, not to your GitHub account.

## Reconnect, remove a repository or sign out

- **If GitHub asks you to sign in again**, use **Preferences → Account → Reconnect GitHub** and approve the new code. Reconnecting an existing GitHub session keeps its repository connections but clears its saved reviews and chats. Copy anything you need first. If your browser session has already expired, sign in and reconnect the repositories instead.
- **If you're done with one repository**, use the trash button beside the repository picker or in **Setup → Saved repositories**. This clears its address, access and saved work from Hodges. It doesn't delete the repository or revoke a token at GitHub or Azure DevOps. Removing the last repository takes you back to Setup.
- **If you're done with the account**, choose **Preferences → Account → Sign out**. This clears credentials, reviews and chats. Preferences and saved repository addresses stay, but an address alone can't grant access. Sign in and reconnect the repositories when you return.

## If something fails

For a repository connection problem, start with the [provider-specific access steps](repository-access.md). For a model connection problem, try **Preferences → Account → Test connection** with the sample change.

If you need to report a problem, note the action, time and outcome. You can find these in the browser's developer tools under **Console**, in `logs\activity.log` in the Windows app's user-data folder, or in the [Docker logs](../local-data.md#startup-and-activity-logs). Don't share tokens, sign-in codes or a browser network trace.

[Guide contents](../../USERGUIDE.md)
