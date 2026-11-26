import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import {
  type AuthProvider,
  type Credentials,
  validateCredentials,
} from "@workspace/core/contracts";
import { safeStorage } from "electron";

function requireEncryption() {
  if (
    !safeStorage.isEncryptionAvailable() ||
    (process.platform === "linux" &&
      ["basic_text", "unknown"].includes(
        safeStorage.getSelectedStorageBackend(),
      ))
  ) {
    throw new Error("An OS-backed credential store is required");
  }
}

export class Vault implements AuthProvider {
  private pending = Promise.resolve();
  constructor(private readonly file: string) {}

  async read(): Promise<Credentials | null> {
    await this.pending;
    let bytes: Buffer;
    try {
      bytes = await readFile(this.file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    requireEncryption();
    return validateCredentials(JSON.parse(safeStorage.decryptString(bytes)));
  }

  write(value: Credentials | null) {
    const operation = this.pending.then(async () => {
      if (!value) {
        await rm(this.file, { force: true });
        return;
      }
      requireEncryption();
      const bytes = safeStorage.encryptString(JSON.stringify(value));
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
