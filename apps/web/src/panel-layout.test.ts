import { expect, it } from "vitest";
import { compactPanelLayout, defaultDetailWidth, detailWidthFromLayout, readDetailWidth, saveDetailWidth } from "./panel-layout.js";

it("keeps the initial detail width within the existing 336–448px range", () => {
  expect(defaultDetailWidth(1024)).toBe(336);
  expect(defaultDetailWidth(1440)).toBeCloseTo(417.6);
  expect(defaultDetailWidth(1920)).toBe(448);
});

it.each([null, "garbage", "null", "-1", "0", "Infinity", "319", "1e20"])("ignores invalid saved width %s", (value) => {
  expect(readDetailWidth({ getItem: () => value })).toBeNull();
});

it("restores a saved pixel width without making storage access mandatory", () => {
  expect(readDetailWidth({ getItem: () => "560" })).toBe(560);
  expect(readDetailWidth({ getItem: () => { throw new Error("blocked"); } })).toBeNull();
  expect(() => saveDetailWidth({ setItem: () => { throw new Error("full"); } }, 560)).not.toThrow();
});

it("persists a user's detail width in pixels", () => {
  const saved = new Map<string, string>();
  saveDetailWidth({ setItem: (key, value) => { saved.set(key, value); } }, 560);
  expect(readDetailWidth({ getItem: key => saved.get(key) ?? null })).toBe(560);
});

it("persists the new layout size even before the panel imperative ref updates", () => {
  expect(detailWidthFromLayout({ "detail-panel": 40 }, 1001, 1)).toBe(400);
  expect(detailWidthFromLayout({ "detail-panel": 80 }, 1001, 1)).toBe(800);
  expect(detailWidthFromLayout({}, 1001, 1)).toBeNull();
  expect(detailWidthFromLayout({ "detail-panel": 40 }, 0, 1)).toBeNull();
});

it("normalizes floating-point noise at the detail minimum before saving", () => {
  const percentage = (320 - 1e-10) * 100 / 1223;
  expect(detailWidthFromLayout({ "detail-panel": percentage }, 1224, 1)).toBe(320);
});

it("gives the visible narrow-screen pane all space when returning from details", () => {
  expect(compactPanelLayout(true)).toEqual({ "collection-panel": 0, "detail-panel": 100 });
  expect(compactPanelLayout(false)).toEqual({ "collection-panel": 100, "detail-panel": 0 });
});
