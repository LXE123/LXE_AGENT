import type { WebContents } from "electron";
import assert from "node:assert/strict";

type Call = (name: string, args?: Record<string, unknown>, signal?: AbortSignal) => Promise<any>;

export async function checkJavaScript(wc: WebContents, desktop: Call, feishu: Call, tabId: string) {
  const script = (text: string) => ({ action: "javascript_exec", text });
  const run = (text: string, signal?: AbortSignal) => feishu("javascript_tool", script(text), signal);
  const debug = wc.debugger;
  const listeners = debug.listenerCount("message");
  const clean = () => {
    assert(debug.isAttached());
    assert.equal(debug.listenerCount("message"), listeners);
  };

  await assert.rejects(feishu("javascript_tool", { ...script("window.wrongTab=1"), tabId }), /No matching/);
  const local = await desktop("javascript_tool", { ...script("[typeof window.wrongTab, window.fixtureValue]"), tabId });
  assert.deepEqual(local.result, ["undefined", 42]);
  assert.equal(local.tabId, tabId);

  await wc.executeJavaScript(`new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.srcdoc = '<script>window.fixtureValue = 99</script>';
    frame.onload = () => resolve(true);
    document.body.append(frame);
  })`);
  const globals = await run(`const data = await fetch('/data').then(r => r.json());
    [window.fixtureValue, data.signedIn, document.querySelector('h1').innerText,
      typeof window.browserRefs, typeof require, typeof process]`);
  assert.deepEqual(globals.result, [42, true, "Second page", "undefined", "undefined", "undefined"]);
  assert.deepEqual((await run("return {answer: await Promise.resolve(42)}")).result, { answer: 42 });
  // The last expression can itself be a Promise even without a top-level await.
  assert.equal((await run("Promise.resolve(42)")).result, 42);
  const later = "await new Promise(resolve => setTimeout(resolve, 25))";
  const asyncResult = await run(`(async () => {
    window.runs = (window.runs || 0) + 1;
    ${later};
    return { runs: window.runs, answer: 42 };
  })()`);
  assert.deepEqual(asyncResult.result, { runs: 1, answer: 42 });
  assert.equal((await run(`(async () => { ${later}; window.finished = true })()`)).type, "undefined");
  assert.equal(await wc.executeJavaScript("window.finished"), true);
  await assert.rejects(run(`(async () => {
    ${later};
    throw new Error('delayed rejection');
  })()`), /delayed rejection/);
  assert.equal((await run("void 0")).type, "undefined");
  assert.equal((await run("null")).result, null);
  assert.equal((await run("'a'.repeat(40000)")).truncated, true);
  assert.equal((await run("document.querySelector('h1').textContent = 'updated'; 2 + 3")).result, 5);
  assert.match((await feishu("read_page")).content, /updated/);
  await assert.rejects(run("window.calls=(window.calls||0)+1; throw new SyntaxError('Illegal return statement')"), /Illegal return statement/);
  assert.equal((await run("window.calls")).result, 1);
  await assert.rejects(run("const missing = ;"), /SyntaxError/);
  await assert.rejects(run("await Promise.reject(new Error('fixture failure'))"), /fixture failure/);

  const secret = "document.querySelector('input[type=password]')";
  const protectedResult = await run(`const field = ${secret}, old = field.value;
    field.value = 'changed.secret+';
    ({old, value: field.value, nested: [{ token: old }], plain: 17})`);
  assert.doesNotMatch(JSON.stringify(protectedResult), /never-show|changed.secret/);
  assert.equal(protectedResult.result.plain, 17);
  // Ordinary data can have a field called token, or match a site preference.
  await wc.executeJavaScript("document.cookie = 'theme=midnight-blue'");
  const labels = await run('({ token: "column-name", cookie: "label", theme: "midnight-blue" })');
  assert.deepEqual(labels.result, { token: "column-name", cookie: "label", theme: "midnight-blue" });
  await run(`${secret}.value = "pass-1"; void 0`);
  await assert.rejects(run(`throw new Error("bad field " + ${secret}.value)`), error => {
    assert.match(String(error), /bad field/);
    assert.doesNotMatch(String(error), /pass/);
    return true;
  });
  clean();

  debug.detach();
  debug.attach();
  try {
    await assert.rejects(run("window.calls++"), /Another debugger/);
    assert(debug.isAttached());
  } finally { debug.detach(); }
  const pending = run("await new Promise(() => {})", AbortSignal.timeout(250));
  await assert.rejects(run("window.calls++"), /in progress/);
  await assert.rejects(pending, /timeout|timed out/i);
  clean();
  assert.equal((await run("window.calls")).result, 1);

  // Cancel while awaiting the script itself, then while awaiting its returned Promise.
  // The former creates its result handle only after the tool has already exited.
  const send = debug.sendCommand.bind(debug);
  for (const topLevelAwait of [true, false]) {
    // Dispatching Runtime.evaluate does not guarantee the page has run the script yet.
    // Install the resolver first so cleanup can always settle this iteration's promise.
    await wc.executeJavaScript("void (window.pendingScript = Promise.withResolvers())");
    const stop = new AbortController();
    const waiting = Promise.withResolvers<void>();
    let evaluation: Promise<{ result: { objectId?: string } }> | undefined;
    debug.sendCommand = (method, ...args) => {
      const response = send(method, ...args);
      if (method === "Runtime.evaluate") evaluation = response;
      if (method === (topLevelAwait ? "Runtime.evaluate" : "Runtime.callFunctionOn")) waiting.resolve();
      return response;
    };
    try {
      const text = "window.pendingScript.promise";
      const running = run(topLevelAwait ? "await " + text : text, stop.signal);
      await Promise.race([waiting.promise, running.then(() => assert.fail("Promise returned early"))]);
      await assert.rejects(run("window.calls++"), /in progress/);
      stop.abort();
      await assert.rejects(running, /abort/i);
    } finally {
      debug.sendCommand = send;
      stop.abort();
      await wc.executeJavaScript("window.pendingScript.resolve({ ok: true })");
    }
    const objectId = (await evaluation)?.result.objectId;
    assert(objectId);
    assert.equal((await run("Promise.resolve(window.calls)")).result, 1);
    await assert.rejects(send("Runtime.getProperties", { objectId }), /object/i);
    clean();
  }

  // Detach during a pending evaluation, then verify that the next call can attach.
  const detached = assert.rejects(run("document.title='detach'; await new Promise(() => {})"), /detach|closed|target/i);
  await new Promise(resolve => wc.once("page-title-updated", resolve));
  debug.detach();
  await detached;
  assert(!debug.isAttached());
  assert.equal((await run("window.calls")).result, 1);
  clean();

  // Replace the main document between context discovery and script dispatch.
  const inspect = wc.executeJavaScriptInIsolatedWorld.bind(wc);
  let replacement: Promise<void> | undefined;
  wc.executeJavaScriptInIsolatedWorld = async (...args) => {
    const values = await inspect(...args);
    replacement = wc.loadURL(new URL("/two", wc.getURL()).href);
    await replacement;
    return values;
  };
  try {
    await assert.rejects(run("window.unexpected = true"), /navigat|changed/i);
    assert(replacement);
    await replacement;
  } finally { wc.executeJavaScriptInIsolatedWorld = inspect; }
  assert.match((await feishu("read_page")).content, /Second page/);
  assert.equal(await wc.executeJavaScript("window.unexpected"), undefined);
  clean();

  const loaded = new Promise(resolve => wc.once("did-stop-loading", resolve));
  await assert.rejects(run("location.assign('/'); await new Promise(() => {})"), /navigat|context|Check the tab/i);
  await loaded;
  assert.equal((await run("document.querySelector('h1').innerText")).result, "First page");
  clean();
  console.log("BROWSER_JAVASCRIPT_OK");
}
