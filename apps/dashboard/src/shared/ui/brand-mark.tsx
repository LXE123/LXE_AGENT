import { useEffect, useRef } from "react";

import {
  BRAND_MARK_BODY_COLOR,
  BRAND_MARK_BODY_PATH,
  BRAND_MARK_EYE_COLOR,
  BRAND_MARK_EYE_PATH,
  BRAND_MARK_EYE_POSES,
  BRAND_MARK_VIEW_BOX,
} from "./brand-mark-geometry";
import { attachBrandMarkMotion } from "./brand-mark-motion";

export interface BrandMarkProps {
  className?: string;
  title?: string;
  /** Play idle gestures and react when the pointer enters the mark's button. */
  animated?: boolean;
}

const restTransforms = BRAND_MARK_EYE_POSES.rest.map(matrix => `matrix(${matrix.map(n => n.toFixed(4)).join(" ")})`);

/** The approved LXE Agent application mark shared by every Renderer surface. */
export function BrandMark({ className, title, animated = false }: BrandMarkProps) {
  const mark = useRef<SVGSVGElement>(null);

  useEffect(() => {
    if (animated && mark.current) return attachBrandMarkMotion(mark.current);
  }, [animated]);

  return (
    <svg
      ref={mark}
      aria-hidden={title ? undefined : true}
      aria-label={title || undefined}
      className={className ? `brand-mark ${className}` : "brand-mark"}
      role={title ? "img" : undefined}
      viewBox={BRAND_MARK_VIEW_BOX}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d={BRAND_MARK_BODY_PATH} fill={BRAND_MARK_BODY_COLOR} />
      {restTransforms.map(transform => (
        <g key={transform} transform={transform}>
          <path
            d={BRAND_MARK_EYE_PATH}
            fill={BRAND_MARK_EYE_COLOR}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        </g>
      ))}
    </svg>
  );
}
