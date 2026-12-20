import { describe, expect, test } from "bun:test";

import { eyeGestureTracks, IDLE_GESTURES, pickIdleGesture } from "../../src/shared/ui/brand-mark-motion";
import { ACTIVITY_FRAME_MS, activityTiming, alignActivityDelay } from "../../src/shared/ui/activity-motion";

test("companion loops, gestures and staggered entrances land on the 24 Hz frame grid", () => {
  expect(ACTIVITY_FRAME_MS).toBeCloseTo(1000 / 24);
  for (const ms of [240, 390, 420, 1050, 1400, 1680, 2100, 2800, 4200]) {
    const { duration, easing } = activityTiming(ms);
    const count = Math.round(ms * 24 / 1000);
    expect(easing).toBe(`steps(${count}, end)`);
    expect(duration).toBeCloseTo(1000 * count / 24);
    expect(Math.abs(ms - duration)).toBeLessThanOrEqual(ACTIVITY_FRAME_MS / 2);
  }
  expect(alignActivityDelay(0)).toBe(0);
  expect(alignActivityDelay(65)).toBeCloseTo(2 * ACTIVITY_FRAME_MS);
});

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
      const tracks = eyeGestureTracks(gesture);
      expect(tracks.length).toBeGreaterThan(0);
      for (const { target, keyframes, options } of tracks) {
        const rest = target === "gaze" ? "translate(0, 0)" : "scaleY(1)";
        expect(keyframes[0].transform).toBe(rest);
        expect(keyframes.at(-1)?.transform).toBe(rest);
        expect(Number.isFinite(options.duration)).toBe(true);
        expect(options.iterations ?? 1).toBe(1);
      }
    });
  }

  test("a double blink has one blink animation with a 120 ms open interval", () => {
    const tracks = eyeGestureTracks("doubleBlink");
    expect(tracks).toHaveLength(1);
    const [{ target, keyframes, options }] = tracks;
    expect(target).toBe("blink");
    expect(options.duration).toBe(600);
    expect(keyframes.filter(frame => frame.transform === "scaleY(1)").map(frame => Number(frame.offset) * 600))
      .toEqual([0, 240, 360, 600]);
  });

  test("each glance holds its projected pose between the outward and return movements", () => {
    for (const [gesture, pose, hold] of [
      ["glanceLeft", "translateX(-3px)", 900], ["glanceRight", "translateX(3px)", 900], ["lookUp", "translateY(-4px)", 600],
    ] as const) {
      const [track] = eyeGestureTracks(gesture);
      expect(track.target).toBe("gaze");
      expect(track.options.duration).toBe(200 + hold + 250);
      for (const [i, time] of [[1, 200], [2, 200 + hold]]) {
        expect(track.keyframes[i].transform).toBe(pose);
        expect(Number(track.keyframes[i].offset) * Number(track.options.duration)).toBeCloseTo(time);
      }
    }
  });

  test("the hover blink fits inside the rightward hold", () => {
    const [group, path] = eyeGestureTracks("hover");
    expect(group.target).toBe("gaze");
    expect(group.options.duration).toBe(900);
    expect(group.keyframes.slice(1, 3).map(frame => frame.transform)).toEqual(["translateX(3px)", "translateX(3px)"]);
    expect(path.target).toBe("blink");
    const start = Number(path.options.delay);
    expect(start).toBeGreaterThanOrEqual(Number(group.keyframes[1].offset) * 900);
    expect(start + Number(path.options.duration)).toBeLessThanOrEqual(Number(group.keyframes[2].offset) * 900);
  });
});
