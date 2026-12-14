import { resolve } from "node:path";
import web from "../../web/vite.config";

const desktop = resolve(import.meta.dirname, "..");
export default {
  ...web,
  root: resolve(desktop, "../web"),
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  resolve: { ...web.resolve, dedupe: ["vue", "pinia"] },
  build: {
    ...web.build,
    outDir: resolve(desktop, "dist/ui"),
    emptyOutDir: true,
    lib: {
      entry: resolve(desktop, "src/view/main.ts"),
      formats: ["es"],
      fileName: () => "desktop.js",
      cssFileName: "desktop",
    },
  },
};
