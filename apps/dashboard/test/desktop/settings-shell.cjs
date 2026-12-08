const assert = require("node:assert/strict");

module.exports = async ({ win, js, step, load, waitFor, click, focus }) => {
  const selectSection = async (label, heading = label) => {
    await js(`Array.from(document.querySelectorAll('.desktop-settings-nav-item'))
      .find(button => button.querySelector('strong').textContent === ${JSON.stringify(label)}).click()`);
    await waitFor(`document.querySelector('.desktop-settings-content h3')?.textContent === ${JSON.stringify(heading)}`, heading);
  };

  await step("incomplete setup shows onboarding", async () => {
    await load("?app=1&complete=false");
    await waitFor("document.querySelector('[data-lxe-root-state=setup] h1')?.textContent === 'Set up your LXE Agent'", "first launch");
    assert.equal(await js("Boolean(document.querySelector('.sidebar-settings-button'))"), false);
    assert.equal(await js("document.querySelector('.desktop-settings-nav-item[aria-current=page] strong').textContent"), "Account");
    assert.ok(await js("document.querySelector('.desktop-onboarding-footer').textContent.includes('Sign in with Feishu')"));
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu'", "onboarding sign-in");
    await js(`Object.assign(window.lxe.desktop, {
      getAccount: async () => ({ name: "Expired account", departments: [], department_sync_status: "ok", expired: true }),
      signInAccount: async () => ({ name: "Active account", departments: [], department_sync_status: "ok" }),
      signOutAccount: async () => {}
    }); void 0`);
    await selectSection("Appearance"); await selectSection("Account");
    await waitFor("document.querySelector('.desktop-settings-content [role=alert]')?.textContent.includes('session expired')", "expired account notice");
    const actions = ".desktop-account-actions button";
    assert.deepEqual(await js(`[...document.querySelectorAll('${actions}')].map(button => button.textContent)`), ["Sign in again", "Sign out"]);
    await click(actions);
    await waitFor("document.querySelector('.desktop-account-identity h4')?.textContent === 'Active account'", "signed in again");
    await selectSection("Appearance"); await selectSection("Account");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in again'", "restored expired account");
    await click(actions + ":last-child");
    await waitFor("document.querySelector('.desktop-account-actions button')?.textContent === 'Sign in with Feishu'", "signed out from lock");
  });

  await step("complete setup renders the app and each settings section", async () => {
    await load("?app=1");
    await waitFor("document.querySelector('[data-lxe-root-state=ready] .sidebar-settings-button')", "app child");
    await js(`Object.assign(window.lxe.desktop, {
      getAccount: async () => null,
      getUsageBalance: async () => ({ status: "ready", source: "cloud", balances: [{ currency: "CNY", total_balance: "5.72" }], updated_at: null, error: null }),
      saveSetup: async () => { window.settingsSaveCalls++; }
    }); window.settingsSaveCalls = 0`);
    await click(".sidebar-settings-button");
    assert.equal(await js("document.querySelectorAll('dialog:modal .desktop-settings-nav-item').length"), 10);
    for (const label of ["Runtime status", "Account", "Appearance", "Company cloud", "Model settings",
      "Usage", "ZiNiao automation", "ERP accounts", "Feishu", "Logs & diagnostics"]) {
      await selectSection(label, label === "ERP accounts" ? "Mabang TMS" : label);
    }
  });

  const dirty = ".desktop-settings-nav-item[aria-current=page] .desktop-settings-dirty-dot";
  await step("editing the Feishu App ID marks the section dirty and offers Save", async () => {
    await selectSection("Feishu");
    assert.equal(await js(`Boolean(document.querySelector('${dirty}'))`), false);
    await focus(".desktop-settings-content input");
    await win.webContents.insertText("-edited");
    await waitFor(`Boolean(document.querySelector('${dirty}'))`, "dirty indicator");
    assert.equal(await js("document.querySelector('.desktop-settings-modal button[type=submit]').textContent"), "Save settings");
  });

  await step("cancelling Clear leaves the draft and the settings dialog open", async () => {
    await click(".desktop-clear-integration");
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal h2')?.textContent === 'Clear Feishu settings?'", "clear confirmation");
    await click(".desktop-confirm-dialog button[data-autofocus]");
    assert.equal(await js("Boolean(document.querySelector('.desktop-confirm-dialog'))"), false);
    assert.equal(await js("Boolean(document.querySelector('.desktop-settings-modal:modal'))"), true);
    assert.ok(await js(`Boolean(document.querySelector('${dirty}'))`));
    assert.equal(await js("window.settingsSaveCalls"), 0);
  });
};
