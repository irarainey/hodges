# Manage your saved work

You can reopen a saved review or conversation without asking the model again. A branch and a PR have separate histories, even if the PR uses that branch. Opening a PR doesn't move your branch chats into it. Hodges still needs repository access to show saved evidence.

**Windows app:** The installer and portable ZIP use the same profile for your Windows account. Removing the app doesn't clear that profile. Reviews and chats are kept for up to 90 days; Hodges can remove the oldest entries sooner to make room. Windows encrypts saved credentials separately.

**Browser:** Reviews and chats belong to a session that expires one hour after it starts, even if you're still working. On a fresh GitHub sign-in, that clock starts when Hodges issues the code, not when you approve it. The same browser can resume an unexpired session after a restart if the host keeps the [server data](../local-data.md#sessions-and-storage) and still allows your [model provider endpoint](../local-data.md#model-provider-endpoints).

Saved overviews can include [source file paths](review-order.md#trace-a-change-to-its-files) and the comparison they refer to. Neither version encrypts saved reviews, conversations or cached source on disk. Protect the device, the server's data directory and any backups as you would the repository. Browser preferences belong to that browser, not to your GitHub account.

To start fresh without signing out, choose [**Preferences → Diagnostics → Clear local review data…**](preferences.md#diagnostics). This clears review data for every repository in your desktop profile or current browser session. Refresh any other open browser tabs to discard their on-screen copies.

## Reconnect, remove a repository or sign out

| Action                                                                                             | What changes                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reconnect GitHub** in **Preferences → Account** or **Setup → Account connection**                | Approving the new code keeps your repository connections but clears this session's reviews and chats. If the browser session has expired, sign in again instead.                                              |
| [**Update** in **Manage repositories**](repository-access.md#replace-a-repository-token)           | A successful update clears that repository's reviews and chats. If the new token fails the access check, the old connection and its saved work stay in place.                                                 |
| **Remove repository** (trash button beside the workspace picker or under **Setup → Repositories**) | Removes that repository's address, access, reviews and chats from Hodges. It doesn't delete the repository or revoke a token at the provider. Removing the last connected repository takes you back to Setup. |
| **Sign out** in **Preferences → Account** or **Setup → Account connection**                        | Clears credentials, reviews and chats and returns you to account setup. Your preferences and repository addresses stay. You can choose a different model provider when you sign back in.                      |

After signing back in, [reconnect the saved repositories you need](repository-access.md#open-a-saved-repository). You don't need to enter their URLs again.

## If something fails

For a repository error, use the [recovery steps for its HTTP status](repository-access.md#if-a-repository-read-fails). For a model connection problem, try **Preferences → Account → Test connection** with the sample change.

If you need to report a problem, [enable diagnostic logging](preferences.md#diagnostics) before reproducing it. Note the action, time and outcome from your chosen desktop log folder or the hosted server console. Don't share tokens, sign-in codes or a browser network trace.

[Guide contents](../../USERGUIDE.md)
