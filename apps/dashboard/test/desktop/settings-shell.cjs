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
      ["Sign in with Feishu", "Skip for now"]);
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
    await js('window.lxe.desktop.signInAccount = async () => ({name:"Signed in"}); void 0');
    await click(primary);
    await waitFor(ready, "signed in without a model");
    await verifyReopen();
  });

  await step("a verified company device bypasses welcome even without a model", async () => {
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
    await js(`Object.assign(window.lxe.desktop, {
      signInAccount: () => new Promise(resolve => { window.finishLogin = resolve; }),
      cancelAccountLogin: async () => { window.cancelled = true; }
    }); void 0`);
    await click(primary);
    await js('behavior.ui.cloud({permission_status:"verified", device_context:undefined})');
    await waitFor(ready, "recognized after startup");
    await waitFor("window.cancelled", "pending browser login cancelled when the verified device enters");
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
    assert.equal(await js("document.querySelectorAll('dialog:modal .desktop-settings-nav-item').length"), 9);
    for (const [query, expected] of [["Account", "Account & Cloud"], ["Company cloud", "Account & Cloud"],
      ["Language", "General"], ["Version", "Runtime status"]]) {
      await focus(".desktop-settings-search input");
      await win.webContents.insertText(query);
      await waitFor(`Array.from(document.querySelectorAll('.desktop-settings-nav-item strong')).some(el => el.textContent === ${JSON.stringify(expected)})`, query);
      if (query !== "Account") {
        assert.deepEqual(await js("Array.from(document.querySelectorAll('.desktop-settings-nav-item strong'), el => el.textContent)"), [expected]);
      }
      await click(".desktop-settings-search button");
    }
    for (const label of ["Runtime status", "Account & Cloud", "Appearance", "Models & balance",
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
  await step("editing the Feishu App ID marks the section dirty and offers Save", async () => {
    await selectSection("Feishu integration");
    assert.equal(await js(`Boolean(document.querySelector('${dirty}'))`), false);
    await focus(".desktop-settings-content input");
    await win.webContents.insertText("-edited");
    await waitFor(`Boolean(document.querySelector('${dirty}'))`, "dirty indicator");
    assert.equal(await js("document.querySelector('.desktop-integration-fields button[type=submit]').textContent"), "Save");
  });

  await step("cancelling Clear leaves the draft and the settings dialog open", async () => {
    await click(".desktop-settings-danger summary");
    await click(".desktop-clear-integration");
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
          cleared.feishu.app_id = input.feishu.app_id;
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
    assert.ok(await js("window.savedSettings.feishu.app_id.includes('-edited')"));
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
