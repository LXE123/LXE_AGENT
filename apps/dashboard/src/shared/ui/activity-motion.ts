// Also used as --activity-frame. Sample the entire track, including its easing
// and holds, on one clock. No per-frame JS or independent steps per keyframe.
export const ACTIVITY_FRAME_MS = 1000 / 24;

export function alignActivityDelay(ms: number) {
  return Math.round(ms / ACTIVITY_FRAME_MS) * ACTIVITY_FRAME_MS;
}

export function activityTiming(ms: number) {
  const frames = Math.max(1, Math.round(ms / ACTIVITY_FRAME_MS));
  return { duration: frames * ACTIVITY_FRAME_MS, easing: `steps(${frames}, end)` };
}
