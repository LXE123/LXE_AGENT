import type { InputEvent, WebContents } from "electron";

const noticeIntervalMs = 10_000;

// One tracker per tab. Never keep key values, coordinates, counts or page text.
export class BrowserUserInput {
  private watching = false;
  private dispatching = false;
  private ignoreWheelUntil = 0;
  private nextNoticeAt = 0;
  private page = false;
  private earlierPage = false;
  private toolbar = false;
  scrolled = false;

  send(wc: WebContents, input: Parameters<WebContents["sendInputEvent"]>[0]) {
    // Mouse/key down comes back synchronously on both platforms. Keep listening
    // between presses, including while the MCP call awaits renderer delivery.
    this.dispatching = true;
    try {
      wc.sendInputEvent(input);
    } finally {
      this.dispatching = false;
      // Chromium can send an asynchronous wheel-end event with the same type.
      if (input.type === "mouseWheel") this.ignoreWheelUntil = performance.now() + 200;
    }
  }

  observe(type: InputEvent["type"]) {
    if (!this.watching || this.dispatching) return;
    if (type === "mouseWheel" && performance.now() >= this.ignoreWheelUntil) this.scrolled = true;
    if (type === "mouseDown" || type === "rawKeyDown" || type === "keyDown") this.page = true;
  }

  usedToolbar() {
    if (this.watching && !this.dispatching) this.toolbar = true;
  }

  leftPage() {
    this.earlierPage ||= this.page;
    this.page = false;
    this.scrolled = false;
  }

  takeNotice(now = performance.now()) {
    this.watching = true;
    if (now < this.nextNoticeAt || !(this.page || this.earlierPage || this.toolbar)) return;
    const actions = [];
    if (this.page || this.earlierPage) {
      const where = this.page && this.earlierPage ? "on this page and a previous page"
        : this.page ? "on this page" : "on a page the tab has since left";
      actions.push("clicked or pressed keys " + where);
    }
    if (this.toolbar) actions.push("used the tab's address bar, back, forward or reload");
    this.page = this.earlierPage = this.toolbar = false;
    this.nextNoticeAt = now + noticeIntervalMs;
    return { message: "Since an earlier tool call on this tab, the user " + actions.join(" and ") +
      ". The tab may not be as you left it." };
  }
}
