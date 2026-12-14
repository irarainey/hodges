import type { ElectrobunConfig } from "electrobun/main";
import release from "../../package.json";
import { displayName } from "../core/src/config/app";
import { windowsAppId } from "./src/window/windows-app-id";

export default {
  app: {
    name: displayName,
    identifier: windowsAppId,
    version: release.version,
  },
  build: {
    mainProcess: "bun",
    bun: {
      entrypoint: "src/app/main.ts",
      external: ["@microsoft/copilot-sdk"],
      sourcemap: process.env.ELECTROBUN_BUILD_ENV === "dev" ? "inline" : false,
    },
    copy: {
      "src/view/broker.html": "views/desktop/index.html",
      "dist/broker.js": "views/desktop/broker.js",
      "src/view/index.html": "views/ui/index.html",
      "dist/ui": "views/ui",
      "dist/runtime": "bun",
    },
    win: { bundleCEF: false, icon: "resources/icon.ico" },
  },
  runtime: { rpcTransport: "native", exitOnLastWindowClosed: false },
  release: { updateAuthority: "none" },
} satisfies ElectrobunConfig;
