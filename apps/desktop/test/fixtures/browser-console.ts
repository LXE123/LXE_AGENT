import assert from "node:assert/strict";
import type { WebContents } from "electron";

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;

export async function checkConsole(wc: WebContents, call: Call, tabId: string) {
  const read = (args = {}) => call("read_console_messages", args);
  const first = await read();
  assert.equal(first.tabId, tabId);
  const initial = JSON.stringify(first.messages);
  assert.match(initial, /early-main.*order: 42/);
  assert.match(initial, /uncaught-fixture/);
  assert.match(initial, /rejection-fixture/);
  assert.match(initial, /404/);
  assert.doesNotMatch(initial, /child-console|hidden-fixture|hidden-token/);
  assert.equal((await read({ pattern: "hidden-fixture" })).total, 0);
  assert.equal((await read({ pattern: "early-main" })).total, 1);
  assert.equal((await read({ onlyErrors: true, pattern: "early-main" })).total, 0);
  assert.equal((await read({ onlyErrors: true, pattern: "uncaught-fixture" })).total, 1);
  // An unchecked checkbox defaults to "on". Neither that nor a single OTP
  // digit should rewrite ordinary keys, numbers or the cached console text.
  await wc.executeJavaScript(`
    const fields = document.createElement("div");
    fields.id = "mask-fixture";
    fields.innerHTML = '<input type=checkbox id=show-password><input maxlength=1 value=2><input maxlength=1 value=3>' +
      '<input name=cvv value=847><input type=password value=pass><input autocomplete=one-time-code value=12345>' +
      '<input autocomplete=one-time-code value=123456>';
    for (const type of ["checkbox", "radio", "submit", "button", "reset", "image"]) {
      const el = document.createElement("input");
      el.type = type;
      el.name = "remember_password";
      el.value = type + "-choice";
      fields.append(el);
    }
    document.body.append(fields);
    console.log("button json connection 2026 847 pass 12345 123456 1234567");
  `);
  const script = (text: string) => call("javascript_tool", { action: "javascript_exec", text });
  const ordinary = { button: "json connection", id2: 2, id3: 3, year: "2026", short: [847, "pass", 12345],
    labels: "checkbox-choice radio-choice submit-choice button-choice reset-choice image-choice" };
  const data = await script(`({ ...${JSON.stringify(ordinary)}, numbers: [123456, 1234567], text: "123456 0123456" })`);
  assert.deepEqual(data.result, { ...ordinary, numbers: ["[redacted]", 1234567], text: "█ 0123456" });
  await assert.rejects(script('({"hidden-fixture":1,"123456":2})'), /duplicate JSON keys/);
  const line = async () => (await read({ pattern: "button json" })).messages[0]?.text;
  const expected = "button json connection 2026 847 pass 12345 █ 1234567";
  assert.equal(await line(), expected);
  await wc.executeJavaScript('document.getElementById("mask-fixture").remove()');
  assert.equal(await line(), expected);

  await call("javascript_tool", { action: "javascript_exec", text: "console.warn('from-script')" });
  await wc.executeJavaScript(`
    for(let i=1; i<=80; i++) console.info("Line.*", i);
    console.assert(false, "failed-assert")
  `);
  const last = await read();
  assert.equal(last.messages.length, 50);
  assert.equal(last.messages[0].text, "Line.* 32");
  assert.equal((await read({ tabId, pattern: "Line.*", limit: 1 })).messages[0].text, "Line.* 80");
  assert.equal((await read({ pattern: "line.*" })).total, 0);
  assert.equal((await read({ pattern: "Line.+" })).total, 0);
  assert.equal((await read({ pattern: "from-script" })).messages[0].level, "warn");
  assert.equal((await read({ pattern: "failed-assert", onlyErrors: true })).total, 1);
  assert.equal((await read({ pattern: "early-main" })).total, 1);
  await wc.executeJavaScript('for (let n=0;n<201;n++) console.log("bulk-" + n + "-" + "x".repeat(8000))');
  const large = await read({ pattern: "bulk-", limit: 200 });
  assert.equal(large.messages.length, 200);
  assert(large.messages.every((m: { text: string; truncated: boolean }) => m.truncated && m.text.length === 8000));
  console.log("BROWSER_CONSOLE_OK");
}
