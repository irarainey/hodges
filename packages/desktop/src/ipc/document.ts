import { randomBytes } from "node:crypto";
import type { CommandHandler } from "./command-handlers";

export const desktopPage = "views://desktop/index.html";
export function inDesktopPage(script: string) {
  return `if (window === window.top && location.href.split("#")[0] === ${JSON.stringify(desktopPage)}) { ${script} }`;
}
export type Delivery =
  | { kind: "reply"; id: number; value: unknown }
  | { kind: "event"; channel: string; id: string; value: unknown };

export class DesktopDocument {
  readonly grant = randomBytes(32).toString("hex");
  readonly lifetime = new AbortController();
  private lastId = 0;
  private readonly pending = new Set<Promise<void>>();
  constructor(
    private readonly commands: ReadonlyMap<string, CommandHandler>,
    private readonly deliver: (grant: string, message: Delivery) => void,
  ) {}
  receive(input: unknown) {
    const trusted = () => !this.lifetime.signal.aborted;
    if (
      !trusted() ||
      !input ||
      typeof input !== "object" ||
      !("grant" in input) ||
      input.grant !== this.grant ||
      !("id" in input) ||
      typeof input.id !== "number" ||
      !Number.isSafeInteger(input.id) ||
      input.id <= this.lastId ||
      !("channel" in input) ||
      typeof input.channel !== "string" ||
      Object.keys(input).some(
        (key) => !["id", "channel", "grant", "value"].includes(key),
      )
    )
      return false;
    const { id, channel } = input;
    this.lastId = id;
    const handler = this.commands.get(channel);
    const reply = (value: unknown) => {
      if (trusted()) this.deliver(this.grant, { kind: "reply", id, value });
    };
    if (!handler) {
      reply({ desktopError: "Unknown desktop operation." });
      return false;
    }
    const job = handler(
      {
        trusted,
        send: (channel, id, value) => {
          if (trusted())
            this.deliver(this.grant, { kind: "event", channel, id, value });
        },
      },
      "value" in input ? input.value : undefined,
    ).then(reply, () => reply({ desktopError: "Desktop operation failed." }));
    this.pending.add(job);
    void job.finally(() => this.pending.delete(job));
    return true;
  }
  async revoke() {
    this.lifetime.abort();
    await Promise.allSettled(this.pending);
  }
}
