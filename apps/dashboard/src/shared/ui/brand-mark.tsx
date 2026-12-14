import { memo, useEffect, useRef, useSyncExternalStore } from "react";
import {
  DEFAULT_LOOKS, SHAPES, useCompanions, type Eyes, type Look, type Pigment, type Shape,
} from "../companions";
import {
  BRAND_MARK_BODY_COLOR, BRAND_MARK_BODY_PATH, BRAND_MARK_EYE_COLOR, BRAND_MARK_EYE_PATHS,
  BRAND_MARK_FACE, BRAND_MARK_TILT, BRAND_MARK_VIEW_BOX,
} from "./brand-mark-geometry";
import { useUiText } from "../i18n";
import { Button } from "./button";
import { alignActivityDelay } from "./activity-motion";
import { attachBrandMarkMotion, type BrandAnimation } from "./brand-mark-motion";
import "./brand-mark.css";

export const pigments: Record<Pigment, string> = {
  blue: "light-dark(#3459fc, #4868ff)", orange: BRAND_MARK_BODY_COLOR, pink: "#ff488c",
  gold: "#ffbd16", ink: "light-dark(#131318, #fffef9)", lime: "light-dark(#b6e926, #c2f63f)",
};

const shapes = {
  l: "M-45 15 C-46 4 -46 -17 -43 -28 C-40 -42 -30 -48 -17 -48 C1 -48 10 -39 10 -24 L9 3 C17 2 25 1 32 3 C45 6 49 15 48 25 C47 39 38 45 23 46 Q3 48 -19 46 C-37 45 -45 35 -45 15 Z",
  x: BRAND_MARK_BODY_PATH,
  e: "M-45 23 Q-47 0 -45 -23 C-44 -40 -36 -46 -19 -47 Q1 -49 26 -47 C38 -46 44 -41 44 -31 C44 -21 37 -17 27 -17 L12 -17 Q8 -17 8 -14 Q8 -11 12 -11 L23 -11 C34 -11 40 -7 40 1 C40 9 34 13 23 13 L12 13 Q8 13 8 16 Q8 19 12 19 L30 19 C41 19 46 24 46 32 C46 43 38 47 26 48 Q3 49 -19 47 C-36 46 -44 40 -45 23 Z",
  pudding: "M-50 20 C-49 5 -41 -14 -32 -29 C-22 -45 -5 -47 12 -41 C10 -28 24 -19 36 -24 C44 -11 52 11 50 25 C48 41 27 43 1 43 C-24 43 -51 42 -50 20 Z",
  flower: "M-13 -37 C-5 -54 18 -54 23 -34 C40 -44 56 -19 40 -5 C60 4 49 30 30 28 C31 48 3 55 -6 37 C-21 53 -45 39 -36 19 C-59 16 -55 -13 -37 -15 C-48 -33 -27 -49 -13 -37 Z",
  comma: "M-44 -7 C-43 -33 -21 -49 3 -48 C29 -47 44 -31 44 -6 C44 25 21 47 -6 49 C-12 50 -15 45 -10 41 Q-1 34 2 26 C-24 32 -45 18 -44 -7 Z",
};

// Each silhouette has its own optical centre, tilt and room for the eyes.
const faces = {
  l: [-17, -14, .80, -5], x: BRAND_MARK_FACE, e: [-15, 0, .85, 0],
  pudding: [-6, 4, 1, -6], flower: [2, -2, .97, 7], comma: [5, -10, 1.03, -8],
} as const;
const tilts = { l: -7, x: BRAND_MARK_TILT, e: 5, pudding: -5, flower: 5.6, comma: -8 };

function Eye({ kind, right, pupil }: { kind: Eyes; right: boolean; pupil: string }) {
  switch (kind) {
    case "spark": return <>
      {right && <ellipse className="brand-opening" rx="6" ry="9" opacity="0" />}
      <path className={right ? "brand-spark" : undefined} d={BRAND_MARK_EYE_PATHS[right ? 1 : 0]}
        stroke={right ? pupil : undefined} strokeWidth="2.5" paintOrder="stroke" />
    </>;
    case "peek":
    case "sleepy": {
      const sleepy = kind === "sleepy" && !right;
      return <>
        {sleepy && <ellipse className="brand-opening" rx="11" ry="13" opacity="0" />}
        {sleepy ? <path d="M-11 -2H11C11 18 -11 18 -11 -2Z" /> :
          <ellipse rx="11" ry={kind === "peek" ? 16 : 13} />}
        <ellipse cx={kind === "peek" ? 2 : -1.5} cy={sleepy ? 3 : -1} rx="5" ry={sleepy ? 4.5 : 6.5} fill={pupil} />
      </>;
    }
    case "dots": return <ellipse cy={right ? -2 : 1} rx={right ? 5 : 6.5} ry={right ? 7.5 : 9.5} />;
    case "smile": return <path d="M-7 4Q0 -10 7 4" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />;
    case "squeeze": return <path d={right ? "M5 -8L-5 0L5 8" : "M-5 -8L5 0L-5 8"}
      stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />;
  }
}

function EyesArt({ kind, pupil }: { kind: Eyes; pupil: string }) {
  return <g className="brand-gaze">
    {[-13, 13].map(offset => <g key={offset} transform={`translate(${offset} 0)`}>
      <g className="brand-eye"><Eye kind={kind} right={offset > 0} pupil={pupil} /></g>
    </g>)}
  </g>;
}

export function EyeSample({ eyes }: { eyes: Eyes }) {
  return <svg viewBox="-30 -20 60 40" aria-hidden="true" fill="currentColor">
    <EyesArt kind={eyes} pupil="var(--surface)" />
  </svg>;
}

function Character({ shape, look = DEFAULT_LOOKS[shape], small }: { shape: Shape; look?: Look; small?: boolean }) {
  const { color, eyes } = look;
  const body = pigments[color];
  const foreground = color === "ink" ? "light-dark(#fffef9, #131318)"
    : color === "gold" || color === "lime" ? "#141319" : BRAND_MARK_EYE_COLOR;
  const [x, y, scale, angle] = faces[shape];
  const smallScale = shape === "x" || shape === "e" ? 1.06 : 1.12;
  return <g transform={`rotate(${tilts[shape]})`}>
    <path d={shapes[shape]} fill={body} />
    <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${scale * (small ? smallScale : 1)})`}
      color={foreground} fill={foreground}>
      <EyesArt kind={eyes} pupil={body} />
    </g>
  </g>;
}

interface BrandMarkProps {
  className?: string;
  title?: string;
  animation?: BrandAnimation;
  small?: boolean;
  shape?: Shape;
  look?: Look;
}

export const BrandMark = memo(function BrandMark({
  className, title, animation, shape = "x", look = DEFAULT_LOOKS[shape], small,
}: BrandMarkProps) {
  const mark = useRef<SVGSVGElement>(null);
  const { motion } = useCompanions();
  useEffect(() => {
    if (motion && animation && mark.current) return attachBrandMarkMotion(mark.current, animation, shape, look.eyes);
  }, [motion, animation, look.eyes, shape]);

  return (
    <svg ref={mark} aria-hidden={title ? undefined : true} aria-label={title || undefined}
      className={className ? `brand-mark ${className}` : "brand-mark"}
      data-shape={shape} data-eyes={look.eyes} data-color={look.color}
      role={title ? "img" : undefined} viewBox={BRAND_MARK_VIEW_BOX} xmlns="http://www.w3.org/2000/svg">
      <g className="brand-pose"><Character shape={shape} look={look} small={small} /></g>
    </svg>
  );
});

export function ProgressCompanion({ running }: { running: boolean }) {
  const { selected, looks } = useCompanions();
  return <span className="progress-companion">
    <BrandMark animation={running ? "working" : undefined} shape={selected} look={looks[selected]} small />
  </span>;
}

const reducedMotion = typeof window !== "undefined" ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : undefined;
function subscribeReducedMotion(notify: () => void) {
  reducedMotion?.addEventListener("change", notify);
  return () => reducedMotion?.removeEventListener("change", notify);
}
const isReduced = () => Boolean(reducedMotion?.matches);

export function Greeting() {
  const t = useUiText().desktop.companion;
  const { motion, selected, looks } = useCompanions();
  const reduced = useSyncExternalStore(subscribeReducedMotion, isReduced, () => false);
  if (!motion || reduced) return <BrandMark shape={selected} look={looks[selected]} />;
  return <Button variant="plain" aria-label={t.greet(t.shapes[selected])}>
    <BrandMark animation="greeting" shape={selected} look={looks[selected]} />
  </Button>;
}

// The wordmark and group portrait always wear the six original outfits.
const word = [[-112, 3, 1], [0, -3, 1.06], [109, 1, .98]];
const family = [[-57, -48, .94], [50, -45, .97], [162, 1, .93], [-36, 53, 1.02], [-152, 27, 1.02], [70, 55, .91]];
export function BrandFamily({ together = false, title }: { together?: boolean; title: string }) {
  const { motion } = useCompanions();
  return <svg key={String(together)} className="brand-family" role="img" aria-label={title}
    data-motion={motion} viewBox={together ? "-222 -120 444 240" : "-180 -69 360 138"}>
    {(together ? family : word).map(([x, y, k], i) =>
      <g key={SHAPES[i]} transform={`translate(${x} ${y}) scale(${k})`}>
        <g className="brand-pose" style={{ animationDelay: `${alignActivityDelay(i * 65)}ms` }}><Character shape={SHAPES[i]} /></g>
      </g>)}
  </svg>;
}
