import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeStorage } from "electron";
import { expect, it, vi } from "vitest";
import { Vault } from "../src/vault";

vi.mock("electron", () => ({
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptStringAsync: vi.fn(async (value: string) =>
      Buffer.from(Buffer.from(value).toString("base64")),
    ),
    decryptStringAsync: async (value: Buffer) => ({
      result: Buffer.from(value.toString(), "base64").toString(),
      shouldReEncrypt: false,
    }),
  },
}));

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

it("keeps the saved login intact if OS-backed encryption is unavailable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  try {
    const file = join(directory, "credentials.bin");
    const vault = new Vault(file);
    const credentials = {
      mode: "github",
      token: "fake-device-token",
    } as const;
    await vault.write(credentials);
    const saved = await readFile(file);
    vi.mocked(safeStorage.isAsyncEncryptionAvailable).mockResolvedValueOnce(
      false,
    );
    await expect(vault.write(credentials)).rejects.toThrow("OS-backed");
    expect(await readFile(file)).toEqual(saved);
    expect(await vault.read()).toEqual(credentials);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("rejects Linux's fixed-key fallback even when a keyring was selected", async () => {
  const directory = await mkdtemp(join(tmpdir(), "hodges-vault-test-"));
  const platform = vi
    .spyOn(process, "platform", "get")
    .mockReturnValue("linux");
  try {
    const file = join(directory, "credentials.bin");
    vi.mocked(safeStorage.encryptStringAsync).mockResolvedValueOnce(
      Buffer.from("v10fallback"),
    );
    await expect(
      new Vault(file).write({ mode: "github", token: "fake-device-token" }),
    ).rejects.toThrow("OS-backed");
    await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    platform.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});
