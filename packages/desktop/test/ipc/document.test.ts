import { runInNewContext } from "node:vm";
import { expect, test } from "vitest";
import {
  type Delivery,
  DesktopDocument,
  desktopPage,
  inDesktopPage,
} from "../../src/ipc/document";

test("only the top-level bundled page receives a grant, including its workspace routes", () => {
  for (const [href, top, expected] of [
    [`${desktopPage}#/setup`, true, true],
    [desktopPage, false, false],
    ["http://127.0.0.1:38511/index.html", false, false],
    [`${desktopPage}?other`, true, false],
    ["views://desktop/other.html", true, false],
  ] as const) {
    const window = { top: {} };
    if (top) window.top = window;
    const context = { window, location: { href }, delivered: false };
    runInNewContext(inDesktopPage("delivered = true"), context);
    expect(context.delivered).toBe(expected);
  }
});

test("revocation drains active commands and prevents stale events, replies and replays", async () => {
  const messages: Delivery[] = [];
  const gate = Promise.withResolvers<void>();
  const doc = new DesktopDocument(
    new Map([
      [
        "read",
        async (owner) => {
          owner.send("progress", "review", "started");
          await gate.promise;
          expect(owner.trusted()).toBe(false);
          owner.send("progress", "review", "finished");
          return "report";
        },
      ],
    ]),
    (_, message) => messages.push(message),
  );
  const request = { grant: doc.grant, id: 1, channel: "read" };
  expect(doc.receive({ ...request, grant: "obsolete" })).toBe(false);
  expect(doc.receive({ ...request, extra: true })).toBe(false);
  expect(doc.receive(request)).toBe(true);
  expect(doc.receive(request)).toBe(false);
  const drained = doc.revoke();
  expect(doc.receive({ ...request, id: 2 })).toBe(false);
  gate.resolve();
  await drained;
  expect(messages).toEqual([
    { kind: "event", channel: "progress", id: "review", value: "started" },
  ]);
});
