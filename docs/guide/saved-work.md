# Manage your saved work

You can reopen a saved review or conversation without asking the model again. How long you can return to it depends on where you use Hodges.

**Windows app:** Reviews and chats stay on this device for up to 90 days after they're saved. Hodges may remove older entries sooner to keep the cache within its size limit. Credentials stay in a separate, OS-protected vault.

**Browser:** Reviews and chats belong to a session that expires one hour after it starts, even if you're still working. On a fresh GitHub sign-in, that clock starts when Hodges issues the code, not when you approve it. The same browser can resume an unexpired session after a restart if the host keeps the [server data](../local-data.md#sessions-and-storage).

The credential vault does not protect review text, conversations or cached source: Hodges stores those separately without encrypting them. Protect the device, the server's data directory and any backups as you would the repository. Browser preferences belong to that browser, not to your GitHub account.

## Reconnect, remove a repository or sign out

- **If GitHub no longer accepts your sign-in**, Hodges takes you to **Setup → Account connection**. Choose **Reconnect GitHub** and approve the new code. Reconnecting keeps your repository connections but clears the session's reviews and chats. If the browser session has already expired, you'll need to sign in and reconnect your repositories instead.
- **If you're done with one repository**, use the trash button beside the repository picker or in **Setup → Saved repositories**. This clears its address, access and saved work from Hodges. It doesn't delete the repository or revoke a token at GitHub or Azure DevOps. Removing the last repository takes you back to Setup.
- **If you're done with the account**, choose **Sign out** in **Preferences → Account** or **Setup → Account connection**. Hodges clears the credentials, reviews and chats and returns to setup without selecting a sign-in method. Your preferences and repository addresses stay. After you sign in again, [open a saved repository](repository-access.md#open-a-saved-repository) without adding its URL again.

## If something fails

For a repository connection problem, start with the [provider-specific access steps](repository-access.md). For a model connection problem, try **Preferences → Account → Test connection** with the sample change.

If you need to report a problem, [enable diagnostic logging](preferences.md#record-diagnostics) before reproducing it. Note the action, time and outcome from your chosen desktop log folder or the hosted server console. Don't share tokens, sign-in codes or a browser network trace.

[Guide contents](../../USERGUIDE.md)
