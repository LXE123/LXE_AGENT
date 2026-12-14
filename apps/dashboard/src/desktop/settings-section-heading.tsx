import type { RefObject } from "react";
import { Badge, type BadgeTone } from "../shared/ui/badge";

export function DesktopSectionHeading({
  badge,
  badgeTone,
  description,
  headingRef,
  title,
}: {
  badge?: string;
  badgeTone?: BadgeTone;
  description?: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  title: string;
}) {
  return (
    <div className="desktop-section-heading">
      <div>
        <h3 ref={headingRef} tabIndex={-1}>{title}</h3>
        {description && <p>{description}</p>}
      </div>
      {badge ? <Badge tone={badgeTone} size="md">{badge}</Badge> : null}
    </div>
  );
}
