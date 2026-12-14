import { useSyncExternalStore } from "react";
import { DEFAULT_DASHBOARD_MOTION, initialMotion, MOTION_STORAGE_KEY, resolveMotion, type DashboardMotion } from "./appearance";
import { ACTIVITY_FRAME_MS } from "./ui/activity-motion";

const reducedMotion = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
let preference = initialMotion();
let enabled = resolveMotion(preference, !!reducedMotion?.matches);
const listeners = new Set<() => void>();
const transitions = new Set<Animation>();

export const motionEnabled = () => enabled;
export const motionAllowed = () => enabled && document.visibilityState === "visible";

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useMotion() {
  return useSyncExternalStore(subscribe, motionEnabled, () => true);
}

export function useMotionPreference() {
  return useSyncExternalStore(subscribe, () => preference, () => DEFAULT_DASHBOARD_MOTION);
}

function applyMotion(value: DashboardMotion) {
  preference = value;
  enabled = resolveMotion(preference, !!reducedMotion?.matches);
  document.documentElement.dataset.motion = enabled ? "on" : "off";
  if (!enabled) for (const transition of transitions) transition.cancel();
  for (const notify of listeners) notify();
}

function saveMotion(value: DashboardMotion) {
  try { window.localStorage.setItem(MOTION_STORAGE_KEY, value); }
  catch { /* The preference is still usable in this window. */ }
}

export function setMotion(value: DashboardMotion) {
  applyMotion(value);
  saveMotion(value);
}

// Layout transitions run at display refresh. Only app-owned animations are
// cancelled, so an embedded document or a playing video keeps its state.
export function animateTransition(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
  if (!enabled) return;
  const animation = element.animate(frames, options);
  transitions.add(animation);
  const done = () => transitions.delete(animation);
  void animation.finished.then(done, done);
  return animation;
}

// Start and resume on the working companion's clock. Staggered 24 Hz loops
// would otherwise require multiple compositor frames per tick.
function alignActivity(event: Event) {
  if (!(event instanceof AnimationEvent) || !(event.target instanceof Element)) return;
  for (const animation of event.target.getAnimations()) {
    if (animation instanceof CSSAnimation && animation.animationName === event.animationName &&
      animation.effect?.getTiming().iterations === Infinity) animation.startTime = 0;
  }
}

// One observer for CSS loops, attached only to their owners. No scroll listeners.
let observer: IntersectionObserver | undefined;
export function observeActivity(element: Element | null) {
  if (!element) return;
  observer ??= new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (target.hasAttribute("data-activity")) target.setAttribute("data-activity", isIntersecting ? "visible" : "paused");
    }
  });
  element.setAttribute("data-activity", "visible");
  element.addEventListener("animationstart", alignActivity);
  observer.observe(element);
  return () => {
    observer?.unobserve(element);
    element.removeEventListener("animationstart", alignActivity);
    element.removeAttribute("data-activity");
  };
}

if (typeof document !== "undefined") {
  // Apply before the first React render, including the onboarding window.
  document.documentElement.style.setProperty("--activity-frame", `${ACTIVITY_FRAME_MS}ms`);
  applyMotion(preference);
  if (preference === "off") saveMotion("off");
  reducedMotion?.addEventListener("change", () => {
    if (preference === "system") applyMotion(preference);
  });
  window.addEventListener("storage", event => {
    if (event.key === MOTION_STORAGE_KEY || event.key === null) applyMotion(initialMotion());
  });
  const visibility = () => document.documentElement.toggleAttribute("data-motion-hidden", document.hidden);
  visibility();
  document.addEventListener("visibilitychange", visibility);
}
