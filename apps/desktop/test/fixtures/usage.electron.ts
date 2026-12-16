// Bundle with Bun and run Electron <runner.cjs> <fixture.html> <artifact-directory>.
import { app, BrowserWindow, session } from "electron";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const output = resolve(process.argv[3]!);
mkdirSync(output, { recursive: true });
app.setPath("userData", join(output, "electron"));
const deadline = setTimeout(() => { console.error("Usage acceptance timed out"); app.exit(1); }, 45_000);
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest((request, callback) => callback({ cancel: !request.url.startsWith("file:") && !request.url.startsWith("data:") }));
  const window = new BrowserWindow({ show: false, width: 1100, height: 850 });
  const errors: string[] = [];
  window.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
  const js = (source: string) => window.webContents.executeJavaScript(source);
  const wait = async (condition: string) => {
    for (let count = 0; count < 150; count++) {
      if (await js(condition)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error(`Timed out: ${condition}`);
  };
  await window.loadFile(resolve(process.argv[2]!));
  await wait("document.querySelector('#open-settings')");
  await js("document.querySelector('#open-settings').click()");
  await wait("document.querySelector('.desktop-usage-amount')");
  for (const provider of ["volcengine", "bailian"]) {
    await wait(`document.querySelector('[data-provider="${provider}"] [data-provider-mark="${provider}"] img')?.naturalWidth > 0`);
  }
  assert.equal(await js("document.querySelector('.desktop-usage-amount strong').textContent"), "5.72");
  assert.equal(await js("document.querySelector('.desktop-settings-modal button[type=submit]')===null"), true);
  assert.equal(await js("window.usageFixture.calls"), 1);
  assert.equal(await js("document.querySelector('.desktop-usage-value').ariaDescribedByElements[0]?.textContent.length>0"), true);
  assert.equal(await js("document.querySelector('.desktop-settings-nav-item.active').textContent.includes('模型与额度')"), true);
  await js("document.querySelector('[data-provider=kimi_coding] button').click()");
  await wait("document.querySelector('.desktop-credential-editor input')");
  await js("document.querySelector('.desktop-credential-editor input').focus()");
  await window.webContents.insertText("fixture-only");
  await wait("document.querySelector('.desktop-credential-editor [type=submit]')");
  for (const width of [1100, 600]) {
    window.setSize(width, 850);
    for (const language of ["zh", "en"]) for (const theme of ["light", "dark"]) {
      await js(`window.fixtureLanguage('${language}');document.documentElement.dataset.theme='${theme}';document.documentElement.dataset.fontSize='large'`);
      await wait(`document.querySelector('.desktop-models-panel h3').textContent==='${language === "zh" ? "模型与额度" : "Models & balance"}'`);
      await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      assert.equal(await js("(()=>{const e=document.querySelector('.desktop-settings-content');return e.scrollWidth<=e.clientWidth && document.documentElement.scrollWidth<=innerWidth})()"), true);
      assert.equal(await js(`(() => {
        const editor = document.querySelector('.desktop-credential-editor');
        const cancel = editor.querySelector('.desktop-cancel-changes').getBoundingClientRect();
        const save = editor.querySelector('[type=submit]').getBoundingClientRect();
        return cancel.right < save.left && cancel.y === save.y && save.right <= editor.getBoundingClientRect().right + 1
          && [...document.querySelectorAll('.desktop-credential-row')].every(row => row.scrollWidth <= row.clientWidth)
          && document.querySelector('.desktop-settings-nav-item.active .desktop-settings-dirty-dot') !== null;
      })()`), true);
      writeFileSync(join(output, `usage-${width}-${language}-${theme}.png`), (await window.webContents.capturePage()).toPNG());
    }
  }
  await js("document.querySelector('.desktop-credential-editor .desktop-cancel-changes').click()");
  await wait("!document.querySelector('.desktop-credential-editor [type=submit], .desktop-settings-dirty-dot')");
  await js("window.usageFixture.delay=100;window.usageFixture.value.status='error';window.usageFixture.value.error='DeepSeek balance HTTP 401: authentication_error';document.querySelector('.desktop-usage-refresh').click()");
  await wait("document.querySelector('.desktop-usage-refresh').disabled");
  await wait("document.querySelector('.desktop-usage-error')");
  assert.equal(await js("document.querySelector('.desktop-usage-amount strong').textContent"), "5.72");
  await js("document.querySelector('.desktop-usage-error summary').click()");
  assert.match(await js("document.querySelector('.desktop-usage-error pre').textContent"), /HTTP 401/);
  await js("window.usageFixture.value={status:'unconfigured',source:'local',balances:[],updated_at:null,error:null};document.querySelector('.desktop-usage-refresh').click()");
  await wait("document.querySelector('.desktop-usage-hint')");
  assert.equal(await js("document.querySelector('.desktop-usage-amount')===null"), true);
  await js("window.usageFixture.value={status:'ready',source:'local',balances:[{currency:'USD',total_balance:'0.00'}],updated_at:1234,error:null};document.querySelector('.desktop-usage-refresh').click()");
  await wait("document.querySelector('.desktop-usage-amount strong')?.textContent==='0.00'");
  assert.equal(await js("document.querySelector('.desktop-usage-account').textContent.includes('Personal account')"), true);
  assert.deepEqual(errors, []);
  console.log("Usage native acceptance passed: navigation, refresh, stale/error/empty/zero, source, localization, light/dark and responsive layout.");
  clearTimeout(deadline);
  window.destroy();
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
