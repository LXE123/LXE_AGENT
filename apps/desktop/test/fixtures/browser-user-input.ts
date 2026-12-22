import assert from "node:assert/strict";
import { once } from "node:events";
import type { Event, InputEvent } from "electron";
import type { ManualToolsService } from "../../src/main/manual-tools/service";

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;

export async function checkUserInput(service: ManualToolsService, local: Call, remote: Call, main: string, url: string) {
  const { tabId } = await local("tabs_create", { url, background: true });
  const tab = service.browsers.tabs("local").find(item => item.snapshot.id === tabId)!;
  const wc = tab.contents!;
  const read = () => local("read_page", { tabId });
  const act = (action: string, args = {}) => local("computer", { tabId, action, ...args });
  // Direct injection outside the MCP dispatcher simulates input from the window.
  const key = (target = wc) => {
    target.sendInputEvent({ type: "keyDown", keyCode: "x" });
    target.sendInputEvent({ type: "keyUp", keyCode: "x" });
  };
  key();
  assert.equal((await read()).userInputNotice, undefined);
  const city = (await local("find", { tabId, query: "City" })).content.match(/\[(ref_[^\]]+)\]/)[1];
  for (const result of [
    await act("left_click", { ref: city }),
    await act("type", { text: "Paris" }),
    await act("key", { text: "Backspace" }),
    await act("scroll", { ref: city, scroll_direction: "down" }),
    await local("navigate", { tabId, url: "reload" }),
    await read(),
  ]) assert.equal(result.userInputNotice, undefined);
  assert.equal(tab.userInput.scrolled, false);
  wc.sendInputEvent({ type: "mouseDown", button: "left", x: 10, y: 10, clickCount: 1 });
  wc.sendInputEvent({ type: "mouseUp", button: "left", x: 10, y: 10, clickCount: 1 });
  await assert.rejects(act("left_click", { ref: city }), /Stale/);
  assert.equal((await local("tabs_context")).userInputNotice, undefined);
  assert.equal((await local("read_page", { tabId: main })).userInputNotice, undefined);
  assert.equal((await remote("read_page")).userInputNotice, undefined);
  const loaded = once(wc, "did-stop-loading");
  await service.call({ operation: "browser.navigate", input: { sessionId: "local", id: tabId, url: url + "two" } });
  await loaded;
  key();
  const { userInputNotice } = (await act("screenshot")).meta;
  assert.deepEqual(Object.keys(userInputNotice), ["message"]);
  assert.match(userInputNotice.message, /on this page and a previous page/);
  assert.match(userInputNotice.message, /address bar/);
  assert.equal((await read()).userInputNotice, undefined);
  await local("tabs_close", { tabId });

  // Inject a key between an agent press and its renderer acknowledgement.
  const mixed = await remote("tabs_create", { url, background: true });
  const other = service.browsers.tabs("remote").find(item => item.snapshot.id === mixed.tabId)!;
  const view = other.contents!;
  const ref = (await remote("find", { tabId: mixed.tabId, query: "City" })).content.match(/\[(ref_[^\]]+)\]/)[1];
  let duringCall = false;
  const interleave = (_event: Event, input: InputEvent) => {
    if (input.type === "mouseDown") queueMicrotask(() => {
      duringCall = !!other.operating;
      key(view);
    });
  };
  view.on("input-event", interleave);
  try {
    const click = await remote("computer", { tabId: mixed.tabId, action: "left_click", ref });
    assert(duringCall);
    assert.match(click.userInputNotice.message, /clicked or pressed keys on this page/);
  } finally {
    view.off("input-event", interleave);
    await remote("tabs_close", { tabId: mixed.tabId });
  }
  console.log("BROWSER_USER_INPUT_OK");
}
