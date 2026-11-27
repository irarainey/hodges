import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Credentials } from "@workspace/core/contracts";
import type { DeviceCredentials } from "@workspace/core/github-login";
import type { RepositoryGrant } from "@workspace/core/repositories";
import { SqliteStore } from "@workspace/core/sqlite-store";

export type SavedCredentials =
  | DeviceCredentials
  | Extract<Credentials, { mode: "byok" }>;

export interface SavedSession {
  credentials: SavedCredentials | null;
  repositories: RepositoryGrant[];
  expires: number;
}

function checkPrivate(path: string, directory: boolean) {
  const stat = lstatSync(path);
  if (
    !(directory ? stat.isDirectory() : stat.isFile()) ||
    (process.platform !== "win32" &&
      ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.()))
  )
    throw new Error(
      "Hosted session storage must be private to the server account.",
    );
}

export class SessionStorage {
  private readonly store: SqliteStore;
  private readonly key: Buffer;
  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    checkPrivate(directory, true);
    const keyfile = join(directory, "session.key");
    const database = join(directory, "hodges.sqlite");
    if (!existsSync(keyfile)) {
      if (existsSync(database))
        throw new Error("Restore the hosted session key before starting.");
      writeFileSync(keyfile, randomBytes(32), { mode: 0o600, flag: "wx" });
    }
    checkPrivate(keyfile, false);
    this.key = readFileSync(keyfile);
    if (this.key.length !== 32)
      throw new Error("Invalid hosted session encryption key.");
    this.store = new SqliteStore(database);
    this.prune();
  }

  cache(id: string, expires: number) {
    return this.store.scope(`cache:${id}`, expires);
  }

  preferenceScope(id: string) {
    return this.store.scope(`workspace:${id}`);
  }
  preferenceSigningKey() {
    return createHmac("sha256", this.key)
      .update("workspace-cookie:v1")
      .digest("hex");
  }

  load(id: string): SavedSession | undefined {
    const sealed = this.store
      .scope(`session:${id}`)
      .get<string>("auth", "v1", "session");
    if (sealed === undefined) return;
    const bytes = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      bytes.subarray(0, 12),
    );
    decipher.setAAD(Buffer.from(id));
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(28)),
        decipher.final(),
      ]).toString("utf8"),
    );
  }

  save(id: string, state: SavedSession) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(id));
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(state), "utf8"),
      cipher.final(),
    ]);
    this.store
      .scope(`session:${id}`)
      .set(
        "auth",
        "v1",
        "session",
        Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64"),
        state.expires,
      );
  }

  remove(id: string) {
    const auth = this.store.scope(`session:${id}`);
    auth.transaction(() => {
      auth.clear();
      this.store.scope(`cache:${id}`).clear();
    });
  }

  prune() {
    this.store.pruneExpired();
  }

  close() {
    this.store.close();
    this.key.fill(0);
  }
}
