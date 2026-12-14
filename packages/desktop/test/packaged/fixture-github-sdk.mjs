// Package-test boundary: inspect the explicit SDK handoff without starting a
// native GitHub runtime, contacting Copilot or substituting a successful review.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const mark = (name) => writeFileSync(join(process.env.LOCALAPPDATA, name), "");
mark("offline-sdk-ready");
export const defineTool = () => ({});
export const RuntimeConnection = { forSpawnedStdio: (options) => options };
export class CopilotClient {
  constructor(options) {
    const hash = createHash("sha256")
      .update(`Bearer ${options.github.token}`)
      .digest("hex");
    if (
      hash !== process.env.HODGES_FIXTURE_AUTH_HASH ||
      options.github.useLoggedInUser !== false
    )
      throw new Error("Missing explicit fixture sign-in.");
  }
  async start() {}
  async listModels() {
    return [{ id: process.env.HODGES_FIXTURE_MODEL, name: "Fixture model" }];
  }
  async forceStop() {}
  async stop() {
    return [];
  }
  async createSession(options) {
    if (
      options.model !== process.env.HODGES_FIXTURE_MODEL ||
      options.inference ||
      options.tools.availableTools.length
    )
      throw new Error("Unexpected Copilot model or tools.");
    return {
      on() {},
      async disconnect() {},
      async sendAndWait(prompt) {
        if (
          prompt.includes(process.env.HODGES_FIXTURE_PATH) &&
          prompt.includes("+const timeoutMs = 30_000;") &&
          !prompt.includes("unselected-only")
        )
          mark("offline-sdk-handoff");
        throw new Error("Offline GitHub test stops before inference.");
      },
    };
  }
}
