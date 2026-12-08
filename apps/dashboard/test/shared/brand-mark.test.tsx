import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { BrandMark } from "../../src/shared/ui/brand-mark";

describe("BrandMark", () => {
  test("draws the application mark inline with an accessible name when titled", () => {
    const labelled = renderToStaticMarkup(<BrandMark title="LXE Agent" />);
    const decorative = renderToStaticMarkup(<BrandMark className="extra" />);

    expect(labelled).toStartWith("<svg");
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="LXE Agent"');
    expect(labelled).toContain('viewBox="10 10 100 100"');
    expect(labelled).toContain('fill="#EE7130"');
    expect(labelled.match(/fill="#FFF4E8"/g)).toHaveLength(2);
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain("role=");
    expect(decorative).toContain('class="brand-mark extra"');
  });

  test("enabling gestures preserves the static markup", () => {
    expect(renderToStaticMarkup(<BrandMark animated />)).toBe(renderToStaticMarkup(<BrandMark />));
  });
});
