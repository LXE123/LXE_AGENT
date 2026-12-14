import { useSyncExternalStore } from "react";
import { initialMotion, MOTION_STORAGE_KEY } from "./appearance";
import { ACTIVITY_FRAME_MS } from "./ui/activity-motion";

let enabled = initialMotion();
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

function applyMotion(value: boolean) {
  enabled = value;
  document.documentElement.dataset.motion = value ? "on" : "off";
  if (!value) for (const transition of transitions) transition.cancel();
  for (const notify of listeners) notify();
}

function saveMotion(value: boolean) {
  try { window.localStorage.setItem(MOTION_STORAGE_KEY, value ? "on" : "off"); }
  catch { /* The preference is still usable in this window. */ }
}

export function setMotion(value: boolean) {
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
  applyMotion(enabled);
  if (!enabled) saveMotion(false);
  window.addEventListener("storage", event => {
    if (event.key === MOTION_STORAGE_KEY || event.key === null) applyMotion(initialMotion());
  });
  const visibility = () => document.documentElement.toggleAttribute("data-motion-hidden", document.hidden);
  visibility();
  document.addEventListener("visibilitychange", visibility);
}
