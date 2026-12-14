import { validateCredentials } from "@workspace/core/contracts";
import {
  authStatus,
  GitHubLogin,
  GitHubLoginError,
} from "@workspace/core/github-login";
import { channels } from "../ipc/channels";
import type { RegisterInvoke } from "../ipc/command-handlers";
import type { ProfileVault } from "./profile-vault";

export function registerAccountHandlers(
  handle: RegisterInvoke,
  vault: ProfileVault,
  resetAccess: () => void,
  copyCode: (code: string) => void,
) {
  let githubLogin: Promise<GitHubLogin> | undefined;
  handle(
    channels.status,
    "Cannot read the OS-backed credential store",
    async () => {
      const profile = await vault.profile();
      return authStatus(profile?.credentials, profile?.repositories);
    },
  );
  handle(channels.startGitHub, "Could not start GitHub sign-in", async () => {
    const attempt = GitHubLogin.start();
    githubLogin = attempt;
    const login = await attempt;
    if (attempt !== githubLogin)
      throw new GitHubLoginError("This sign-in code is no longer current.");
    return login.challenge;
  });
  handle(channels.cancelGitHub, "Could not cancel GitHub sign-in", async () => {
    githubLogin = undefined;
  });
  handle(
    channels.copyGitHubUserCode,
    "Could not copy the sign-in code",
    async (_, displayedCode) => {
      if (!githubLogin)
        throw new GitHubLoginError("No GitHub sign-in in progress.");
      copyCode((await githubLogin).userCodeForCopy(displayedCode));
    },
  );
  handle(channels.checkGitHub, "Could not finish GitHub sign-in", async () => {
    const login = githubLogin;
    if (!login) throw new GitHubLoginError("No GitHub sign-in in progress.");
    const credentials = await (await login).check();
    if (!credentials) return false;
    if (login !== githubLogin)
      throw new GitHubLoginError("GitHub sign-in was canceled.");
    githubLogin = undefined;
    resetAccess();
    await vault.finishGitHubSignIn(credentials);
    return true;
  });
  handle(
    channels.signIn,
    "Cannot save credentials securely",
    async (_event, input) => {
      const credentials = validateCredentials(input);
      githubLogin = undefined;
      resetAccess();
      await vault.write(credentials);
    },
  );
  handle(channels.signOut, "Cannot remove credentials", async () => {
    githubLogin = undefined;
    resetAccess();
    await vault.write(null);
  });
  return () => {
    githubLogin = undefined;
  };
}
