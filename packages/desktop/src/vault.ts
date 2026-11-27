import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import {
  type AuthProvider,
  type Credentials,
  validateCredentials,
} from "@workspace/core/contracts";
import {
  type RepositoryGrant,
  validateGrant,
} from "@workspace/core/repositories";
import { safeStorage } from "electron";

interface Profile {
  credentials: Credentials;
  repositories: RepositoryGrant[];
}

const encryptionRequired = "An OS-backed credential store is required";

async function requireEncryption() {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === "linux" &&
      ["basic_text", "unknown"].includes(
        safeStorage.getSelectedStorageBackend(),
      ))
  ) {
    throw new Error(encryptionRequired);
  }
}

function requireProtectedBytes(bytes: Buffer) {
  // On Linux the async encryptor can fall back to the fixed-key v10 provider
  // even when a keyring was selected. Never accept or persist its output.
  if (process.platform === "linux" && bytes.toString("latin1", 0, 3) === "v10")
    throw new Error(encryptionRequired);
}

export class Vault implements AuthProvider {
  private pending = Promise.resolve();
  constructor(private readonly file: string) {}

  private async load(): Promise<Profile | null> {
    let bytes: Buffer;
    try {
      bytes = await readFile(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    await requireEncryption();
    requireProtectedBytes(bytes);
    const { result } = await safeStorage.decryptStringAsync(bytes);
    const data = JSON.parse(result);
    // Existing installations stored the model credentials directly.
    if (data?.mode)
      return { credentials: validateCredentials(data), repositories: [] };
    if (!Array.isArray(data?.repositories))
      throw new Error("Invalid saved configuration");
    return {
      credentials: validateCredentials(data.credentials),
      repositories: data.repositories.map(validateGrant),
    };
  }

  async profile() {
    await this.pending;
    return this.load();
  }
  async read() {
    return (await this.profile())?.credentials ?? null;
  }
  write(credentials: Credentials | null) {
    return this.update(async () =>
      credentials ? { credentials, repositories: [] } : null,
    );
  }
  saveRepository(grant: RepositoryGrant) {
    return this.update(async () => {
      const profile = await this.load();
      if (!profile) throw new Error("Sign in first");
      return {
        ...profile,
        repositories: [
          ...profile.repositories.filter((item) => item.url !== grant.url),
          grant,
        ],
      };
    });
  }
  removeRepository(url: string) {
    return this.update(async () => {
      const profile = await this.load();
      if (!profile) return null;
      return {
        ...profile,
        repositories: profile.repositories.filter((item) => item.url !== url),
      };
    });
  }
  private update(next: () => Promise<Profile | null>) {
    const operation = this.pending.then(async () => {
      const value = await next();
      if (!value) {
        await rm(this.file, { force: true });
        return;
      }
      await requireEncryption();
      const bytes = await safeStorage.encryptStringAsync(JSON.stringify(value));
      requireProtectedBytes(bytes);
      const temp = `${this.file}.${randomUUID()}`;
      try {
        await writeFile(temp, bytes, { flag: "wx", mode: 0o600 });
        await rename(temp, this.file);
      } finally {
        await rm(temp, { force: true });
      }
    });
    this.pending = operation.catch(() => {});
    return operation;
  }
}
