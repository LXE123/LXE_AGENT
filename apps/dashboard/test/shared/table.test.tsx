import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Table } from "../../src/shared/ui/table";

const rows = <>
  <thead><tr><th scope="col">Tool</th><th scope="col" data-numeric>Calls</th></tr></thead>
  <tbody><tr><td>Search</td><td data-numeric>12</td></tr></tbody>
</>;

test("Table names the native table and preserves scoped headers and numeric cells", () => {
  const html = renderToStaticMarkup(<Table label="Tool usage">{rows}</Table>);
  expect(html).toContain('<table class="ui-table" aria-label="Tool usage">');
  expect(html).toContain('<th scope="col">Tool</th><th scope="col" data-numeric="true">Calls</th>');
  expect(html).toContain('<td>Search</td><td data-numeric="true">12</td>');
  expect(html).not.toMatch(/data-sticky-header|max-height|min-width/);
});

test("Table caps the scroller, sizes the table and opts in to a sticky header independently", () => {
  const html = renderToStaticMarkup(<Table label="Tool usage" className="results" stickyHeader maxHeight={360} minWidth={720}>{rows}</Table>);
  expect(html).toContain('<div class="ui-table-scroll results" style="max-height:360px">');
  expect(html).toMatch(/<table [^>]*data-sticky-header="true"[^>]*style="min-width:720px">/);
  expect(renderToStaticMarkup(<Table label="Tool usage" maxHeight="12rem">{rows}</Table>)).not.toContain("data-sticky-header");
});
