import { createPinia } from "pinia";
import { afterEach, expect, it, vi } from "vitest";
import { useUiZoom } from "../../src/app/ui-zoom";

afterEach(() => vi.unstubAllGlobals());

function storage() {
  const saved = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
    removeItem: (key: string) => saved.delete(key),
  });
  return saved;
}

it("shares menu and shortcut steps, restores the scale, and clears it on reset", () => {
  const saved = storage();
  const zoom = useUiZoom(createPinia());
  const key = {
    ctrlKey: true,
    altKey: false,
    metaKey: false,
    isComposing: false,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
  zoom.shortcut({ ...key, key: "=" });
  expect(zoom.percent).toBe(120);
  zoom.shortcut({ ...key, key: "+" });
  zoom.zoomOut();
  const reopened = useUiZoom(createPinia());
  reopened.restore();
  expect(reopened.percent).toBe(zoom.percent);
  reopened.shortcut({ ...key, key: "-" });
  expect(reopened.percent).toBe(100);
  reopened.zoomOut();
  reopened.shortcut({ ...key, key: "0" });
  expect(reopened.percent).toBe(100);
  expect(saved.size).toBe(0);
  expect(key.preventDefault).toHaveBeenCalledTimes(4);
  for (const other of [
    { key: "+", ctrlKey: false },
    { key: "-", altKey: true },
    { key: "a" },
  ])
    reopened.shortcut({ ...key, ...other });
  expect(key.preventDefault).toHaveBeenCalledTimes(4);
});

it("bounds repeated zoom commands and ignores an unsupported saved scale", () => {
  storage().set("hodges.uiZoom", "0");
  const zoom = useUiZoom(createPinia());
  zoom.restore();
  expect(zoom.percent).toBe(100);
  expect(zoom.notice).toContain("invalid");
  for (let i = 0; i < 20; i++) zoom.zoomIn();
  expect(zoom.canZoomIn).toBe(false);
  expect(zoom.factor).toBe(2);
  for (let i = 0; i < 20; i++) zoom.zoomOut();
  expect(zoom.canZoomOut).toBe(false);
  expect(zoom.factor).toBe(0.5);
});
