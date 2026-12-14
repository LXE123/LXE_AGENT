import type { Eyes, Shape } from "../companions";

export const IDLE_GESTURES = [
  { name: "blink", weight: 0.60 },
  { name: "doubleBlink", weight: 0.15 },
  { name: "glanceLeft", weight: 0.10 },
  { name: "glanceRight", weight: 0.10 },
  { name: "lookUp", weight: 0.05 },
] as const;

type IdleGesture = (typeof IDLE_GESTURES)[number]["name"];
export type Gesture = IdleGesture | "hover";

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
  target: "blink" | "gaze";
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
  target: "blink", keyframes: blinkFrames, options: { duration: blinkDuration, easing: "ease-in-out" },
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

// The body owns the bounce. The expression adds its own gesture even if
// someone swaps eyes in Appearance. All tracks settle without an idle loop.
const poses: Record<Shape, string[]> = {
  l: ["none", "rotate(5deg)", "translate(-4px, -8px) rotate(-11deg)", "rotate(3deg)", "none"],
  x: ["none", "rotate(6deg) scale(1.04, .92)", "translateY(-6px) rotate(-13deg)", "rotate(-10deg)", "rotate(4deg)", "none"],
  e: ["none", "translateY(2px) scale(1.1, .88)", "translateY(-8px) rotate(-10deg)", "translateY(1px)", "translateY(-3px)", "none"],
  pudding: ["none", "translateY(5px) scale(1.14, .8)", "translateY(-11px) scale(.94, 1.1)", "scale(1.08, .9)", "scale(.96, 1.04)", "none"],
  flower: ["none", "translateY(4px) rotate(13deg)", "translateY(-8px) rotate(-14deg)", "rotate(-6deg)", "none"],
  comma: ["none", "rotate(-8deg)", "translate(5px, -7px) rotate(18deg)", "rotate(-5deg)", "none"],
};

function greeting(svg: SVGSVGElement, shape: Shape, kind: Eyes, eyes: SVGElement[], gaze: SVGElement) {
  const pose = svg.querySelector<SVGElement>(".brand-pose")!;
  const duration = kind === "sleepy" || kind === "spark" ? 1450 : 960;
  const move = (el: SVGElement, frames: string[]) =>
    el.animate(frames.map(transform => ({ transform, easing: "ease-in-out" })), { duration });
  const motions = [move(pose, poses[shape])];
  const opening = svg.querySelector<SVGElement>(".brand-opening");
  if (opening) motions.push(opening.animate([0, 1, 1, 1, 0].map(opacity => ({ opacity })), { duration }));
  if (kind === "spark") {
    const star = svg.querySelector<SVGElement>(".brand-spark")!;
    motions.push(move(star, ["none", "translate(20px, -38px) rotate(60deg)",
      "translate(32px, -44px) rotate(100deg)", "translate(30px, -41px) rotate(130deg)",
      "translate(5px, -19px) rotate(165deg)", "rotate(180deg)"]));
    motions.push(eyes[0].animate(blinkFrames, { ...blink.options, delay: 1140 }));
  } else {
    motions.push(move(gaze, ["none", "translateX(-3px)", "translateX(3px)", "none"]));
    for (const eye of eyes) motions.push(eye.animate(blinkFrames, { ...blink.options, delay: kind === "sleepy" ? 90 : 600 }));
  }
  return motions;
}

export function attachBrandMarkMotion(svg: SVGSVGElement, playful: boolean, shape: Shape, kind: Eyes): () => void {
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
        (target === "gaze" ? [gaze] : eyes).map(el => el.animate(keyframes, options)));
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
  const hello = () => play("hello");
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
  trigger.addEventListener("pointerenter", onPointerEnter);
  if (playful) trigger.addEventListener("click", hello);
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", refresh);
    media?.removeEventListener("change", refresh);
    trigger.removeEventListener("pointerenter", onPointerEnter);
    trigger.removeEventListener("click", hello);
    reset();
  };
}
