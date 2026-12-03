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
      expect(html).toContain("ui-spinner");
      expect(html).not.toContain("lucide-copy");
      expect(html).toContain("</svg>Saving<svg");
    }
  });
});

describe("IconButton", () => {
  test("shows the name visually without repeating it as a description", () => {
    const html = renderToStaticMarkup(<IconButton label="Copy" icon={Copy} />);
    const [button, bubble] = html.split("</button>");
    for (const value of ['type="button"', 'class="ui-button ui-icon-button"', 'aria-label="Copy"',
      'data-variant="ghost"', 'data-size="md"', 'aria-hidden="true"', 'width="16"']) expect(button).toContain(value);
    expect(button.replace(/<[^>]*>/g, "")).toBe("");
    expect(button).not.toMatch(/title=|aria-describedby=/);
    expect(bubble).toContain('popover="hint"');
    expect(bubble).toContain('aria-hidden="true">Copy</div>');
  });

  test("adds a description to existing help and preserves the disabled loading action", () => {
    const html = renderToStaticMarkup(<IconButton type="submit" label="Copy" tooltip="Copy details" icon={Copy}
      aria-describedby="existing" loading size="sm" />);
    const id = /<div[^>]* id="([^"]+)"[^>]* role="tooltip">Copy details<\/div>/.exec(html)?.[1];
    expect(id).toBeDefined();
    for (const value of ['type="submit"', 'aria-label="Copy"', 'aria-describedby="existing ' + id + '"', 'data-size="sm"',
      'aria-busy="true"', 'disabled=""', 'aria-hidden="true"', 'width="16"', "ui-spinner"]) expect(html).toContain(value);
    expect(html).not.toMatch(/title=|lucide-copy/);
  });

  test("tooltip=false keeps the accessible name and existing description", () => {
    const html = renderToStaticMarkup(<IconButton label="Copy" tooltip={false} icon={Copy} aria-describedby="existing" />);
    expect(html).toContain('aria-label="Copy"');
    expect(html).toContain('aria-describedby="existing"');
    expect(html).not.toMatch(/title=|ui-tooltip|popover=/);
  });
});
