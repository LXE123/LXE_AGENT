import { expect, test } from "bun:test";
import { Inbox } from "lucide-react";
import { renderToStaticMarkup as render } from "react-dom/server";
import { I18nContext, UI_TEXT } from "../../src/shared/i18n";
import { ICON } from "../../src/shared/icon-size";
import { EmptyState, InlineError, LoadingState } from "../../src/shared/ui/feedback";
import { Spinner } from "../../src/shared/ui/spinner";

test("Spinner has a named status or a decorative arc at each size", () => {
  for (const size of ["xs", "sm", "md", "lg"] as const) {
    const named = render(<Spinner size={size} label="Reading files" className="file-progress" />);
    for (const part of ['role="status"', 'aria-label="Reading files"', "file-progress", 'stroke="currentColor"',
      `width="${ICON[size]}"`, `height="${ICON[size]}"`]) expect(named).toContain(part);
    expect(named).not.toContain("aria-hidden");
  }
  const silent = render(<Spinner />);
  expect(silent).toContain('aria-hidden="true"');
  expect(silent).not.toMatch(/role=|aria-label=/);
});

test("EmptyState renders an optional title, decorative icon, explanation and action", () => {
  const block = render(<EmptyState icon={Inbox} title="No files" action={<button>Upload</button>}>Choose a file.</EmptyState>);
  for (const part of ['data-layout="block"', `width="${ICON.xl}"`, 'aria-hidden="true"', "<p class=\"ui-empty-title\">No files</p>",
    "Choose a file.", "<button>Upload</button>"]) expect(block).toContain(part);
  const inline = render(<EmptyState layout="inline" icon={Inbox}>No matches</EmptyState>);
  expect(inline).toContain('data-layout="inline"');
  expect(inline).toContain(`width="${ICON.md}"`);
  expect(inline).not.toMatch(/<h2|ui-empty-title|<button/);
});

test("LoadingState announces the localized default or supplied text once", () => {
  for (const lang of ["zh", "en"] as const) {
    const html = render(<I18nContext.Provider value={UI_TEXT[lang]}><LoadingState /></I18nContext.Provider>);
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).toContain('data-layout="block"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain(lang === "zh" ? "加载中…" : "Loading…");
  }
  const custom = render(<LoadingState layout="inline">Reading directory</LoadingState>);
  expect(custom).toContain('data-layout="inline"');
  expect(custom).toContain("Reading directory");
});

test("InlineError preserves diagnostic children, including whitespace, escapes and long lines", () => {
  const error = "  EACCES: <private> & file\n\n  /" + "long-path/".repeat(150);
  const html = render(<InlineError>{error}</InlineError>);
  expect(html).toContain('role="alert"');
  expect(html).toContain(">" + error.replace("<private> &", "&lt;private&gt; &amp;") + "</div>");
  expect(html).not.toContain("<button");
  const quiet = render(<InlineError role="none" onRetry={() => {}} retryLabel="Retry file"><pre>{error}</pre></InlineError>);
  expect(quiet).not.toContain("role=");
  expect(quiet).toContain(render(<pre>{error}</pre>));
  expect(quiet).toContain('data-variant="ghost"');
  expect(quiet).toContain(">Retry file</button>");
  expect(render(<InlineError onRetry={() => {}}>error</InlineError>)).toContain(">重试</button>");
});
