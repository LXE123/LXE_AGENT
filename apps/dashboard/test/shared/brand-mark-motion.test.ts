import { describe, expect, test } from "bun:test";

import { BRAND_MARK_EYE_POSES } from "../../src/shared/ui/brand-mark-geometry";
import { eyeGestureTracks, IDLE_GESTURES, pickIdleGesture } from "../../src/shared/ui/brand-mark-motion";

describe("idle gesture picker", () => {
  test("the five weights total one and select the expected bands", () => {
    expect(IDLE_GESTURES.reduce((sum, { weight }) => sum + weight, 0)).toBeCloseTo(1, 12);
    for (const [start, end, gesture] of [
      [0, 0.60, "blink"], [0.60, 0.75, "doubleBlink"], [0.75, 0.85, "glanceLeft"],
      [0.85, 0.95, "glanceRight"], [0.95, 1, "lookUp"],
    ] as const) {
      for (const roll of [start, end - 0.000001]) {
        expect(pickIdleGesture(undefined, () => roll)).toBe(gesture);
      }
    }
  });

  test("only a single blink can immediately repeat", () => {
    expect(pickIdleGesture("blink", () => 0)).toBe("blink");
    for (const { name: previous } of IDLE_GESTURES) {
      if (previous === "blink") continue;
      const next = new Set(Array.from({ length: 100 }, (_, i) => pickIdleGesture(previous, () => i / 100)));
      expect(next.has(previous)).toBe(false);
      expect(next.size).toBe(IDLE_GESTURES.length - 1);
    }
  });
});

describe("eye gestures", () => {
  const gestures = [...IDLE_GESTURES.map(({ name }) => name), "hover"] as const;
  for (const gesture of gestures) {
    test(`${gesture} starts and ends with both eyes at rest`, () => {
      for (const [index, matrix] of BRAND_MARK_EYE_POSES.rest.entries()) {
        const tracks = eyeGestureTracks(gesture, index);
        expect(tracks.length).toBeGreaterThan(0);
        for (const { target, keyframes, options } of tracks) {
          const rest = target === "group" ? `matrix(${matrix.join(", ")})` : "scaleY(1)";
          expect(keyframes[0].transform).toBe(rest);
          expect(keyframes.at(-1)?.transform).toBe(rest);
          expect(Number.isFinite(options.duration)).toBe(true);
          expect(options.iterations ?? 1).toBe(1);
        }
      }
    });
  }

  test("a double blink has one path animation with a 120 ms open interval", () => {
    const tracks = eyeGestureTracks("doubleBlink", 0);
    expect(tracks).toHaveLength(1);
    const [{ target, keyframes, options }] = tracks;
    expect(target).toBe("path");
    expect(options.duration).toBe(600);
    expect(keyframes.filter(frame => frame.transform === "scaleY(1)").map(frame => Number(frame.offset) * 600))
      .toEqual([0, 240, 360, 600]);
  });

  test("each glance holds its projected pose between the outward and return movements", () => {
    for (const [gesture, pose, hold] of [
      ["glanceLeft", "left", 900], ["glanceRight", "right", 900], ["lookUp", "up", 600],
    ] as const) {
      for (const [index, matrix] of BRAND_MARK_EYE_POSES[pose].entries()) {
        const [track] = eyeGestureTracks(gesture, index);
        expect(track.target).toBe("group");
        expect(track.options.duration).toBe(200 + hold + 250);
        for (const [i, time] of [[1, 200], [2, 200 + hold]]) {
          expect(track.keyframes[i].transform).toBe(`matrix(${matrix.join(", ")})`);
          expect(Number(track.keyframes[i].offset) * Number(track.options.duration)).toBeCloseTo(time);
        }
      }
    }
  });

  test("the hover blink fits inside the rightward hold", () => {
    for (const [index, matrix] of BRAND_MARK_EYE_POSES.right.entries()) {
      const [group, path] = eyeGestureTracks("hover", index);
      expect(group.target).toBe("group");
      expect(group.options.duration).toBe(900);
      const look = `matrix(${matrix.join(", ")})`;
      expect(group.keyframes.slice(1, 3).map(frame => frame.transform)).toEqual([look, look]);
      expect(path.target).toBe("path");
      const start = Number(path.options.delay);
      expect(start).toBeGreaterThanOrEqual(Number(group.keyframes[1].offset) * 900);
      expect(start + Number(path.options.duration)).toBeLessThanOrEqual(Number(group.keyframes[2].offset) * 900);
    }
  });
});
