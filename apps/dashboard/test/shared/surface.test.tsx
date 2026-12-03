import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Card, CardLink, Panel } from "../../src/shared/ui/surface";

test("a panel heading labels its section and precedes its description and actions", () => {
  for (const level of [2, 3] as const) {
    const html = renderToStaticMarkup(<Panel title="Files" headingLevel={level} description="Recent exports"
      actions={<button>Refresh</button>} data-testid="files">Body</Panel>);
    const id = /aria-labelledby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain("<section ");
    expect(html).toContain(`<h${level} id="${id}">Files</h${level}><p>Recent exports</p>`);
    expect(html).toContain('<button>Refresh</button></div></header>Body</section>');
    expect(html).toContain('data-testid="files"');
  }
  expect(renderToStaticMarkup(<Panel title="Files" />)).toContain("<h2 ");
});

test("untitled panels omit the header and both surfaces forward their padding and class", () => {
  for (const padding of ["none", "sm", "md", "lg"] as const) {
    expect(renderToStaticMarkup(<Panel padding={padding} description="Description" actions="Action" className="slot">Body</Panel>))
      .toBe(`<div class="ui-panel slot" data-padding="${padding}">Body</div>`);
    expect(renderToStaticMarkup(<Card padding={padding} className="slot" />)).toContain(`class="ui-card slot" data-padding="${padding}"`);
  }
  for (const surface of [<Panel />, <Card />]) expect(renderToStaticMarkup(surface)).toContain('data-padding="md"');
  expect(renderToStaticMarkup(<Card />)).not.toContain("data-variant");
  expect(renderToStaticMarkup(<Card variant="quiet" />)).not.toContain("data-variant");
  expect(renderToStaticMarkup(<Card variant="raised" />)).toContain('data-variant="raised"');
});

test("CardLink uses a native button or a real destination", () => {
  expect(renderToStaticMarkup(<Card interactive><CardLink disabled>Open</CardLink></Card>))
    .toMatch(/data-interactive="true"><button [^>]*disabled=""[^>]*type="button">Open<\/button>/);
  expect(renderToStaticMarkup(<CardLink href="/files" target="_blank">Files</CardLink>))
    .toMatch(/<a [^>]*href="\/files"[^>]*target="_blank"[^>]*>Files<\/a>/);
});
