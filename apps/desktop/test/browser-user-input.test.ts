import { expect, test } from "bun:test";
import type { WebContents } from "electron";
import { BrowserUserInput } from "../src/main/manual-tools/browser-user-input";

test("only track shared use after a page result and keep wheel activity out of notices", () => {
  const input = new BrowserUserInput();
  input.observe("mouseDown");
  input.usedToolbar();
  expect(input.takeNotice(0)).toBeUndefined();
  input.observe("mouseMove");
  input.observe("keyUp");
  input.observe("mouseWheel");
  expect(input.scrolled).toBe(true);
  expect(input.takeNotice(1)).toBeUndefined();
  input.leftPage();
  expect(input.scrolled).toBe(false);
  expect(input.takeNotice(2)).toBeUndefined();
});

test("coalesce activity during the ten-second cooldown without attributing past input to a new page", () => {
  const input = new BrowserUserInput();
  input.takeNotice(0);
  input.observe("rawKeyDown");
  expect(input.takeNotice(5)?.message).toContain("clicked or pressed keys on this page");
  input.observe("mouseDown");
  input.observe("keyDown");
  input.usedToolbar();
  expect(input.takeNotice(10_004)).toBeUndefined();
  input.leftPage();
  input.leftPage();
  const notice = input.takeNotice(10_005)!;
  expect(notice.message).toContain("address bar");
  expect(notice.message).toContain("page the tab has since left");
  expect(notice.message).not.toContain("on this page");
  expect(input.takeNotice(20_005)).toBeUndefined();
});

test("only suppress the tab dispatching the input and resume even when injection throws", () => {
  const a = new BrowserUserInput(), b = new BrowserUserInput();
  a.takeNotice();
  b.takeNotice();
  const wc = { sendInputEvent() {
    a.observe("keyDown");
    a.usedToolbar();
    b.observe("mouseDown");
    throw new Error("detached");
  } } as unknown as WebContents;
  expect(() => a.send(wc, { type: "keyDown", keyCode: "a" })).toThrow("detached");
  expect(a.takeNotice()).toBeUndefined();
  a.observe("keyDown");
  const notice = a.takeNotice();
  expect(notice).toBeDefined();
  expect(notice).toEqual(b.takeNotice());
});
