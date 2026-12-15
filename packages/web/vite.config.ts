import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [
    vue(),
    tailwindcss(),
    {
      name: "hodges-license",
      apply: "build",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "licenses/hodges.txt",
          source: readFileSync(new URL("../../LICENSE", import.meta.url)),
        });
      },
    },
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          framework: ["vue", "pinia", "vue-router"],
          // Split the lazy diff editor at dependency roots so Rollup keeps each
          // subsystem with its prerequisites, without loading Monaco at startup.
          "editor-options": [
            "monaco-editor/editor/common/config/editorOptions",
          ],
          "editor-model": ["monaco-editor/editor/common/model/textModel"],
          "editor-pointer": [
            "monaco-editor/editor/browser/controller/pointerHandler",
          ],
          "editor-commands": ["monaco-editor/editor/browser/coreCommands"],
          "editor-view": ["monaco-editor/editor/browser/view"],
          "editor-widget": [
            "monaco-editor/editor/browser/widget/codeEditor/codeEditorWidget",
          ],
          "editor-tree": ["monaco-editor/base/browser/ui/tree/objectTree"],
          "editor-quick-input": [
            "monaco-editor/platform/quickinput/browser/quickInputController",
          ],
          "editor-services": [
            "monaco-editor/editor/standalone/browser/standaloneServices",
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://127.0.0.1:3000",
        changeOrigin: false,
      },
    },
  },
});
