import { mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  loadWindowState,
  restoreBounds,
  saveWindowState,
} from "../../src/window/state";

const primary = { x: 0, y: 0, width: 1280, height: 720 };
const secondary = { ...primary, x: -1280 };
const saved = {
  x: -1120,
  y: 30,
  width: 940,
  height: 410,
  maximized: true,
  fullScreen: false,
};

it("restores normal bounds on the original monitor alongside maximized state", () => {
  const dir = mkdtempSync(join(tmpdir(), "hodges-placement-"));
  try {
    const file = join(dir, "window-state.json");
    saveWindowState(file, saved);
    expect(loadWindowState(file, [primary, secondary])).toEqual(saved);
  } finally {
    rmSync(join(dir, "window-state.json"), { force: true });
    rmdirSync(dir);
  }
});

it("keeps the window reachable after disconnecting or shrinking a display", () => {
  const small = { ...primary, width: 800, height: 600 };
  expect(restoreBounds({ ...saved, height: 740 }, [small])).toEqual({
    ...small,
    maximized: true,
    fullScreen: false,
  });
  expect(restoreBounds({ ...saved, x: "invalid" }, [small])).toEqual({
    ...small,
    maximized: false,
    fullScreen: false,
  });
});
