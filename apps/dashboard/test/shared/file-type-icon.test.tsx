import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ICON } from "../../src/shared/icon-size";
import { FileTypeIcon, fileTypeForName } from "../../src/shared/ui/file-type-icon";

test("the same file resolves from a file card, workspace reference or desktop path", () => {
  for (const name of ["订单.XlSm", "工作区/12.31/订单.xlsm", "C:\\reports\\订单.XLSM"]) {
    expect(fileTypeForName(name)).toBe("spreadsheet");
  }
  expect(fileTypeForName("a.b/源码.d.ts")).toBe("typescript");
  expect(fileTypeForName("src/module.mts")).toBe("typescript");
  expect(fileTypeForName("data.tar.gz")).toBe("archive");
  expect(fileTypeForName("app/.env.local")).toBe("config");
  expect(fileTypeForName("src/.gitignore")).toBe("git");
  expect(fileTypeForName("Dockerfile")).toBe("docker");
  for (const name of ["README", "pdf", "book.xlsx.bak", ".png", ".DS_Store", "foo.", "src.jsx/LICENSE", "x.constructor"]) {
    expect(fileTypeForName(name)).toBe("file");
  }
});

test("well-known formats use stroke colors and generic files inherit the surrounding color", () => {
  for (const [name, tone] of [
    ["report.docx", "blue"], ["sales.xlsx", "green"], ["talk.pptx", "orange"],
    ["contract.pdf", "red"], ["main.js", "gold"], ["app.ts", "blue"], ["main.py", "blue"],
  ] as const) {
    const html = renderToStaticMarkup(<FileTypeIcon name={name} />);
    expect(html).toContain(`data-ink="${tone}"`);
    expect(html).toContain('fill="none"');
    expect(html).toContain('aria-hidden="true"');
  }
  for (const name of ["photo.png", "movie.mp4", "package.zip", "unknown"]) {
    const html = renderToStaticMarkup(<FileTypeIcon name={name} size={ICON.sm} />);
    expect(html).not.toContain("data-ink");
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain(`width="${ICON.sm}"`);
  }
});

test("file icons distinguish videos, animated images and unknown files", () => {
  expect(renderToStaticMarkup(<FileTypeIcon name="clip" />)).toContain('data-file-type="file"');
  expect(renderToStaticMarkup(<FileTypeIcon name="clip.mp4" />)).toContain('data-file-type="video"');
  expect(renderToStaticMarkup(<FileTypeIcon name="motion.gif" />)).toContain('data-file-type="gif"');
});
