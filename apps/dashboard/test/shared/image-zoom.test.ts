import { expect, test } from "bun:test";
import { constrainImage, fitImage, nextScale, zoomAt } from "../../src/shared/ui/image-zoom";

const image = { width: 1200, height: 1600 };
const viewport = { width: 900, height: 600 };

test("fit uses both dimensions and never enlarges a small image", () => {
  expect(fitImage(image, viewport).scale).toBe(0.375);
  expect(fitImage({ width: 1800, height: 300 }, viewport).scale).toBe(0.5);
  expect(fitImage({ width: 96, height: 96 }, viewport).scale).toBe(1);
});

test("step from fractional fit or pinch zoom to the adjacent preset, including very large images", () => {
  expect(nextScale(0.76, 1, 0.76)).toBe(1);
  expect(nextScale(0.76, -1, 0.76)).toBe(0.75);
  expect(nextScale(1, -1, 0.76)).toBe(0.75);
  expect(nextScale(4, 1, 0.76)).toBe(4);
  expect(nextScale(0.25, -1, 0.1)).toBe(0.1);
  expect(nextScale(0.1, 1, 0.1)).toBe(0.25);
});

test("zoom keeps the image point under the pointer and pan cannot expose empty margins", () => {
  const start = { scale: 1, x: 50, y: -20 };
  const pointer = { x: 100, y: 120 };
  const enlarged = zoomAt(start, 2, pointer);
  expect(enlarged).toEqual({ scale: 2, x: 0, y: -160 });
  expect(zoomAt(enlarged, 1, pointer)).toEqual(start);
  expect(constrainImage({ x: 3000, y: -3000, scale: 1 }, image, viewport)).toEqual({ scale: 1, x: 150, y: -500 });
  expect(constrainImage({ x: -90, y: 90, scale: 0.5 }, image, viewport)).toEqual({ scale: 0.5, x: 0, y: 90 });
});
