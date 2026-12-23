import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

function dotNet(operation: "Protect" | "Unprotect", input: Buffer) {
  const command = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
    [Console]::Write([Convert]::ToBase64String(
      [Security.Cryptography.ProtectedData]::${operation}($bytes, $null, 'CurrentUser')))
  `;
  return Buffer.from(
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", command],
      {
        input: input.toString("base64"),
        encoding: "utf8",
      },
    ),
    "base64",
  );
}

it.runIf(process.platform === "win32" && process.arch === "x64")(
  "reads existing 2.x DPAPI blobs under Bun and writes the same current-user format",
  () => {
    const plain = Buffer.from("synthetic\0profile-value");
    const ciphertext = execFileSync(
      "bun",
      [
        "--eval",
        `
      import assert from "node:assert/strict";
      import { dpapi } from "./src/account/windows-protection";
      const saved = Buffer.from(await Bun.stdin.arrayBuffer());
      const plain = dpapi("Unprotect", saved);
      assert.equal(plain.toString(), "synthetic\\0profile-value");
      assert.throws(() => dpapi("Unprotect", plain), /credential protection failed/);
      process.stdout.write(dpapi("Protect", plain));
    `,
      ],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        input: dotNet("Protect", plain),
      },
    );
    expect(ciphertext.includes(plain)).toBe(false);
    expect(dotNet("Unprotect", ciphertext)).toEqual(plain);
  },
  30_000,
);
