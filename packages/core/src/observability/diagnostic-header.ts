import manifest from "../../package.json";

export function diagnosticHeader(host: "desktop" | "server") {
  const platform =
    process.platform === "win32"
      ? "Windows"
      : process.platform === "darwin"
        ? "macOS"
        : process.platform === "linux"
          ? "Linux"
          : process.platform;
  const runtime = process.versions.electron
    ? `Electron ${process.versions.electron}`
    : process.versions.bun
      ? `Bun ${process.versions.bun}`
      : `Node ${process.versions.node}`;
  return `# Hodges ${manifest.version} | ${host} | ${platform} ${process.arch} | ${runtime} | Copilot SDK ${manifest.dependencies["@microsoft/copilot-sdk"]}`;
}
