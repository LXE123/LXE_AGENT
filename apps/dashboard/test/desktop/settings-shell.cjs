const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, focus, key }) => {
  const selectSection = async (label, heading = label) => {
    await js(`Array.from(document.querySelectorAll('.desktop-settings-nav-item'))
      .find(button => button.querySelector('strong').textContent === ${JSON.stringify(label)}).click()`);
    await waitFor(`document.querySelector('.desktop-settings-content h3')?.textContent === ${JSON.stringify(heading)}`, heading);
  };

  const welcome = ".desktop-onboarding-actions";
  const primary = welcome + " button[data-variant=primary]";
  const secondary = welcome + " button[data-variant=ghost]";
  const ready = "Boolean(document.querySelector('[data-lxe-root-state=ready]'))";
  const verifyReopen = async () => {
    await load("?app=1&complete=false&keepPreferences=1");
    await waitFor(ready, "welcome choice survives reload");
  };

  await step("first launch offers Feishu sign-in and remembers skipping", async () => {
    await load("?app=1&complete=false&platform=win32");
    await waitFor("document.querySelector('h1')?.textContent === 'Welcome to LXE Agent'", "first launch");
    assert.deepEqual(await js(`[...document.querySelectorAll('${welcome} button')].map(el => el.textContent)`),
      ["Sign in with Feishu", "Use your own API key", "Skip for now"]);
    assert.equal(await js("Boolean(document.querySelector('.desktop-settings-nav, [role=alert]'))"), false);
    await click(secondary);
    await waitFor(ready, "skip without model");
    await verifyReopen();
  });

  await step("browser login supports cancellation, late callbacks, retry and success without a model", async () => {
    await load("?app=1&complete=false");
    await waitFor(`Boolean(document.querySelector('${primary}'))`, "welcome");
    await js(`Object.assign(window.lxe.desktop, {
      signInAccount: () => new Promise(resolve => { window.finishLogin = resolve; }),
      cancelAccountLogin: async () => { window.cancelled = true; }
    }); void 0`);
    await click(primary);
    await waitFor(`document.querySelector('${secondary}').textContent === 'Cancel sign-in'`, "browser authorization");
    assert.equal(await js(`document.querySelector('${primary}').disabled`), true);
    await click(secondary);
    await js('window.finishLogin({name:"Late response"}); void 0');
    await waitFor(`window.cancelled && document.querySelector('${secondary}').textContent === 'Skip for now'`, "cancelled");
    await js('window.lxe.desktop.signInAccount = async () => { throw new Error("OAuth HTTP 403"); }; void 0');
    await click(primary);
    await waitFor("document.querySelector('[role=alert]')?.textContent.includes('OAuth HTTP 403')", "actual login failure");
    await js(`Object.assign(window.lxe.desktop, {
      signInAccount: async () => ({ name: "Signed in" }),
      refreshCloudContext: async () => ({ ...await window.lxe.desktop.getCloudState(), auth_mode: "account",
        native_access: { status: "connected", model_status: "unavailable", last_error: "" } }),
    }); void 0`);
    await click(primary);
    await waitFor("document.querySelector('h1')?.textContent === 'No company models available'", "login alone is insufficient");
    await click(secondary);
    await waitFor(ready, "continue without a model");
    await verifyReopen();
  });

  await step("verified devices with a usable model bypass welcome and cancel a pending login", async () => {
    await load("?app=1&complete=false&verified=1");
    await waitFor(ready, "recognized at startup");
    await load("?app=1&complete=false");
    await waitFor(`Boolean(document.querySelector('${primary}'))`, "awaiting identity");
    for (const patch of [
      {permission_status: "cached"}, {permission_status: "denied"},
      {permission_status: "verified", device_context: {pending_device: {display_name: "Replacement"}}},
    ]) {
      await js(`behavior.ui.cloud(${JSON.stringify(patch)})`);
      assert.equal(await js(ready), false);
    }
    await js('behavior.ui.cloud({permission_status:"pending_verification", device_context:undefined})');
    await waitFor(`document.querySelector('${primary}').textContent === 'Sign in with Feishu'`, "login available");
    await js(`Object.assign(window.lxe.desktop, {
      signInAccount: () => new Promise(resolve => { window.finishLogin = resolve; }),
      cancelAccountLogin: async () => { window.cancelled = true; }
    }); void 0`);
    await click(primary);
    await js('behavior.ui.cloud({permission_status:"verified", native_access:{status:"connected",model_status:"ready"}})');
    await waitFor(ready, "recognized after startup");
    await waitFor("window.cancelled", "pending browser login cancelled when the verified device enters");
    await verifyReopen();
  });

  const personal = welcome + " button[data-variant=secondary]";
  const connect = ".desktop-onboarding-connect";
  const apiKey = connect + " input";
  const saveKey = connect + " button[type=submit]";
  const unavailable = "document.querySelector('h1')?.textContent === 'No company models available'";

  await step("first run keeps chat key drafts separate and retries only the chosen provider", async () => {
    await load("?app=1&complete=false");
    await click(personal);
    await waitFor(`Boolean(document.querySelector('${apiKey}'))`, "inline key editor");
    assert.deepEqual(await js("[...document.querySelectorAll('select option')].map(el=>el.value)"),
      ["deepseek", "kimi_coding", "openrouter", "openai"]);
    assert.equal(await js("document.querySelector('input').type"), "password");
    assert.equal(await js(`document.querySelector('${saveKey}').disabled`), true);
    await focus(apiKey);
    await win.webContents.insertText("first-provider");
    await js("const el=document.querySelector('select');el.value='openai';el.dispatchEvent(new Event('change',{bubbles:true}));void 0");
    await waitFor("document.querySelector('input').value === '' && document.querySelector('a').hostname === 'platform.openai.com'", "provider switch resets visible key and link");
    await focus(apiKey);
    await win.webContents.insertText("fixture-only");
    await js(`window.lxe.desktop.saveLocalModelCredential = async input => {
      window.savedKey = input;
      if (!window.retry) throw new Error("fixture EACCES");
      return { ...await window.lxe.desktop.getSetupState(), complete: true };
    };void 0`);
    await click(saveKey);
    await waitFor("document.querySelector('[role=alert]')?.textContent.includes('fixture EACCES')", "actual error");
    assert.deepEqual(await js("window.savedKey"), {provider:"openai", api_key:"fixture-only"});
    assert.equal(await js("document.querySelector('input').value"), "fixture-only");
    await js("window.retry=true");
    await click(saveKey);
    await waitFor(ready, "personal key saved");
    await verifyReopen();
  });

  await step("recognized device without a model can retry or choose a personal key", async () => {
    await load("?app=1&complete=false&noCloudModel=1");
    await waitFor(unavailable, "recognized but no model");
    await click(personal);
    await focus(apiKey);
    await win.webContents.insertText("discard-on-back");
    await key("Escape");
    await waitFor(unavailable, "back to choices");
    await click(personal);
    assert.equal(await js(`document.querySelector('${apiKey}').value`), "");
    await click(connect + " button[data-variant=ghost]");
    await js(`window.lxe.desktop.refreshCloudContext = () => new Promise(resolve => {
      window.synced = () => resolve({permission_status:"verified",native_access:{status:"connected",model_status:"ready"}});
    });void 0`);
    await click(primary);
    await waitFor("document.querySelector('[role=status]')?.textContent.includes('Syncing')", "sync in progress");
    await js("window.synced()");
    await waitFor(ready, "model available");
  });

  await step("first run asks for confirmation before accepting a changed device", async () => {
    await load("?app=1&complete=false");
    await js(`window.lxe.desktop.confirmCloudDevice = async () => {
      window.confirmed = true;
      return { permission_status: "verified", native_access: {status:"connected",model_status:"unavailable"} };
    };behavior.ui.cloud({device_context:{pending_device:{display_name:"Replacement"}}})`);
    await waitFor("document.body.textContent.includes('Replacement')", "pending device");
    assert.equal(await js("!!window.confirmed"), false);
    await click(primary);
    await waitFor(unavailable, "confirmed device still needs a model");
    assert.equal(await js("window.confirmed"), true);
    await click(secondary);
    await verifyReopen();
  });

  await step("account settings can recover an expired account", async () => {
    await load("?app=1&complete=false&verified=1");
    await waitFor(ready, "recognized device");
    await click(".sidebar-settings-button");
    await js(`Object.assign(window.lxe.desktop, {
      getAccount: async () => ({ name: "Expired account", departments: [], department_sync_status: "ok", expired: true }),
      signInAccount: async () => ({ name: "Active account", departments: [], department_sync_status: "ok" }),
      signOutAccount: async () => {}
    }); void 0`);
    await selectSection("Appearance"); await selectSection("Account & Cloud");
    await waitFor("document.querySelector('.desktop-settings-content [role=alert]')?.textContent.includes('session expired')", "expired account notice");
    const actions = ".desktop-account-actions button";
    assert.deepEqual(await js(`[...document.querySelectorAll('${actions}')].map(button => button.textContent)`), ["Sign in again", "Sign out"]);
    assert.equal(await js("Boolean(document.querySelector('.desktop-cloud-shortcuts'))"), false, "profile expiry hides company pages");
    await click(actions);
    await waitFor("document.querySelector('.desktop-account-identity h4')?.textContent === 'Active account'", "signed in again");
    assert.equal(await js("document.querySelector('[data-destination=erp_dashboard]').disabled"), false);
    await selectSection("Appearance"); await selectSection("Account & Cloud");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in again'", "restored expired account");
    await click(actions + ":last-child");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu instead'", "signed out from lock");
  });

  await step("complete setup renders the app and each settings section", async () => {
    await load("?app=1&platform=win32");
    await waitFor("document.querySelector('[data-lxe-root-state=ready] .sidebar-settings-button')", "app child");
    await js(`Object.assign(window.lxe.desktop, {
      getAccount: async () => null,
      getUsageBalance: async () => ({ status: "ready", source: "cloud", balances: [{ currency: "CNY", total_balance: "5.72" }], updated_at: null, error: null }),
      saveSetup: async () => { window.settingsSaveCalls++; }
    }); window.settingsSaveCalls = 0`);
    await click(".sidebar-settings-button");
    assert.equal(await js("document.querySelectorAll('dialog:modal .desktop-settings-nav-item').length"), 10);
    for (const [query, expected] of [["Account", "Account & Cloud"], ["Company cloud", "Account & Cloud"],
      ["Language", "General"], ["Version", "About LXE"], ["Companion", "Appearance"]]) {
      await focus(".desktop-settings-search input");
      await win.webContents.insertText(query);
      await waitFor(`Array.from(document.querySelectorAll('.desktop-settings-nav-item strong')).some(el => el.textContent === ${JSON.stringify(expected)})`, query);
      if (query !== "Account") {
        assert.deepEqual(await js("Array.from(document.querySelectorAll('.desktop-settings-nav-item strong'), el => el.textContent)"), [expected]);
      }
      await click(".desktop-settings-search button");
    }
    for (const label of ["Runtime status", "About LXE", "Account & Cloud", "Appearance", "Models & balance",
      "General", "ZiNiao automation", "ERP accounts", "Feishu integration", "Logs & diagnostics"]) {
      await selectSection(label, label === "ERP accounts" ? "Mabang TMS" : label);
    }
  });

  await step("settings search focuses the matching control and opens nested targets without submitting", async () => {
    await waitFor("document.activeElement.matches('.desktop-settings-content h3')", "navigation focus settled");
    const search = ".desktop-settings-search input";
    const find = async (query, label) => {
      await focus(search);
      await win.webContents.insertText(query);
      await waitFor(`document.querySelector('.desktop-search-match')?.textContent.includes(${JSON.stringify(label)})`, query);
    };
    await find("Kimi", "Kimi Coding");
    assert.equal(await js("document.activeElement.matches('.desktop-settings-search input')"), true);
    await key("Escape");
    await waitFor("document.querySelector('.desktop-settings-modal:modal') && !document.querySelector('.desktop-settings-search input').value", "escape only clears query");
    await find("Kimi", "Kimi Coding");
    await key("Enter");
    await waitFor("document.activeElement.matches('[data-setting=kimi_coding] input[type=password]')", "Kimi editor");
    await win.webContents.insertText("not-a-search-result");
    await focus(search);
    await win.webContents.insertText("not-a-search-result");
    await waitFor("document.querySelector('.desktop-settings-search-empty')", "ignore private drafts");
    await key("Escape");
    await find("Yacang", "Yacang");
    await click(".desktop-settings-nav-item");
    await waitFor("document.querySelector('.desktop-settings-content h3')?.textContent === 'Yacang'", "exact ERP tab");
    await find("webdriver", "driver");
    await key("Enter");
    await waitFor("document.activeElement.matches('details[open] input[data-setting=webdriver]')", "expanded driver input");
    await find("Kimi", "Kimi Coding");
    await key("Enter");
    await waitFor("document.activeElement.value === 'not-a-search-result'", "search retained draft");
    await click(".desktop-credential-editor .desktop-cancel-changes");
    assert.equal(await js("window.settingsSaveCalls"), 0);
  });

  const dirty = ".desktop-settings-nav-item[aria-current=page] .desktop-settings-dirty-dot";
  await step("switching Feishu bots hides the old code and requires the new secret", async () => {
    await js("window.behavior.failFeishuConnection()");
    await js("window.behavior.setHealth({ gateway: 'ready', agent_cli: 'ready' })");
    await selectSection("Feishu integration");
    assert.equal(await js(`Boolean(document.querySelector('${dirty}'))`), false);
    await waitFor("document.querySelector('.desktop-feishu-owner [role=alert]')?.textContent.includes('fixture connection rejected')", "failed socket");
    assert.equal(await js("document.querySelector('.desktop-feishu-owner button').textContent"), "Reconnect");
    await click(".desktop-feishu-owner button");
    await waitFor("document.querySelector('.desktop-feishu-actions button')", "pairing available");
    assert.equal(await js("window.settingsSaveCalls"), 0);
    await click(".desktop-feishu-actions button");
    await waitFor("document.querySelector('.desktop-feishu-owner code')?.textContent === '012345'", "old code");
    assert.ok(await js("document.querySelector('.desktop-feishu-chat-link').href.endsWith('appId=cli_0123456789abcdef')"));
    await focus("[data-setting=app-id]");
    await js("document.querySelector('[data-setting=app-id]').select()");
    await win.webContents.insertText("cli_bad");
    await waitFor(`Boolean(document.querySelector('${dirty}'))`, "dirty indicator");
    await waitFor("document.querySelector('[data-setting=app-id]').getAttribute('aria-invalid') === 'true'", "invalid App ID");
    await js("document.querySelector('[data-setting=app-id]').select()");
    await win.webContents.insertText("cli_fedcba9876543210");
    assert.equal(await js("Boolean(document.querySelector('.desktop-feishu-owner'))"), false);
    const submit = ".desktop-integration-fields button[type=submit]";
    assert.equal(await js(`document.querySelector('${submit}').textContent`), "Save and connect bot");
    assert.equal(await js(`document.querySelector('${submit}').disabled`), true);
    await focus("[data-setting=app-secret]");
    await win.webContents.insertText("fixture-secret");
    await waitFor(`!document.querySelector('${submit}').disabled`, "new bot credentials");
  });

  await step("cancelling Clear leaves the draft and the settings dialog open", async () => {
    await click(".desktop-settings-danger summary");
    await click(".desktop-clear-integration[data-variant=danger-soft]");
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal h2')?.textContent === 'Clear Feishu settings?'", "clear confirmation");
    await click(".desktop-confirm-dialog button[data-autofocus]");
    assert.equal(await js("Boolean(document.querySelector('.desktop-confirm-dialog'))"), false);
    assert.equal(await js("Boolean(document.querySelector('.desktop-settings-modal:modal'))"), true);
    assert.ok(await js(`Boolean(document.querySelector('${dirty}'))`));
    assert.equal(await js("window.settingsSaveCalls"), 0);
  });

  await step("device binding keeps errors local and clears the form without losing other drafts", async () => {
    await js(`Object.assign(window.lxe.desktop, {
      selectCloudEnrollment: async () => ({ enrollment_id: "fixture", file_name: "example.json" }),
      activateCloudEnrollment: async input => {
        if (input.enrollment_id !== "fixture" || input.password !== "fixture-only") throw new Error("Unexpected request");
        if (!window.bindingRetried) { window.bindingRetried = true; throw new Error("Enrollment HTTP 409"); }
        return window.lxe.desktop.getCloudState();
      }
    }); void 0`);
    await selectSection("Account & Cloud");
    const dialog = ".desktop-cloud-binding-dialog";
    const submit = dialog + " .desktop-primary-button";
    const open = async () => {
      await js("document.querySelector('.desktop-cloud-advanced').open = true");
      await click(".desktop-cloud-overview-actions .desktop-binding-action");
      await waitFor(`document.querySelector('${dialog}:modal')`, "device binding");
    };
    await open();
    await click(dialog + " .desktop-path-button");
    await focus(dialog + " input[type=password]");
    await win.webContents.insertText("fixture-only");
    await waitFor(`!document.querySelector('${submit}').disabled`, "enrollment ready");
    await click(submit);
    await waitFor(`document.querySelector('${dialog} [role=alert]')?.textContent.includes('Enrollment HTTP 409')`, "original activation error");
    await click(submit);
    await waitFor(`!document.querySelector('${dialog}')`, "successful retry");
    assert.ok(await js("document.querySelector('.desktop-settings-feedback')?.textContent.length > 0"));
    await open();
    assert.equal(await js(`document.querySelector('${dialog} input[type=password]').value`), "");
    assert.equal(await js(`document.querySelector('${dialog}').textContent.includes('example.json')`), false);
    assert.equal(await js(`document.querySelector('${submit}').disabled`), true);
    await click(dialog + " footer button:first-child");
    await selectSection("Feishu integration");
    assert.ok(await js(`Boolean(document.querySelector('${dirty}'))`));
    assert.equal(await js("window.settingsSaveCalls"), 0);
  });

  const apps = [{ path: "D:\\紫鸟\\ziniao.exe", version: "v6" }, { path: "E:\\SuperBrowser.exe", version: "v5" }];
  const pathInput = ".desktop-ziniao-app-input input";
  await step("visiting ZiNiao after clearing its settings still allows saving a Feishu change", async () => {
    await js(`(async () => {
      const desktop = window.lxe.desktop;
      const cleared = await desktop.getSetupState();
      cleared.ziniao.managed = true;
      window.scanCount = 0;
      Object.assign(desktop, {
        getSetupState: async () => cleared,
        detectZiniaoApps: async () => { window.scanCount++; return ${JSON.stringify(apps)}; },
        saveSetup: async input => {
          window.savedSettings = input;
          const { role, app_id, action } = input.feishu;
          const bot = (id, role) => ({ role, app_id: id, configured: true, issues: [], app_secret_configured: true });
          const list = cleared.feishu.bots || [bot(cleared.feishu.app_id, "personal")];
          cleared.feishu.bots = list.filter(item => item.role !== role);
          if (action !== "clear") cleared.feishu.bots.push(bot(app_id, role));
          cleared.feishu.app_id = cleared.feishu.bots.find(item => item.role === "personal")?.app_id ?? "";
          return structuredClone(cleared);
        }
      });
      window.behavior.setHealth({});
    })()`);
    await selectSection("ZiNiao automation");
    await waitFor("document.querySelectorAll('.desktop-ziniao-candidate').length === 2", "ZiNiao suggestions");
    assert.ok(await js("Boolean(document.querySelector('.desktop-clear-integration'))"));
    assert.equal(await js("window.scanCount"), 1);
    assert.equal(await js(`document.querySelector('${pathInput}').value`), "");
    assert.equal(await js(`Boolean(document.querySelector('${dirty}'))`), false);
    assert.equal(await js("document.querySelector('.desktop-ziniao-advanced').open"), false);
    await click(".desktop-ziniao-advanced summary");
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.desktop-ziniao-advanced input'), el => [el.value, el.placeholder])"),
      [["", "/data/var/ziniao/webdriver"]]);

    await selectSection("Feishu integration");
    await click(".desktop-settings-modal button[type=submit]");
    await waitFor("Boolean(window.savedSettings) && !document.querySelector('.desktop-settings-modal button[type=submit]')", "saved Feishu");
    assert.ok(await js("Boolean(document.querySelector('.desktop-settings-modal:modal'))"));
    assert.equal(await js(`Boolean(document.querySelector('${dirty}'))`), false);
    assert.equal(await js("'ziniao' in window.savedSettings"), false);
    assert.equal(await js("window.savedSettings.feishu.app_id"), "cli_fedcba9876543210");
    assert.equal(await js("window.savedSettings.feishu.app_secret"), "fixture-secret");
    assert.equal(await js("document.querySelector('[data-setting=app-secret]').value"), "");
    await waitFor("document.querySelector('.desktop-feishu-actions button')", "new bot pairing available");
    assert.equal(await js("Boolean(document.querySelector('.desktop-feishu-owner code'))"), false);
    await click(".desktop-feishu-actions button");
    await waitFor("document.querySelector('.desktop-feishu-chat-link')?.href.endsWith('appId=' + window.savedSettings.feishu.app_id)", "new bot chat");
    await js("window.behavior.completeFeishuPairing()");
    await waitFor("document.querySelector('.desktop-feishu-bound-account strong')?.textContent === 'ou_fi…ure'", "paired status refresh");
    assert.equal(await js("Boolean(document.querySelector('.desktop-feishu-owner code'))"), false);
    await click(".desktop-settings-dismiss");
  });

  await step("pair a team admin and toggle group access without disturbing the personal bot", async () => {
    await click(".sidebar-settings-button");
    await selectSection("Feishu integration");
    assert.ok(await js("document.querySelector('.desktop-feishu-bot:last-child').textContent.includes('Not configured')"));
    await click(".desktop-feishu-bot:last-child");
    assert.equal(await js("document.querySelector('[data-setting=app-id]').value"), "");
    assert.equal(await js("Boolean(document.querySelector('.desktop-feishu-owner, .desktop-settings-danger'))"), false);
    await focus("[data-setting=app-id]");
    await win.webContents.insertText("cli_123456789abcdef0");
    const submit = ".desktop-integration-fields button[type=submit]";
    assert.equal(await js(`document.querySelector('${submit}').disabled`), true);
    await focus("[data-setting=app-secret]");
    await win.webContents.insertText("second-bot-secret");
    await click(submit);
    await waitFor("window.savedSettings.feishu.role === 'team' && document.querySelector('#feishu-owner')?.textContent === 'Admin pairing'", "team saved");
    const toggle = ".desktop-feishu-groups input[role=switch]";
    await waitFor(`document.querySelector('${toggle}')?.checked === false && !document.querySelector('${toggle}').disabled`, "group starts disabled");
    const notes = await js(`Array.from(document.querySelectorAll(".desktop-feishu-group:last-child .desktop-feishu-bot-name > span"),
      el => [el.textContent, getComputedStyle(el).fontSize, getComputedStyle(el).color])`);
    assert.deepEqual(notes.map(note => note[0]), ["oc_left", "Bot no longer in group. Access can be revoked."]);
    assert.deepEqual(notes[1].slice(1), notes[0].slice(1));
    await click(toggle);
    await waitFor(`document.querySelector('${toggle}').checked && !document.querySelector('${toggle}').disabled`, "group allowed");
    await click(toggle);
    await waitFor(`!document.querySelector('${toggle}').checked && !document.querySelector('${toggle}').disabled`, "group revoked");
    assert.equal(await js("window.savedSettings.feishu.target_app_id"), "");
    await waitFor("document.querySelector('.desktop-feishu-actions button')", "second bot ready");
    await click(".desktop-feishu-actions button");
    await waitFor("document.querySelector('.desktop-feishu-chat-link')?.href.endsWith('appId=cli_123456789abcdef0')", "second bot link");
    await click(".desktop-feishu-bot:first-child");
    await waitFor("document.querySelector('.desktop-feishu-bound-account strong')", "first bot still paired");
    assert.equal(await js("Boolean(document.querySelector('.desktop-feishu-owner code'))"), false);
    await click(".desktop-feishu-bot:last-child");
    await waitFor("document.querySelector('.desktop-feishu-owner code')", "second code restored");
    await click(".desktop-settings-danger summary");
    await click(".desktop-clear-integration");
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal h2')?.textContent.includes('cli_123456789abcdef0')", "specific bot confirmation");
    await click(".desktop-confirm-dialog button[data-variant=danger]");
    await waitFor("window.savedSettings.feishu.action === 'clear' && !document.querySelector('.desktop-feishu-owner')", "team cleared");
    assert.ok(await js("document.querySelector('.desktop-feishu-bot:last-child').textContent.includes('Not configured')"));
    assert.equal(await js("window.savedSettings.feishu.role"), "team");
    await click(".desktop-feishu-bot:first-child");
    await waitFor("document.querySelector('.desktop-feishu-bound-account strong')", "personal still paired");
    assert.equal(await js("window.savedSettings.feishu.target_app_id"), "cli_123456789abcdef0");
    assert.equal(await js("document.querySelector('[data-setting=app-id]').value"), "cli_fedcba9876543210");
    await click(".desktop-settings-dismiss");
  });

  await step("explicit ZiNiao app choices sync the path and version", async () => {
    await click(".sidebar-settings-button");
    await selectSection("ZiNiao automation");
    await waitFor("document.querySelectorAll('.desktop-ziniao-candidate').length === 2", "ZiNiao suggestions on re-entry");
    await click(".desktop-ziniao-app-input .ui-button:not(.ui-icon-button)");
    assert.equal(await js(`document.querySelector('${pathInput}').value`), apps[0].path);
    await click(".desktop-ziniao-candidate button");
    assert.equal(await js(`document.querySelector('${pathInput}').value`), apps[1].path);
    assert.equal(await js("document.querySelector('.desktop-integration-fields select').value"), "v5");
    await js("window.lxe.desktop.detectZiniaoApps = async () => []; void 0");
    await click(".desktop-ziniao-app-input .ui-button:not(.ui-icon-button)");
    assert.ok(await js("document.querySelector('.desktop-settings-content').innerText.includes('choose it manually')"));
    assert.equal(await js(`document.querySelector('${pathInput}').value`), apps[1].path);
  });

  await step("media shows company priority and requires confirmation before charging a personal key", async () => {
    await load("?app=1&platform=win32");
    await click(".sidebar-settings-button");
    await selectSection("Models & balance");
    const change = ".desktop-media-status button";
    await js(`window.lxe.desktop.confirmPersonalMedia = async id => {
      window.personalMedia = id;
      const cloud = await window.lxe.desktop.getCloudState();
      return { ...cloud, native_access: { ...cloud.native_access, paused_media: ["openai_image"] } };
    };
    behavior.ui.cloud({native_access: {status:"connected", model_status:"ready", media:["image"], paused_media:["openai_image","video"]}})`);
    await waitFor("document.querySelector('.desktop-media-status button')?.textContent === 'Use personal key'", "personal fallback");
    assert.equal(await js("document.querySelectorAll('.desktop-media-list select').length"), 0);
    assert.equal(await js("document.querySelectorAll('.desktop-media-status button').length"), 1);
    assert.deepEqual(await js("[...document.querySelectorAll('.desktop-media-status .ui-badge')].map(el => el.textContent)"),
      ["Company", "Company key unavailable · Paused", "Company key unavailable · Paused"]);
    await click(change);
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal')?.textContent.includes('billed to your personal account')", "billing notice");
    assert.ok(await js("document.querySelector('.desktop-confirm-dialog h2').textContent.includes('HappyWan')"));
    await click(".desktop-confirm-dialog button[data-autofocus]");
    assert.equal(await js("Boolean(window.personalMedia)"), false);
    await click(change);
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal')", "reopened confirmation");
    await js('behavior.ui.cloud({native_access:{status:"connected",model_status:"ready",media:["image","video"]}})');
    await waitFor("!document.querySelector('.desktop-confirm-dialog')", "company recovery dismisses stale consent");
    await js('behavior.ui.cloud({native_access:{status:"pending",model_status:"unavailable",media_syncing:false,media:[],paused_media:["video"]}})');
    await waitFor("document.querySelector('.desktop-media-status button')", "cleared cache still offers personal consent");
    await click(change);
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal')", "consent before refresh");
    await js('behavior.ui.cloud({native_access:{status:"pending",model_status:"unavailable",media_syncing:true,media:[],paused_media:[]}})');
    await waitFor("!document.querySelector('.desktop-confirm-dialog')", "new sync dismisses stale consent");
    assert.equal(await js("Boolean(window.personalMedia)"), false);
    await waitFor("!document.querySelector('.desktop-media-status button') && document.querySelector('.desktop-media-list').textContent.includes('Waiting for models')", "sync is not an outage");
    await js('behavior.ui.cloud({native_access:{status:"connected",model_status:"ready",media:["image"],paused_media:["video","openai_image"]}})');
    await waitFor("document.querySelector('.desktop-media-status button')", "personal fallback after fresh outage");
    await click(change);
    await click(".desktop-confirm-dialog button[data-variant=primary]");
    await waitFor("window.personalMedia === 'video' && document.querySelector('.desktop-media-list').textContent.includes('Personal key')", "confirmed video fallback");
    await js('behavior.ui.cloud({native_access:{status:"connected",model_status:"ready",media:["image","video"]}})');
    await waitFor("document.querySelectorAll('.desktop-media-status [data-tone=success]').length === 2", "company restored");
    assert.ok(await js("document.querySelector('.desktop-media-list').textContent.includes('No key configured')"));
  });

  await step("saving a workspace keeps the key and diagnostic drafts independent", async () => {
    await load("?app=1&platform=win32");
    await js(`window.lxe.desktop.saveSetup = async input => {
      window.workspaceSaved = input;
      return { ...await window.lxe.desktop.getSetupState(), workspace_root: input.workspace_root };
    }; void 0`);
    await click(".sidebar-settings-button");
    await selectSection("Logs & diagnostics");
    await js(`const profile = document.querySelector('.desktop-integration-fields select');
      profile.value = 'diagnostic'; profile.dispatchEvent(new Event('change', { bubbles: true }))`);
    const submit = ".desktop-integration-fields button[type=submit]";
    await click(submit);
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal')", "diagnostic confirmation");
    await click(".desktop-confirm-dialog button[data-autofocus]");
    await click(".desktop-cancel-changes");
    assert.equal(await js(`Boolean(document.querySelector('${dirty}'))`), false);
    assert.equal(await js("document.querySelector('.desktop-integration-fields select').value === 'diagnostic'"), false);
    await js("document.querySelector('.desktop-integration-fields select').value = 'diagnostic'; document.querySelector('.desktop-integration-fields select').dispatchEvent(new Event('change',{bubbles:true}))");
    await selectSection("Models & balance");
    await click("[data-provider=deepseek] button");
    const key = ".desktop-local-model-card input[type=password]";
    const keySubmit = ".desktop-local-model-card button[type=submit]";
    assert.equal(await js("document.querySelectorAll('.desktop-settings-modal button[type=submit]').length"), 0);
    await focus(key);
    await win.webContents.insertText("fixture-only");
    await waitFor(`document.querySelector('${dirty}') && document.querySelector('${keySubmit}')`, "unsaved key");
    assert.equal(await js(`Boolean(document.querySelector('${submit}'))`), false);
    await selectSection("General");
    await focus(".desktop-path-input input");
    await win.webContents.insertText("-edited");
    await click(submit);
    await waitFor(`window.workspaceSaved && !document.querySelector('${submit}')`, "workspace saved alone");
    assert.deepEqual(await js("Object.keys(window.workspaceSaved)"), ["workspace_root"]);
    assert.ok(await js("window.workspaceSaved.workspace_root.includes('-edited')"));
    await selectSection("Models & balance");
    assert.equal(await js(`document.querySelector('${key}').value`), "fixture-only");
    assert.equal(await js("document.querySelectorAll('.desktop-settings-nav-item .desktop-settings-dirty-dot').length"), 2);
    await click(".desktop-settings-dismiss");
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal h2')?.textContent === 'Discard unsaved changes?'", "discard confirmation");
    await click(".desktop-confirm-dialog button[data-autofocus]");
    assert.equal(await js(`document.querySelector('${key}').value`), "fixture-only");
    await click(".desktop-settings-dismiss");
    await click(".desktop-confirm-dialog button[data-variant=danger]");
    await click(".sidebar-settings-button");
    await selectSection("Models & balance");
    assert.equal(await js(`Boolean(document.querySelector('${key}'))`), false);
    assert.equal(await js("document.querySelectorAll('.desktop-settings-dirty-dot').length"), 0);
  });
};
