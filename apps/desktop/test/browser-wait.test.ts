import { expect, test } from "bun:test";
import type { Browser } from "../src/main/manual-tools/browsers";
import { waitForPage } from "../src/main/manual-tools/browser-wait";

function page(read: () => Promise<unknown>) {
  return {
    contents: { getURL: () => "https://example.test/", isLoadingMainFrame: () => false, executeJavaScriptInIsolatedWorld: read },
    revision: 1, snapshot: {}, ready: true,
  } as unknown as Browser;
}

const wait = (tab: Browser) => waitForPage(tab,
  { action: "wait", duration: 0.1, until_text: "done" }, new AbortController().signal, () => {});

test("only the current document can satisfy a wait, including the last check on short waits", async () => {
  let reads = 0;
  const tab = page(async () => {
    if (++reads === 1) tab.revision++;
    return { present: reads === 1, stillHere: false, truncated: false };
  });
  expect((await wait(tab)).status).toBe("not_met");
  expect(reads).toBeGreaterThanOrEqual(2);
});

test("a stalled renderer or a page that never becomes ready cannot prove absence", async () => {
  let reads = 0;
  const tab = page(() => { reads++; return new Promise(() => {}); });
  tab.ready = false;
  expect((await wait(tab)).status).toBe("not_checked");
  expect(reads).toBe(0);
  tab.ready = true;
  expect((await wait(tab)).status).toBe("not_checked");
  expect(reads).toBe(1);
});

test("failed and truncated reads preserve diagnostics and never imply disappearance", async () => {
  const failed = page(async () => { throw new Error("renderer failed token=private-value"); });
  const result = await wait(failed);
  expect(result.status).toBe("not_checked");
  expect(result.error).toContain("renderer failed");
  expect(result.error).not.toContain("private-value");
  const long = page(async () => ({ present: true, stillHere: false, truncated: true }));
  const response = await waitForPage(long, { action: "wait", until_text_gone: "loading" }, new AbortController().signal, () => {});
  expect(response.status).toBe("not_checked");
  expect(response.error).toContain("1000000");
});
