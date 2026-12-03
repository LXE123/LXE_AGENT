import { BRAND_MARK_EYE_POSES } from "./brand-mark-geometry";

export const IDLE_GESTURES = [
  { name: "blink", weight: 0.60 },
  { name: "doubleBlink", weight: 0.15 },
  { name: "glanceLeft", weight: 0.10 },
  { name: "glanceRight", weight: 0.10 },
  { name: "lookUp", weight: 0.05 },
] as const;

type IdleGesture = (typeof IDLE_GESTURES)[number]["name"];
type Gesture = IdleGesture | "hover";

export function pickIdleGesture(previous: IdleGesture | undefined, random: () => number): IdleGesture {
  const eligible = IDLE_GESTURES.filter(({ name }) => name === "blink" || name !== previous);
  const roll = random() * eligible.reduce((sum, { weight }) => sum + weight, 0);
  let threshold = 0;
  for (const { name, weight } of eligible) {
    threshold += weight;
    if (roll < threshold) return name;
  }
  return eligible[eligible.length - 1].name;
}

interface EyeTrack {
  target: "path" | "group";
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
}

const blinkDuration = 240;
const blinkFrames = [
  { transform: "scaleY(1)", offset: 0 },
  { transform: "scaleY(0.08)", offset: 0.3 },
  { transform: "scaleY(0.08)", offset: 0.55 },
  { transform: "scaleY(1)", offset: 1 },
];
const blink: EyeTrack = {
  target: "path", keyframes: blinkFrames, options: { duration: blinkDuration, easing: "ease-in-out" },
};
const doubleBlink: EyeTrack = {
  target: "path",
  keyframes: [0, 360].flatMap(start => blinkFrames.map(({ transform, offset }) => ({
    transform, offset: (start + offset * blinkDuration) / 600, easing: "ease-in-out",
  }))),
  options: { duration: 600 },
};

function glance(pose: "left" | "right" | "up", eye: number, hold: number): EyeTrack {
  const rest = `matrix(${BRAND_MARK_EYE_POSES.rest[eye].join(", ")})`;
  const look = `matrix(${BRAND_MARK_EYE_POSES[pose][eye].join(", ")})`;
  const duration = 200 + hold + 250;
  return {
    target: "group",
    keyframes: [
      { transform: rest, offset: 0, easing: "ease-in-out" },
      { transform: look, offset: 200 / duration },
      { transform: look, offset: (200 + hold) / duration, easing: "ease-in-out" },
      { transform: rest, offset: 1 },
    ],
    options: { duration },
  };
}

export function eyeGestureTracks(gesture: Gesture, eye: number): EyeTrack[] {
  switch (gesture) {
    case "blink": return [blink];
    case "doubleBlink": return [doubleBlink];
    case "glanceLeft": return [glance("left", eye, 900)];
    case "glanceRight": return [glance("right", eye, 900)];
    case "lookUp": return [glance("up", eye, 600)];
    case "hover": return [
      glance("right", eye, 450),
      { ...blink, options: { ...blink.options, delay: 330 } },
    ];
  }
}

export function attachBrandMarkMotion(svg: SVGSVGElement): () => void {
  const hoverTarget = svg.closest("button") ?? svg;
  const eyes = Array.from(svg.querySelectorAll("g"), group => ({ group, path: group.querySelector("path")! }));
  let previous: IdleGesture | undefined;
  let lastHover = -Infinity;
  let timer: ReturnType<typeof setTimeout>;
  let running: Animation[] = [];
  let disposed = false;

  function motionAllowed() {
    return document.visibilityState === "visible" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  }

  function schedule() {
    timer = setTimeout(() => {
      if (!motionAllowed()) {
        schedule();
        return;
      }
      previous = pickIdleGesture(previous, Math.random);
      play(previous);
    }, 3000 + Math.random() * 4000);
  }

  function play(gesture: Gesture) {
    clearTimeout(timer);
    running = eyes.flatMap((eye, index) => eyeGestureTracks(gesture, index).map(
      ({ target, keyframes, options }) => eye[target].animate(keyframes, options),
    ));
    void Promise.allSettled(running.map(animation => animation.finished)).then(() => {
      running = [];
      if (!disposed) schedule();
    });
  }

  function onPointerEnter() {
    const now = performance.now();
    if (running.length || now - lastHover < 2000 || !motionAllowed()) return;
    lastHover = now;
    play("hover");
  }

  hoverTarget.addEventListener("pointerenter", onPointerEnter);
  schedule();
  return () => {
    disposed = true;
    clearTimeout(timer);
    hoverTarget.removeEventListener("pointerenter", onPointerEnter);
    for (const animation of running) animation.cancel();
  };
}
