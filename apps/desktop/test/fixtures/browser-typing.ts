import assert from "node:assert/strict";
import type { WebContents } from "electron";

type Call = (name: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<any>;

export async function checkTyping(wc: WebContents, call: Call, find: (query: string) => Promise<string>) {
  const js = (code: string) => wc.executeJavaScript(code);
  async function setup(html: string, init = "") {
    await js(`document.body.innerHTML = ${JSON.stringify(html)}; scrollTo(0,0);
      window.field = document.querySelector("input,textarea,[contenteditable]");
      window.insertions = 0;
      field.oninput = () => insertions++;
      field.focus(); ${init}; void 0`);
  }
  async function type(text: string, ref?: string) {
    const result = await call("computer", { action: "type", text, ...(ref && { ref }) });
    assert.equal(result.ok, true);
    assert(!("beforeTyping" in result));
    return result.typingNotice?.message;
  }

  await setup('<input placeholder="Destination" value="old"><input id="other">', "other.focus()");
  const ref = await find("Destination");
  // The platform decides where the caret lands when the ref gains focus.
  const added = await type("上海", ref);
  const value = await js("field.value");
  assert.equal(value.replace("上海", ""), "old");
  assert(added.includes(JSON.stringify(value)) && added.includes("form_input"));
  assert.equal(await js("insertions"), 1);
  await js("field.select()");
  assert.equal(await type("Paris"), undefined);
  assert.equal(await js("field.value"), "Paris");

  await setup('<input maxlength="4">');
  assert.match(await type("abcdef"), /"abcd".*differs/);
  assert.deepEqual(await js("[field.value,insertions]"), ["abcd", 1]);
  await setup("<input>", "field.oninput = () => { insertions++; field.value = '' }");
  assert.match(await type("refused"), /empty after typing/);
  assert.equal(await js("insertions"), 1);
  await setup("<textarea>", "field.oninput = () => field.value = ' one   two '");
  assert.equal(await type("one\ntwo"), undefined);
  await setup("<textarea>", "field.oninput = () => field.value = '🚀'.repeat(120) + 'not-in-excerpt'");
  const long = await type("test");
  assert(long.includes("🚀".repeat(120)) && long.includes("truncated") && !long.includes("not-in-excerpt"));

  // Same field in an open shadow tree. Replacing the element with a new
  // focused node of the same name, however, must suppress the comparison.
  await setup("<input><div id=host></div>", `
    const root = document.querySelector("#host").attachShadow({mode:"open"});
    root.innerHTML = '<input maxlength="3">'; root.querySelector("input").focus()`);
  assert.match(await type("shadow"), /"sha".*differs/);
  await setup("<input>", `field.oninput = () => {
    const next = field.cloneNode(); next.value = 'other'; field.replaceWith(next); next.focus()
  }`);
  assert.equal(await type("test"), undefined);
  assert.equal(await js("document.activeElement.value"), "other");
  await setup('<input><input id="other" value="other">', "field.oninput = () => other.focus()");
  assert.equal(await type("test"), undefined);
  await setup("<input>", `field.oninput = () => {
    field.value = "hidden"; document.body.insertAdjacentHTML("beforeend", '<div style="position:fixed;inset:0"></div>')
  }`);
  assert.equal(await type("test"), undefined);
  await setup('<div contenteditable="true">existing</div>');
  assert.equal(await type("more"), undefined);

  for (const attrs of ['autocomplete="one-time-code"', 'autocomplete="cc-number"', 'title="API token"',
    'aria-labelledby="label"', 'title="验证码"', 'style="-webkit-text-security:disc"', 'style="color:transparent"']) {
    await setup(`<input ${attrs} value="42"><span id="label">PIN</span>`, "field.setSelectionRange(2,2)");
    assert.equal(await type("3"), undefined, attrs);
    assert.equal(await js("field.value"), "423");
  }
  await setup('<input name="otp">', "field.oninput = () => { field.removeAttribute('name'); field.value = '42' }");
  assert.equal(await type("test"), undefined);
  await setup("<input>", "field.oninput = () => field.value = '4111 1111 1111 1111'");
  assert.equal(await type("test"), undefined);
  await setup("<input>", "field.oninput = () => { field.name = 'apiKey'; field.value = '42' }");
  assert.equal(await type("test"), undefined);
  await setup("<textarea>", "field.value = 'x'.repeat(20001)");
  assert.equal(await type("test"), undefined);
  await setup("<input>", "field.blur()");
  await assert.rejects(type("wrong target"), /Focus an editable text field/);

  // Delay only the verification, after the real native insertion. A timeout
  // must preserve success, whereas explicit cancellation still propagates.
  const insert = wc.insertText.bind(wc), inspect = wc.executeJavaScriptInIsolatedWorld.bind(wc);
  for (const cancel of [false, true]) {
    await setup("<input>");
    const stop = new AbortController();
    let verifying = false;
    wc.insertText = async text => {
      await insert(text);
      wc.executeJavaScriptInIsolatedWorld = () => {
        verifying = true;
        if (cancel) stop.abort(new Error("Cancelled during verification"));
        return new Promise(() => {});
      };
    };
    try {
      const pending = call("computer", { action: "type", text: "once" }, stop.signal);
      if (cancel) await assert.rejects(pending, /Cancelled during verification/);
      else {
        const result = await pending;
        assert(result.ok && !result.typingNotice);
      }
      assert(verifying);
      assert.deepEqual(await js("[field.value,insertions]"), ["once", 1]);
    } finally {
      wc.insertText = insert;
      wc.executeJavaScriptInIsolatedWorld = inspect;
    }
  }
  await setup("<input>", "field.oninput = () => { field.value = 'other'; history.pushState({}, '', '#changed') }");
  assert.equal(await type("test"), undefined);
  assert.equal(await js("location.hash"), "#changed");
  console.log("BROWSER_TYPING_OK");
}
