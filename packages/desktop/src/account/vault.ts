import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import {
  type AuthProvider,
  type Credentials,
  validateCredentials,
} from "@workspace/core/contracts";
import {
  type DeviceCredentials,
  GitHubConnection,
  GitHubLoginError,
} from "@workspace/core/github-login";
import {
  type RepositoryGrant,
  validateGrant,
} from "@workspace/core/repositories";
import { safeStorage } from "electron";

interface Profile {
  credentials: DeviceCredentials | Extract<Credentials, { mode: "byok" }>;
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
  private connection?: GitHubConnection;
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
    let credentials: Profile["credentials"] = validateCredentials(
      data.credentials,
    );
    if (
      credentials.mode === "github" &&
      data.credentials.refresh !== undefined
    ) {
      const refresh = data.credentials.refresh;
      if (
        !refresh ||
        typeof refresh.clientId !== "string" ||
        !refresh.clientId ||
        typeof refresh.token !== "string" ||
        !refresh.token ||
        [refresh.expiresAt, refresh.accessExpiresAt].some(
          (time) => time !== undefined && !Number.isSafeInteger(time),
        )
      )
        throw new Error("Invalid saved GitHub sign-in");
      credentials = { ...credentials, refresh };
    }
    return {
      credentials,
      repositories: data.repositories.map(validateGrant),
    };
  }

  async profile() {
    let writes: Promise<void>;
    let profile: Profile | null;
    // A queued rotation or reconnect must win over a read of the old file.
    do {
      writes = this.pending;
      await writes;
      profile = await this.load();
    } while (writes !== this.pending);
    if (profile?.credentials.mode === "github" && profile.credentials.refresh) {
      if (
        !this.connection ||
        this.connection.token !== profile.credentials.token
      )
        this.connection = new GitHubConnection(
          profile.credentials,
          (previous, next) =>
            this.update(async () => {
              const stored = await this.load();
              if (
                stored?.credentials.mode !== "github" ||
                stored.credentials.token !== previous.token ||
                stored.credentials.refresh?.token !== previous.refresh?.token
              )
                throw new GitHubLoginError(
                  "The GitHub sign-in changed. Retry with the current connection.",
                );
              return { ...stored, credentials: next };
            }),
        );
      return { ...profile, credentials: this.connection };
    }
    return profile;
  }
  async read() {
    return (await this.profile())?.credentials ?? null;
  }
  write(credentials: Credentials | null) {
    this.connection = undefined;
    return this.update(async () =>
      credentials ? { credentials, repositories: [] } : null,
    );
  }
  async finishGitHubSignIn(credentials: DeviceCredentials) {
    await this.update(async () => {
      const previous = await this.load();
      return {
        credentials,
        repositories:
          previous?.credentials.mode === "github" ? previous.repositories : [],
      };
    });
    this.connection = undefined;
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
