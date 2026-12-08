import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Tabs, ViewNav } from "../../src/shared/ui/tabs";

const items = [{ id: "a", label: "Files" }, { id: "b", label: "Tools", adornment: <i role="img" aria-label="Unsaved" /> }];
const noop = () => {};

test("each tab controls its own list's panel, labelled by the selected tab", () => {
  const pair = (value: string) => <Tabs label="Workspace" value={value} items={items} onValueChange={noop}>Contents</Tabs>;
  const html = renderToStaticMarkup(<>{pair("a")}{pair("b")}</>);
  const lists = html.split('role="tablist" aria-label="Workspace"').slice(1);
  expect(lists).toHaveLength(2);
  const ids: string[] = [];
  lists.forEach((list, index) => {
    const panel = /role="tabpanel" id="([^"]+)" aria-labelledby="([^"]+)">Contents/.exec(list)!;
    const buttons = [...list.matchAll(/<button ([^>]+)>/g)];
    expect(buttons).toHaveLength(2);
    buttons.forEach(([, attrs], i) => {
      const id = /id="([^"]+)"/.exec(attrs!)![1]!;
      ids.push(id);
      expect(attrs).toContain('role="tab"');
      expect(attrs).toContain(`aria-controls="${panel[1]}"`);
      expect(attrs).toContain(`aria-selected="${i === index}"`);
      expect(attrs).toContain(`tabindex="${i === index ? 0 : -1}"`);
      if (i === index) expect(panel[2]).toBe(id);
    });
    expect(list).toContain('Tools<i role="img" aria-label="Unsaved"');
    ids.push(panel[1]!);
  });
  expect(new Set(ids).size).toBe(ids.length);
});

test("ViewNav identifies exactly one current page and keeps native buttons", () => {
  for (const item of items) {
    const html = renderToStaticMarkup(<ViewNav label="Directory" value={item.id} onSelect={noop} items={items} />);
    expect(html).toContain('<nav aria-label="Directory"');
    expect(html.match(/<button /g)).toHaveLength(2);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain(`aria-current="page">${item.label}</button>`);
    expect(html).not.toMatch(/tabindex|role="tab/);
  }
});
