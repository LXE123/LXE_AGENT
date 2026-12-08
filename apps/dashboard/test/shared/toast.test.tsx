import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Toast } from "../../src/shared/ui/toast";

test("a toast has one tone-appropriate announcement and a labelled dismiss button", () => {
  for (const tone of ["success", "danger", "neutral"] as const) {
    const html = renderToStaticMarkup(<Toast tone={tone} dismissLabel="Close result" onDismiss={() => {}}>File result</Toast>);
    expect(html.match(/role="(?:status|alert)"/g)).toEqual([`role="${tone === "danger" ? "alert" : "status"}"`]);
    expect(html).toContain('aria-label="Close result"');
    expect(html).toContain("File result");
  }
});
