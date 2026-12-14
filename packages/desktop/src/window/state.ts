import { readFileSync, renameSync, writeFileSync } from "node:fs";

interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState extends Rectangle {
  maximized: boolean;
  fullScreen: boolean;
}

export function restoreBounds(
  saved: unknown,
  workAreas: Rectangle[],
): WindowState {
  const fallback = {
    x: 0,
    y: 0,
    width: 1080,
    height: 760,
    maximized: false,
    fullScreen: false,
  };
  const valid =
    saved !== null &&
    typeof saved === "object" &&
    ["x", "y", "width", "height"].every((key) =>
      Number.isSafeInteger(Reflect.get(saved, key)),
    ) &&
    Reflect.get(saved, "width") > 0 &&
    Reflect.get(saved, "height") > 0 &&
    "maximized" in saved &&
    typeof saved.maximized === "boolean" &&
    "fullScreen" in saved &&
    typeof saved.fullScreen === "boolean";
  const state = valid ? (saved as WindowState) : fallback;
  const display =
    valid &&
    workAreas.find(
      (area) =>
        state.x >= area.x &&
        state.x < area.x + area.width &&
        state.y >= area.y &&
        state.y < area.y + area.height,
    );
  const area = display || workAreas[0];
  const width = Math.min(Math.max(320, state.width), area.width);
  const height = Math.min(Math.max(240, state.height), area.height);
  return {
    width,
    height,
    x: display
      ? Math.min(state.x, area.x + area.width - width)
      : area.x + Math.floor((area.width - width) / 2),
    y: display
      ? Math.min(state.y, area.y + area.height - height)
      : area.y + Math.floor((area.height - height) / 2),
    maximized: state.maximized,
    fullScreen: state.fullScreen,
  };
}

export function loadWindowState(
  path: string,
  workAreas: Rectangle[],
  onFailure?: (cause: unknown) => void,
) {
  let saved: unknown;
  try {
    saved = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") onFailure?.(error);
  }
  return restoreBounds(saved, workAreas);
}

export function saveWindowState(
  path: string,
  state: WindowState,
  onFailure?: (cause: unknown) => void,
) {
  try {
    writeFileSync(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  } catch (error) {
    onFailure?.(error);
  }
}
