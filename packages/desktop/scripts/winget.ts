import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import release from "../../../package.json" with { type: "json" };
import { displayName } from "../../core/src/config/app.ts";
import { windowsAppId } from "../src/window/windows-app-id.ts";

export async function writeWinGetManifests(output: string, installer: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(join(output, installer)))
    hash.update(chunk);

  const id = `irarainey.${displayName}`;
  const repository = "https://github.com/irarainey/hodges";
  const schema = "1.12.0";
  const dir = join(output, "winget", release.version);
  await mkdir(dir, { recursive: true });

  async function write(suffix: string, type: string, fields: string[]) {
    await writeFile(
      join(dir, `${id}${suffix}.yaml`),
      [
        `# yaml-language-server: $schema=https://aka.ms/winget-manifest.${type}.${schema}.schema.json`,
        "",
        `PackageIdentifier: ${id}`,
        `PackageVersion: '${release.version}'`,
        ...fields,
        `ManifestType: ${type}`,
        `ManifestVersion: ${schema}`,
        "",
      ].join("\r\n"),
    );
  }

  await write("", "version", ["DefaultLocale: en-US"]);
  await write(".locale.en-US", "defaultLocale", [
    "PackageLocale: en-US",
    `Publisher: ${displayName}`,
    `PackageName: ${displayName}`,
    `PackageUrl: ${repository}`,
    `License: ${release.license}`,
    "ShortDescription: Helps engineers understand pull requests on GitHub, Azure DevOps and GitLab.",
  ]);
  await write(".installer", "installer", [
    "InstallerType: inno",
    "Scope: user",
    "UpgradeBehavior: install",
    `ProductCode: ${windowsAppId}_is1`,
    "Installers:",
    "  - Architecture: x64",
    `    InstallerUrl: ${repository}/releases/download/${release.version}/${installer}`,
    `    InstallerSha256: ${hash.digest("hex").toUpperCase()}`,
  ]);
}
