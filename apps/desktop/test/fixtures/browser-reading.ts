import assert from "node:assert/strict";
import type { WebContents } from "electron";

type Call = (name: string, args?: Record<string, unknown>) => Promise<any>;

export async function checkReading(wc: WebContents, call: Call, url: string) {
  const js = (code: string) => wc.executeJavaScript(code);
  const body = (html: string) => js("document.body.innerHTML = " + JSON.stringify(html) + "; scrollTo(0,0)");
  const tree = async (args = {}) => (await call("read_page", args)).content as string;
  const find = async (query: string) => {
    const { content } = await call("find", { query });
    const match = /\[(ref_[^\]]+)\]/.exec(content);
    assert(match, query + " " + content);
    return match[1]!;
  };
  await body(`<nav>Skip navigation</nav><main>Brief</main>
    <article><h1>新产品</h1><p>First line<br>Second line</p><p hidden>Hidden</p></article>
    <div id="content" hidden>This much longer hidden text must not win the candidate selection.</div>
    <footer>Skip footer</footer>`);
  const article = await call("get_page_text");
  assert.equal(article.title, "Fixture");
  assert.equal(article.url, url);
  assert.equal(article.source, "article");
  assert.equal(article.text, "新产品\n\nFirst line\nSecond line");
  assert.equal(article.truncated, false);
  assert.equal((await call("get_page_text", { max_chars: 3 })).text, "新产品");
  await body('<nav>Menu</nav><div role="main">Only this</div>');
  assert.equal((await call("get_page_text")).text, "Only this");
  await body('<p>Fallback</p><input type="password" value="never-show"><script>hiddenScript</script>');
  const fallback = await call("get_page_text");
  assert.equal(fallback.source, "body");
  assert.equal(fallback.text, "Fallback");
  await body("<p>" + "x".repeat(50001) + "</p>");
  const large = await call("get_page_text");
  assert.equal(large.text.length, 50000);
  assert.equal(large.truncated, true);
  assert.equal((await call("get_page_text", { max_chars: 60000 })).truncated, false);
  assert.equal((await tree()).length, 50000);
  assert.equal((await call("read_page")).truncated, true);
  assert.equal(await tree({ max_chars: 8 }), "");
  await body("<p>" + "x".repeat(50001) + "Needle</p>");
  assert.match((await call("find", { query: "needle" })).content, /Needle/);
  await body("<div>".repeat(30) + "<button>Deep</button>" + "</div>".repeat(30));
  assert((await tree()).includes(await find("Deep")));

  await body(`<nav>Menu</nav><h2>Orders</h2><section aria-label="Checkout">
    <span hidden id="label">Delivery</span><span hidden id="suffix">date</span>
    <input aria-labelledby="label suffix" required placeholder="other" value="never-show">
    <button aria-expanded="false" disabled>Shipping</button><span role="switch" aria-checked="true"><span>Express</span></span>
    <a href="#help">Help</a><p>Free shipping</p><button hidden>Hidden</button>
    <div id="host"></div>
    <button style="position:absolute;top:5000px">Offscreen</button>
  </section>`);
  await js(`document.getElementById("host").attachShadow({mode:"open"}).innerHTML =
    '<button onclick="this.textContent=123">Shadow button</button><input aria-label="Nickname">'; void 0`);
  const all = await tree();
  assert.match(all, /heading level=2 Orders/);
  assert.match(all, /textbox .*required Delivery date/);
  assert.match(all, /button disabled expanded=false Shipping/);
  assert.match(all, /switch checked=true Express/);
  assert.match(all, /link Help/);
  assert.doesNotMatch(all, /never-show|Hidden/);
  const interactive = await tree({ filter: "interactive" });
  assert.doesNotMatch(interactive, /Free shipping|Menu|Orders|Offscreen|Hidden/);
  assert.match(interactive, /Delivery date/);
  assert.match(interactive, /Shipping/);
  const delivery = await find("dELivery daTE");
  assert(all.includes(delivery) && interactive.includes(delivery));
  assert.equal(await find("textbox"), delivery);
  const section = await find("Checkout");
  const subtree = await tree({ ref_id: section });
  assert(subtree.includes(delivery));
  assert.doesNotMatch(subtree, /Orders|Menu/);
  assert.doesNotMatch(await tree({ ref_id: section, depth: 0 }), /Delivery date/);
  assert.match(await tree({ ref_id: section, filter: "interactive" }), /Offscreen/);
  assert(subtree.includes(await find("Offscreen")));
  await call("form_input", { ref: delivery, value: "tomorrow" });
  assert.equal(await js("document.querySelector('input').value"), "tomorrow");
  const shadow = await find("Shadow button");
  await call("computer", { action: "left_click", ref: shadow });
  assert.match(await tree(), /button 123/);
  await call("computer", { action: "type", ref: await find("Nickname"), text: "hello" });
  assert.equal(await js("document.querySelector('#host').shadowRoot.querySelector('input').value"), "hello");
  await js("document.getElementById('host').setAttribute('aria-hidden','true')");
  await assert.rejects(call("read_page", { ref_id: shadow }), /Stale/);
  await body('<button>Similar</button>'.repeat(21));
  await assert.rejects(call("read_page", { ref_id: section }), /Stale/);
  const matches = await call("find", { query: "Similar" });
  assert.equal(matches.content.split("\n").length, 20);
  assert.equal(matches.truncated, true);
  assert.equal((await call("find", { query: "ref_" })).content, "");
  console.log("BROWSER_READING_OK");
}
