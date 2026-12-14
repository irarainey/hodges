import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GitHubConnection } from "@workspace/core/github-login";
import { expect, it, vi } from "vitest";
import { registerAccountHandlers } from "../../src/account/handlers";
import { ProfileVault } from "../../src/account/profile-vault";
import { channels } from "../../src/ipc/channels";

const protection = {
  encrypt: vi.fn(async (value: string) =>
    Buffer.from(Buffer.from(value).toString("base64")),
  ),
  decrypt: async (bytes: Buffer) =>
    Buffer.from(bytes.toString(), "base64").toString(),
};
const open = (file: string) => new ProfileVault(file, protection);

it("persists approved and rotated tokens across restarts without losing grants or restoring a signed-out account", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  try {
    const file = join(directory, "credentials.bin");
    const vault = open(file);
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
    const reopened = open(file);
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
    const saved = await open(file).profile();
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

it("retains multiple repository grants across restarts and clears them on sign-out", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  try {
    const file = join(directory, "credentials.bin");
    const credentials = { mode: "github", token: "fake-device-token" } as const;
    const vault = open(file);
    await vault.write(credentials);
    expect(await vault.profile()).toEqual({ credentials, repositories: [] });
    const a = { auth: "github", url: "https://github.com/org/repo" } as const;
    const b = {
      auth: "token",
      url: "https://dev.azure.com/org/project/_git/repo",
      token: "fake-pat",
    } as const;
    const gitlab = {
      auth: "token",
      url: "https://gitlab.com/org/subgroup/repo",
      token: "fake-project-token",
    } as const;
    await Promise.all(
      [a, b, gitlab].map((grant) => vault.saveRepository(grant)),
    );
    const restarted = open(file);
    expect(await restarted.profile()).toEqual({
      credentials,
      repositories: [a, b, gitlab],
    });
    expect(await readFile(file, "utf8")).not.toMatch(
      /fake-pat|fake-project-token/,
    );
    const handlers = vi.fn();
    registerAccountHandlers(handlers, restarted, vi.fn(), vi.fn());
    const status = handlers.mock.calls.find(
      ([channel]) => channel === channels.status,
    )?.[2];
    const lookup = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => Response.json({ login: "reviewer" }));
    try {
      const current = await status();
      expect(current.connectedRepositories).toEqual([a.url, b.url, gitlab.url]);
      expect(current.tokenRepositories).toEqual([b.url, gitlab.url]);
      expect(JSON.stringify(current)).not.toMatch(
        /fake-pat|fake-device-token|fake-project-token/,
      );
    } finally {
      lookup.mockRestore();
    }
    await restarted.removeRepository(b.url);
    expect(await open(file).profile()).toEqual({
      credentials,
      repositories: [a, gitlab],
    });
    await restarted.write(null);
    expect(await vault.profile()).toBeNull();
    expect(await status()).toEqual({ mode: "signed-out" });
    await restarted.write({
      mode: "byok",
      provider: "openai",
      baseUrl: "http://localhost:1234",
      model: "fixture",
    });
    expect(await status()).not.toHaveProperty("connectedRepositories");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("keeps the saved login intact if OS-backed encryption is unavailable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  try {
    const file = join(directory, "credentials.bin");
    const vault = open(file);
    const credentials = {
      mode: "github",
      token: "fake-device-token",
    } as const;
    await vault.write(credentials);
    const saved = await readFile(file);
    protection.encrypt.mockRejectedValueOnce(
      new Error("OS-backed encryption unavailable"),
    );
    await expect(vault.write(credentials)).rejects.toThrow("OS-backed");
    expect(await readFile(file)).toEqual(saved);
    expect(await vault.read()).toEqual(credentials);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
