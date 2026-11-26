import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
