import { spawnSync } from "node:child_process";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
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

// Read the raw DACL: an absent DACL grants everyone access, and inherited
// or inherit-only grants can expose a newly created key even on first start.
const inspectWindowsAcl = `
$ErrorActionPreference = 'Stop'
$trusted = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544')
$path = $env:HODGES_ACL_PATH
$acl = if ([IO.Directory]::Exists($path)) { [IO.Directory]::GetAccessControl($path) } else { [IO.File]::GetAccessControl($path) }
$raw = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
if ($raw.Owner.Value -notin $trusted -or $null -eq $raw.DiscretionaryAcl) { exit 1 }
foreach ($ace in $raw.DiscretionaryAcl) {
  if ($ace.AceType -eq 'AccessDenied') { continue }
  if ($ace.AceType -ne 'AccessAllowed' -or $ace.SecurityIdentifier.Value -notin $trusted) { exit 1 }
}
[Console]::Write('private')
`;

function privateWindowsAcl(path: string) {
  const root = process.env.SystemRoot;
  if (!root) return false;
  const result = spawnSync(
    join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", inspectWindowsAcl],
    {
      env: { ...process.env, HODGES_ACL_PATH: resolve(path) },
      encoding: "utf8",
      timeout: 10_000,
      windowsHide: true,
    },
  );
  return result.status === 0 && result.stdout === "private";
}

function checkPrivate(path: string, directory: boolean) {
  const stat = lstatSync(path);
  if (
    !(directory ? stat.isDirectory() : stat.isFile()) ||
    (process.platform === "win32"
      ? !privateWindowsAcl(path)
      : (stat.mode & 0o077) !== 0 || stat.uid !== process.getuid?.())
  )
    throw new Error(
      `Cannot verify private hosted storage permissions for ${path}. Restrict access to the server account${process.platform === "win32" ? ", SYSTEM and local Administrators" : ""}.`,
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
      const fd = openSync(keyfile, "wx", 0o600);
      try {
        try {
          checkPrivate(keyfile, false);
          writeFileSync(fd, randomBytes(32));
        } finally {
          closeSync(fd);
        }
      } catch (error) {
        unlinkSync(keyfile);
        throw error;
      }
    } else checkPrivate(keyfile, false);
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
