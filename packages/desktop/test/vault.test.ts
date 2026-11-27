import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitHubConnection } from "@workspace/core/github-login";
import { expect, it, vi } from "vitest";
import { Vault } from "../src/vault";

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "test-keyring",
    encryptString: (value: string) =>
      Buffer.from(Buffer.from(value).toString("base64")),
    decryptString: (value: Buffer) =>
      Buffer.from(value.toString(), "base64").toString(),
  },
}));

it("persists approved and rotated tokens across restarts without losing grants or restoring a signed-out account", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  try {
    const file = join(directory, "credentials.bin");
    const vault = new Vault(file);
    const grant = {
      auth: "github",
      url: "https://github.com/org/repo",
    } as const;
    await vault.write({ mode: "github", token: "legacy" });
    await vault.saveRepository(grant);
    await vault.finishGitHubSignIn({
      mode: "github",
      token: "access-1",
      refresh: { clientId: "fixture", token: "refresh-1" },
    });
    const reopened = new Vault(file);
    const credentials = await reopened.read();
    if (!(credentials instanceof GitHubConnection))
      throw new Error("Expected device sign-in");
    const exchange = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        Response.json({ access_token: "access-2", refresh_token: "refresh-2" }),
      )
      .mockResolvedValueOnce(
        Response.json({ access_token: "access-3", refresh_token: "refresh-3" }),
      );
    expect(await credentials.currentToken("access-1")).toBe("access-2");
    const saved = await new Vault(file).profile();
    expect(saved?.repositories).toEqual([grant]);
    if (!(saved?.credentials instanceof GitHubConnection))
      throw new Error("Expected saved rotation");
    expect(saved.credentials.token).toBe("access-2");
    await reopened.write(null);
    await expect(saved.credentials.currentToken("access-2")).rejects.toThrow(
      /sign-in changed/,
    );
    expect(exchange.mock.calls[1]?.[1]?.body?.toString()).toContain(
      "refresh_token=refresh-2",
    );
    expect(await reopened.read()).toBeNull();
  } finally {
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  }
});

it("opens a legacy login, retains multiple repository grants across restarts and clears them on sign-out", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  try {
    const file = join(directory, "credentials.bin");
    const credentials = { mode: "github", token: "fake-device-token" };
    await writeFile(
      file,
      Buffer.from(JSON.stringify(credentials)).toString("base64"),
    );
    const vault = new Vault(file);
    expect(await vault.profile()).toEqual({ credentials, repositories: [] });
    const a = { auth: "github", url: "https://github.com/org/repo" } as const;
    const b = {
      auth: "token",
      url: "https://dev.azure.com/org/project/_git/repo",
      token: "fake-pat",
    } as const;
    await Promise.all([vault.saveRepository(a), vault.saveRepository(b)]);
    const restarted = new Vault(file);
    expect(await restarted.profile()).toEqual({
      credentials,
      repositories: [a, b],
    });
    expect(await readFile(file, "utf8")).not.toContain(b.token);
    await restarted.removeRepository(b.url);
    expect(await new Vault(file).profile()).toEqual({
      credentials,
      repositories: [a],
    });
    await restarted.write(null);
    expect(await vault.profile()).toBeNull();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
