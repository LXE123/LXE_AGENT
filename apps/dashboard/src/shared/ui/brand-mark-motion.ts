import type { Eyes, Shape } from "../companions";
import { activityTiming, alignActivityDelay } from "./activity-motion";

export const IDLE_GESTURES = [
  { name: "blink", weight: 0.60 },
  { name: "doubleBlink", weight: 0.15 },
  { name: "glanceLeft", weight: 0.10 },
  { name: "glanceRight", weight: 0.10 },
  { name: "lookUp", weight: 0.05 },
] as const;

type IdleGesture = (typeof IDLE_GESTURES)[number]["name"];
export type Gesture = IdleGesture | "hover";
export type BrandAnimation = "idle" | "greeting" | "working";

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

interface GestureTiming {
  duration: number;
  delay?: number;
  iterations?: number;
}

interface EyeTrack {
  target: "blink" | "gaze";
  keyframes: Keyframe[];
  options: GestureTiming;
}

const blinkDuration = 240;
const blinkFrames = [
  { transform: "scaleY(1)", offset: 0, easing: "ease-in-out" },
  { transform: "scaleY(0.08)", offset: 0.3 },
  { transform: "scaleY(0.08)", offset: 0.55, easing: "ease-in-out" },
  { transform: "scaleY(1)", offset: 1 },
];
const blink: EyeTrack = {
  target: "blink", keyframes: blinkFrames, options: { duration: blinkDuration },
};
const doubleBlink: EyeTrack = {
  target: "blink",
  keyframes: [0, 360].flatMap(start => blinkFrames.map(({ transform, offset }) => ({
    transform, offset: (start + offset * blinkDuration) / 600, easing: "ease-in-out",
  }))),
  options: { duration: 600 },
};

function glance(pose: "left" | "right" | "up", hold: number): EyeTrack {
  const rest = "translate(0, 0)";
  const look = pose === "up" ? "translateY(-4px)" : `translateX(${pose === "left" ? -3 : 3}px)`;
  const duration = 200 + hold + 250;
  return {
    target: "gaze",
    keyframes: [
      { transform: rest, offset: 0, easing: "ease-in-out" },
      { transform: look, offset: 200 / duration },
      { transform: look, offset: (200 + hold) / duration, easing: "ease-in-out" },
      { transform: rest, offset: 1 },
    ],
    options: { duration },
  };
}

export function eyeGestureTracks(gesture: Gesture): EyeTrack[] {
  switch (gesture) {
    case "blink": return [blink];
    case "doubleBlink": return [doubleBlink];
    case "glanceLeft": return [glance("left", 900)];
    case "glanceRight": return [glance("right", 900)];
    case "lookUp": return [glance("up", 600)];
    case "hover": return [
      glance("right", 450),
      { ...blink, options: { ...blink.options, delay: 330 } },
    ];
  }
}

export function motionAllowed() {
  return document.visibilityState === "visible" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

// Keep rotate and scale in the same order so the browser interpolates the
// full turn, even though the first and last frames look identical.
const spin = [
  { transform: "rotate(0deg) scale(1)", offset: 0, easing: "ease-out" },
  { transform: "rotate(-18deg) scale(.93)", offset: .17, easing: "cubic-bezier(.36, 0, .22, 1)" },
  { transform: "rotate(371deg) scale(1.04)", offset: .74, easing: "ease-in-out" },
  { transform: "rotate(357deg) scale(.99)", offset: .89, easing: "ease-out" },
  { transform: "rotate(360deg) scale(1)", offset: 1 },
];

const poses: Record<Exclude<Shape, "x">, string[]> = {
  l: ["none", "rotate(5deg)", "translate(-4px, -8px) rotate(-11deg)", "rotate(3deg)", "none"],
  e: ["none", "translateY(2px) scale(1.1, .88)", "translateY(-8px) rotate(-10deg)", "translateY(1px)", "translateY(-3px)", "none"],
  pudding: ["none", "translateY(5px) scale(1.14, .8)", "translateY(-11px) scale(.94, 1.1)", "scale(1.08, .9)", "scale(.96, 1.04)", "none"],
  flower: ["none", "translateY(4px) rotate(13deg)", "translateY(-8px) rotate(-14deg)", "rotate(-6deg)", "none"],
  comma: ["none", "rotate(-8deg)", "translate(5px, -7px) rotate(18deg)", "rotate(-5deg)", "none"],
};

function animateGesture(element: SVGElement, frames: Keyframe[], { duration, delay = 0, iterations = 1 }: GestureTiming) {
  return element.animate(frames, { ...activityTiming(duration), delay: alignActivityDelay(delay), iterations });
}

function greeting(svg: SVGSVGElement, shape: Shape, kind: Eyes, eyes: SVGElement[], gaze: SVGElement) {
  const pose = svg.querySelector<SVGElement>(".brand-pose")!;
  const duration = shape === "x" ? 1050 : kind === "sleepy" || kind === "spark" ? 1450 : 960;
  const move = (el: SVGElement, frames: string[]) =>
    animateGesture(el, frames.map(transform => ({ transform, easing: "ease-in-out" })), { duration });
  const motions = [shape === "x" ? animateGesture(pose, spin, { duration }) : move(pose, poses[shape])];
  // Keep the star on the face throughout the spin, then wink on landing.
  if (shape === "x" && kind === "spark") {
    const star = svg.querySelector<SVGElement>(".brand-spark")!;
    motions.push(animateGesture(star, [
      { transform: "translateX(0) scale(1)", easing: "ease-in-out" },
      { transform: "translateX(0) scale(.8)", easing: "ease-in-out" },
      { transform: "translateX(2px) scale(1.25)", easing: "ease-in-out" },
      { transform: "translateX(0) scale(1)" },
    ], { delay: 660, duration: 390 }));
    motions.push(animateGesture(eyes[0], blinkFrames, { ...blink.options, delay: 760 }));
    return motions;
  }
  const opening = svg.querySelector<SVGElement>(".brand-opening");
  if (opening) motions.push(animateGesture(opening, [0, 1, 1, 1, 0].map(opacity => ({ opacity })), { duration }));
  if (kind === "spark") {
    const star = svg.querySelector<SVGElement>(".brand-spark")!;
    motions.push(move(star, ["none", "translate(20px, -38px) rotate(60deg)",
      "translate(32px, -44px) rotate(100deg)", "translate(30px, -41px) rotate(130deg)",
      "translate(5px, -19px) rotate(165deg)", "rotate(180deg)"]));
    motions.push(animateGesture(eyes[0], blinkFrames, { ...blink.options, delay: 1140 }));
  } else {
    motions.push(move(gaze, ["none", "translateX(-3px)", "translateX(3px)", "none"]));
    for (const eye of eyes) motions.push(animateGesture(eye, blinkFrames, { ...blink.options, delay: kind === "sleepy" ? 90 : 600 }));
  }
  return motions;
}

// Animate the whole vector image as a layer. Distances are relative to the
// displayed mark so the motion also scales with the user's font size.
function sway(...poses: string[]): Keyframe[] {
  return [...poses, poses[0]].map(transform => ({ transform, easing: "ease-in-out" }));
}

const workingPoses: Record<Shape, { duration: number; frames: Keyframe[] }> = {
  l: { duration: 2100, frames: sway(
    "translate(-2%, 1%) rotate(-5deg)", "translate(4.6%, -3.7%) rotate(15deg)",
    "translate(2.8%, 2%) rotate(8deg)", "translate(3.7%, -2%) rotate(12deg)",
  ) },
  x: { duration: 2800, frames: [
    { transform: "rotate(0deg)", easing: "cubic-bezier(.43, .1, .57, .9)" },
    { transform: "rotate(360deg)" },
  ] },
  e: { duration: 1680, frames: sway(
    "translateY(2%) rotate(-10deg)", "translateY(-5.6%) rotate(0deg)",
    "translateY(2%) rotate(9deg)", "translateY(-2.8%) rotate(0deg)",
  ) },
  pudding: { duration: 1400, frames: [
    { transform: "translateY(4.6%) scale(1.1, .88)", offset: 0, easing: "ease-in" },
    { transform: "translateY(-2.8%) scale(.94, 1.08)", offset: .16, easing: "ease-out" },
    { transform: "translateY(-10.2%) scale(1, 1)", offset: .4, easing: "ease-in" },
    { transform: "translateY(3.7%) scale(1.08, .9)", offset: .68, easing: "ease-out" },
    { transform: "translateY(-2%) scale(.98, 1.04)", offset: .82, easing: "ease-in-out" },
    { transform: "translateY(4.6%) scale(1.1, .88)", offset: 1 },
  ] },
  flower: { duration: 4200, frames: sway(
    "translateY(3.7%) rotate(-16deg) scale(.94)", "translateY(-5.6%) rotate(16deg) scale(1.04)",
  ) },
  comma: { duration: 2100, frames: sway(
    "translate(-3.7%, -3.7%) rotate(-14deg)", "translate(3.7%, -3.7%) rotate(22deg)",
  ) },
};

function working(svg: SVGSVGElement, shape: Shape) {
  const { duration, frames } = workingPoses[shape];
  const loop = animateGesture(svg, frames, { duration, iterations: Infinity });
  // Use the document clock so moving between a tool group and the text tail
  // remounts the mark at the same point in its cycle.
  loop.startTime = 0;
  return loop;
}

export function attachBrandMarkMotion(svg: SVGSVGElement, mode: BrandAnimation, shape: Shape, kind: Eyes): () => void {
  const trigger = svg.closest("button") ?? svg;
  const eyes = Array.from(svg.querySelectorAll<SVGElement>(".brand-eye"));
  const gaze = svg.querySelector<SVGElement>(".brand-gaze")!;
  const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let previous: IdleGesture | undefined;
  let lastHover = -Infinity;
  let timer: ReturnType<typeof setTimeout>;
  let running: Animation[] = [];
  let visible = true;

  function reset() {
    clearTimeout(timer);
    for (const animation of running) animation.cancel();
    running = [];
    svg.removeAttribute("data-greeting");
  }

  function schedule() {
    clearTimeout(timer);
    if (!visible || !motionAllowed()) return;
    if (mode === "working") {
      running = [working(svg, shape)];
      return;
    }
    timer = setTimeout(() => {
      previous = pickIdleGesture(previous, Math.random);
      play(previous);
    }, 3000 + Math.random() * 4000);
  }

  function play(gesture: Gesture | "hello") {
    if (!visible || !motionAllowed()) return;
    reset();
    if (gesture === "hello") svg.setAttribute("data-greeting", "");
    const active = running = gesture === "hello" ? greeting(svg, shape, kind, eyes, gaze)
      : eyeGestureTracks(gesture).flatMap(({ target, keyframes, options }) =>
        (target === "gaze" ? [gaze] : eyes).map(el => animateGesture(el, keyframes, options)));
    void Promise.allSettled(active.map(animation => animation.finished)).then(() => {
      if (active !== running) return;
      running = [];
      svg.removeAttribute("data-greeting");
      schedule();
    });
  }

  function onPointerEnter() {
    const now = performance.now();
    if (running.length || now - lastHover < 2000) return;
    lastHover = now;
    play("hover");
  }
  const hello = () => {
    if (shape === "x" && svg.hasAttribute("data-greeting")) return;
    play("hello");
  };
  const refresh = () => { reset(); schedule(); };
  const observer = new IntersectionObserver(([entry]) => {
    if (visible === entry.isIntersecting) return;
    visible = entry.isIntersecting;
    refresh();
  });
  observer.observe(svg);
  schedule();
  document.addEventListener("visibilitychange", refresh);
  media?.addEventListener("change", refresh);
  if (mode !== "working") trigger.addEventListener("pointerenter", onPointerEnter);
  if (mode === "greeting") trigger.addEventListener("click", hello);
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", refresh);
    media?.removeEventListener("change", refresh);
    trigger.removeEventListener("pointerenter", onPointerEnter);
    trigger.removeEventListener("click", hello);
    reset();
  };
}
