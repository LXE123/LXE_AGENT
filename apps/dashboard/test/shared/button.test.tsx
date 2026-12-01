import { describe, expect, test } from "bun:test";
import { Check, ChevronDown, Copy } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { Button, IconButton } from "../../src/shared/ui/button";

describe("Button", () => {
  test("defaults to a secondary medium button and forwards native attributes", () => {
    const html = renderToStaticMarkup(<Button className="save" aria-describedby="hint" data-id="action">Save</Button>);
    for (const value of ['type="button"', 'class="ui-button save"', 'data-variant="secondary"', 'data-size="md"',
      'aria-describedby="hint"', 'data-id="action"', '>Save</button>']) expect(html).toContain(value);
  });

  test("submit, size and variant pass through and both icons are decorative", () => {
    const html = renderToStaticMarkup(<Button type="submit" variant="primary" size="lg" icon={Check} trailingIcon={ChevronDown}>Save</Button>);
    expect(html).toContain('type="submit"');
    expect(html).toContain('data-variant="primary"');
    expect(html).toContain('data-size="lg"');
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(2);
    expect(html.match(/<svg[^>]*width="16"/g)).toHaveLength(2);
    expect(html).toContain('</svg>Save<svg');
    expect(renderToStaticMarkup(<Button icon={Check}>Save</Button>)).toContain('width="14"');
  });

  test("loading replaces the leading icon and preserves the pending label and trailing icon", () => {
    for (const icon of [Copy, undefined]) {
      const html = renderToStaticMarkup(<Button loading icon={icon} trailingIcon={ChevronDown}>Saving</Button>);
      expect(html).toContain('aria-busy="true"');
      expect(html).toContain('disabled=""');
      expect(html).toContain("ui-button-spinner");
      expect(html).not.toContain("lucide-copy");
      expect(html).toContain("</svg>Saving<svg");
    }
  });
});

describe("IconButton", () => {
  test("uses its label as accessible name and default title, with no visible text", () => {
    const html = renderToStaticMarkup(<IconButton label="Copy" icon={Copy} />);
    for (const value of ['type="button"', 'class="ui-button ui-icon-button"', 'aria-label="Copy"', 'title="Copy"',
      'data-variant="ghost"', 'data-size="md"', 'aria-hidden="true"', 'width="16"']) expect(html).toContain(value);
    expect(html.replace(/<[^>]*>/g, "")).toBe("");
  });

  test("honors an explicit title and disables its action while loading", () => {
    const html = renderToStaticMarkup(<IconButton type="submit" label="Copy" title="Copy details" icon={Copy} loading size="sm" />);
    for (const value of ['type="submit"', 'title="Copy details"', 'aria-label="Copy"', 'data-size="sm"',
      'aria-busy="true"', 'disabled=""', 'aria-hidden="true"', 'width="16"', "ui-button-spinner"]) expect(html).toContain(value);
    expect(html).not.toContain("lucide-copy");
  });
});
