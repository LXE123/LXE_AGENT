import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { DEFAULT_LOOKS, SHAPES } from "../../src/shared/companions";
import { BrandMark, BrandFamily } from "../../src/shared/ui/brand-mark";

describe("BrandMark", () => {
  test("draws the application mark inline with an accessible name when titled", () => {
    const labelled = renderToStaticMarkup(<BrandMark title="LXE Agent" />);
    const decorative = renderToStaticMarkup(<BrandMark className="extra" />);

    expect(labelled).toStartWith("<svg");
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="LXE Agent"');
    expect(labelled).toContain('viewBox="-54 -54 108 108"');
    expect(labelled).toContain('fill="#FF511C"');
    expect(labelled.match(/fill="#FFFEF9"/g)).toHaveLength(1);
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain("role=");
    expect(decorative).toContain('class="brand-mark extra"');
  });

  test("all six silhouettes have distinct default outfits and share the wordmark", () => {
    const marks = SHAPES.map(shape => renderToStaticMarkup(<BrandMark shape={shape} />));
    expect(new Set(marks.map(mark => mark.match(/<path d="([^"]+)"/)?.[1])).size).toBe(6);
    expect(new Set(Object.values(DEFAULT_LOOKS).map(look => look.eyes)).size).toBe(6);
    const portrait = renderToStaticMarkup(<BrandFamily title="LXE" together />);
    const wordmark = renderToStaticMarkup(<BrandFamily title="LXE" />);
    expect(portrait.match(/class="brand-pose"/g)).toHaveLength(6);
    expect(wordmark.match(/class="brand-pose"/g)).toHaveLength(3);
    marks.forEach((mark, index) => {
      const outline = mark.match(/<path d="([^"]+)"/)![1];
      expect(portrait).toContain(outline);
      expect(wordmark.includes(outline)).toBe(index < 3);
    });
  });

  test("enabling gestures preserves the static markup", () => {
    for (const animation of ["idle", "greeting", "working"] as const) {
      expect(renderToStaticMarkup(<BrandMark animation={animation} />)).toBe(renderToStaticMarkup(<BrandMark />));
    }
  });
});
