import { useEffect, useRef } from "react";

import {
  BRAND_MARK_BODY_COLOR,
  BRAND_MARK_BODY_PATH,
  BRAND_MARK_EYE_COLOR,
  BRAND_MARK_EYE_PATH,
  BRAND_MARK_EYE_TRANSFORMS,
  BRAND_MARK_VIEW_BOX,
} from "./brand-mark-geometry";

export interface BrandMarkProps {
  className?: string;
  title?: string;
  /** Blink now and then while the page is visible. Off for static surfaces. */
  blink?: boolean;
}

// Same blink as the mascot prototype: the eyes squash to a slit and reopen.
// Each blink is a short one-off animation, so nothing runs between blinks.
const BLINK_KEYFRAMES: Keyframe[] = [
  { transform: "scaleY(1)" },
  { transform: "scaleY(0.08)", offset: 0.3 },
  { transform: "scaleY(0.08)", offset: 0.55 },
  { transform: "scaleY(1)" },
];
const BLINK_DURATION_MS = 240;
const BLINK_GAP_MIN_MS = 3000;
const BLINK_GAP_SPREAD_MS = 4000;

/** The approved LXE Agent application mark shared by every Renderer surface. */
export function BrandMark({ className, title, blink = false }: BrandMarkProps) {
  const eyes = useRef<(SVGPathElement | null)[]>([]);

  useEffect(() => {
    if (!blink) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        if (document.visibilityState === "visible" && !reduced) {
          for (const eye of eyes.current) eye?.animate(BLINK_KEYFRAMES, { duration: BLINK_DURATION_MS, easing: "ease-in-out" });
        }
        schedule();
      }, BLINK_GAP_MIN_MS + Math.random() * BLINK_GAP_SPREAD_MS);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [blink]);

  return (
    <svg
      aria-hidden={title ? undefined : true}
      aria-label={title || undefined}
      className={className ? `brand-mark ${className}` : "brand-mark"}
      role={title ? "img" : undefined}
      viewBox={BRAND_MARK_VIEW_BOX}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d={BRAND_MARK_BODY_PATH} fill={BRAND_MARK_BODY_COLOR} />
      {BRAND_MARK_EYE_TRANSFORMS.map((transform, index) => (
        <g key={transform} transform={transform}>
          <path
            ref={(eye) => { eyes.current[index] = eye; }}
            d={BRAND_MARK_EYE_PATH}
            fill={BRAND_MARK_EYE_COLOR}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        </g>
      ))}
    </svg>
  );
}
