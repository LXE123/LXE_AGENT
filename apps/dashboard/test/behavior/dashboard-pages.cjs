const { assertFocus } = require("./focus.cjs");
const assert = require('node:assert/strict');
module.exports = async ({ win, js, step, load, waitFor, click, realClick, key, focus, settle, state }) => {
  const open = async (section = 'sessions', extra = '') => {
    await load(`?app=1&workspaces=1&contracts=1&section=${section}${extra}`);
    await waitFor("Boolean(document.querySelector('.app-shell'))", 'App ready');
    await settle();
  };
  const textClick = async (text, scope = 'body') => {
    const expression = `Array.from(document.querySelector(${JSON.stringify(scope)}).querySelectorAll('button')).find(e=>(e.querySelector('strong, .workbench-tool-name')?.textContent ?? e.textContent).trim()===${JSON.stringify(text)})`;
    await waitFor(`Boolean(${expression})`, `button ${text}`);
    await js(`(${expression}).click()`); await settle();
  };
  const operations = async () => (await state()).calls.map(c => c.operation);
  const catalogReads = async () => (await state()).calls
    .filter(call => ['models.list', 'models.current', 'skills.list', 'commands.list', 'toolsets.list', 'mcp.servers.list'].includes(call.operation) && !call.input?.session_id)
    .map(call => call.operation).sort();
  await step('primary navigation, capability destinations and active-page query gates', async () => {
    await open('activity');
    assert.equal(await js("document.querySelectorAll('.navigation-rail-button').length"), 5);
    assert.equal((await operations()).includes('models.list'), false);
    assert.equal((await operations()).includes('toolsets.list'), false);
    const expected = [];
    assert.deepEqual(await catalogReads(), expected);
    await click('.tab-capabilities');
    await waitFor("document.querySelectorAll('.workspace-view-header nav button').length===4", 'capability navigation');
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.workspace-view-header nav button')).map(e=>e.textContent)"), ['Skills', 'Tools', 'MCP services', 'Models']);
    expected.push('skills.list', 'commands.list');
    assert.deepEqual(await catalogReads(), expected.sort());
    const legacy = '.skills-catalog button:has(h3[title="fixture-skill old"])';
    await waitFor(`document.querySelector('${legacy}')?.textContent.includes('Rename required')`, 'legacy skill name warning');
    assert.equal(await js("document.querySelector('.skills-catalog button:has(h3[title=\"imagegen\"])').textContent.includes('Rename required')"), false);
    await click(legacy);
    await waitFor("document.querySelector('.skill-detail-modal')?.textContent.includes('Original local instructions')", 'legacy skill remains readable');
    assert.match(await js("document.querySelector('.skill-detail-modal').textContent"), /set the SKILL.md name and folder/);
    assert.equal(await js("document.querySelector('.skill-detail-modal .skill-use').disabled"), true);
    await key("Escape"); await settle();
    await textClick('Tools', '.workspace-view-header nav');
    await waitFor("document.querySelector('.workspace-view-content')?.textContent.includes('fixture_lookup')", 'MCP tool in Tools');
    assert.equal((await operations()).includes('mcp.servers.list'), false, 'Tools only reads the tool catalog');
    expected.push('toolsets.list');
    assert.deepEqual(await catalogReads(), expected.sort());
    await textClick('MCP services', '.workspace-view-header nav');
    await waitFor("document.querySelector('.workspace-view-content')?.textContent.includes('Fixture server')", 'MCP server in MCP services');
    assert.ok((await operations()).includes('mcp.servers.list'));
    expected.push('mcp.servers.list');
    assert.deepEqual(await catalogReads(), expected.sort());
    assert.equal(await js("document.querySelectorAll('.connection-row').length"), 2, 'disabled servers without tools remain visible');
    assert.equal(await js("document.querySelector('.workspace-view-content').textContent.includes('fixture_lookup')"), false);
    await textClick('Models', '.workspace-view-header nav');
    await waitFor("Boolean(document.querySelector('.model-card'))", 'models loaded');
    assert.equal(await js("document.querySelector('.workspace-view-header nav [aria-current=page]').textContent"), 'Models');
    expected.push('models.list', 'models.current');
    assert.deepEqual(await catalogReads(), expected.sort());
    await click('.tab-activity');
    await waitFor("document.querySelector('.activity-theme [role=tab][aria-selected=true]')?.textContent.includes('Token usage')",
      'activity opens directly on token usage');
    assert.equal(await js("document.querySelector('.ui-view-nav')"), null);
    assert.equal(await js("document.querySelectorAll('.activity-theme [role=tab]').length"), 3);
    await js('history.back()');
    await waitFor("document.querySelector('.workspace-view-header nav [aria-current=page]')?.textContent==='Models'", 'back restores capability selection');
    await click('.tab-sessions');
    await waitFor("Boolean(document.querySelector('.conversation-compose-box'))", 'conversation ready');
    assert.equal(await js("document.querySelectorAll('.conversation-start .reference-editor').length"), 1);
    assert.ok((await operations()).includes('models.list'));
    assert.deepEqual(await catalogReads(), expected.sort(), 'sessions and the restored Models page reuse the catalog');
    // Age the cached responses beyond the five-minute model stale time.
    await js('void (Date.now = ((now) => () => now() + 360_000)(Date.now))');
    await click('.tab-capabilities');
    await waitFor("Boolean(document.querySelector('.model-card'))", 'stale model catalog visible');
    expected.push('models.list', 'models.current');
    assert.deepEqual(await catalogReads(), expected.sort(), 'Models refreshes its stale catalog once');
    await click('.tab-sessions');
    await click('.tab-activity');
    await click('.tab-capabilities');
    assert.deepEqual(await catalogReads(), expected, 'the refreshed catalog is reused in both directions');
  });
  await step('skill details insert references for every source and require confirmation to delete a user skill', async () => {
    await open('sessions', '&language=zh');
    await click('.tab-capabilities');
    await textClick('技能', '.workspace-view-header nav');
    const showSkill = async (name, managed) => {
      await click(`.skills-catalog button:has(h3[title="${name}"])`);
      await waitFor("Boolean(document.querySelector('.skill-detail-modal .skill-detail-body'))", name + ' preview');
      assert.equal(await js("Boolean(document.querySelector('.skill-detail-modal .skill-delete-button'))"), managed);
    };
    await showSkill('disabled-demo', true);
    assert.equal(await js("document.querySelector('.skill-detail-modal .skill-use').disabled"), true);
    await click('.skill-delete-button');
    await waitFor("document.querySelector('.skill-delete-confirm')?.textContent.includes('无法撤销')", 'permanent deletion warning');
    assert.equal(await js("document.activeElement.textContent"), '取消');
    await key('Escape'); await settle();
    assert.ok(!(await operations()).includes('skills.user.delete'));
    await click('.skill-delete-button');
    await textClick('永久删除', '.skill-delete-confirm');
    await waitFor("!document.querySelector('.skill-detail-modal, h3[title=\"disabled-demo\"]')", 'deleted user skill removed');
    assert.deepEqual((await state()).calls.filter(call => call.operation === 'skills.user.delete').map(call => call.input),
      [{ id: 'disabled-demo', version: '1', permanent: true }]);
    for (const name of ['imagegen', 'shared-demo', 'user-demo']) {
      await showSkill(name, name === 'user-demo');
      assert.equal(await js("document.querySelector('.skill-detail-modal .skill-use').disabled"), false);
      await realClick('.skill-detail-modal .skill-use');
      await waitFor(`document.activeElement.matches('.reference-editor') && Array.from(document.activeElement.querySelectorAll('[data-skill-reference]')).at(-1)?.textContent === '/${name}'`, name + ' reference focused');
      assert.equal(await js("document.querySelector('.skill-detail-modal')"), null);
      assert.ok(!(await operations()).includes('sessions.send'));
      if (name !== 'user-demo') await click('.tab-capabilities');
    }
    assert.deepEqual(await js("Array.from(document.querySelectorAll('.reference-editor [data-skill-reference]'), el => el.textContent)"),
      ['/imagegen', '/shared-demo', '/user-demo']);
    await js("sessionStorage.removeItem('lxe.composer-draft.' + document.querySelector('.reference-editor').dataset.session)");
  });
  await step('the panel reports only the visible view’s refresh and refetch error', async () => {
    await open('capabilities', '&runtime=offline');
    await textClick('MCP services', '.workspace-view-header nav');
    assert.deepEqual(await catalogReads(), [], 'the offline page makes no catalog requests');
    const indicator = '.content-panel > .dashboard-refresh-indicator';
    const notice = '.content-panel > .dashboard-query-notice';
    await js("behavior.ui.hold('mcp.servers.list'); behavior.setHealth({gateway:'ready', agent_cli:'ready'})");
    await waitFor("behavior.state().calls.some(c => c.operation === 'mcp.servers.list')", 'first MCP read');
    assert.equal(await js(`Boolean(document.querySelector('${indicator}'))`), false, 'initial pending data uses the page loader');
    await js("behavior.ui.release('mcp.servers.list')");
    await waitFor("Boolean(document.querySelector('.mcp-toggle'))", 'server list ready');
    await js("behavior.ui.hold('mcp.servers.list'); behavior.ui.fail('mcp.servers.list', true)");
    await textClick('Disable', '.workspace-view-content');
    await waitFor(`Boolean(document.querySelector('${indicator}'))`, 'background refresh in the panel');
    await js(`window.hiddenFrames = 0; window.reportFlashes = 0;
      function sample() {
        if (document.querySelector('.tab-sessions[aria-current=page]')) {
          window.hiddenFrames++;
          if (document.querySelector('${indicator}, ${notice}')) window.reportFlashes++;
        }
        window.reportFrame = requestAnimationFrame(sample);
      }
      sample()`);
    await click('.tab-sessions');
    assert.equal(await js(`Boolean(document.querySelector('${indicator}, ${notice}'))`), false, 'hidden capabilities report excluded');
    await click('.tab-capabilities');
    await js('cancelAnimationFrame(window.reportFrame)');
    assert.ok(await js('hiddenFrames > 0'), 'sampled Sessions at paint time');
    assert.equal(await js('reportFlashes'), 0, 'no frames flash the hidden report');
    await waitFor(`Boolean(document.querySelector('${indicator}'))`, 'pending refetch visible again');
    await js("behavior.ui.release('mcp.servers.list')");
    await waitFor(`document.querySelector('${notice}')?.textContent.includes('EACCES: fixture mcp.servers.list denied')`, 'refetch error in the panel');
    assert.equal(await js(`Boolean(document.querySelector('${indicator}'))`), false);
    await textClick('Tools', '.workspace-view-header nav');
    assert.equal(await js(`Boolean(document.querySelector('${notice}'))`), false, 'the previous view’s error is cleared');
  });
  await step('browser Back and Forward restore a workbench tool and the active capabilities view', async () => {
    await open('capabilities', '&platform=win32');
    await textClick('Models', '.workspace-view-header nav');
    await click('.tab-sessions');
    await focus('.reference-editor');
    await win.webContents.insertText('Draft before Workbench');
    await waitFor("document.querySelector('.reference-editor').textContent === 'Draft before Workbench'", 'draft entered');
    await click('.tab-workbench');
    await textClick('Settings & tools', '.workbench-index-header nav');
    await textClick('FBA templates & data sources', '.workbench-tool-grid');
    await waitFor("Boolean(document.querySelector('#input-assets-title'))", 'workbench tool visible');
    assert.deepEqual(await js('history.state'), { section: 'workbench', view: 'input-assets' });
    await click('.tab-capabilities');
    const models = "document.querySelector('.tab-capabilities[aria-current=page]') && document.querySelector('.model-card') && document.querySelector('.workspace-view-header nav [aria-current=page]')?.textContent === 'Models'";
    await waitFor(models, 'Models visible');
    const length = await js('history.length');
    await click('.tab-capabilities');
    assert.equal(await js('history.length'), length, 'reopening the current route adds no entry');
    await js('history.back()');
    await waitFor("document.querySelector('.tab-workbench[aria-current=page]') && document.querySelector('#input-assets-title')", 'Back restores workbench tool');
    await js('history.forward()');
    await waitFor(models, 'Forward restores Models');
    assert.deepEqual(await js('history.state'), { section: 'capabilities', view: 'models' });
    assert.equal(await js("document.querySelectorAll('.tab-workbench').length"), 0);
    await click('.tab-sessions');
    await waitFor("document.querySelector('.reference-editor')?.textContent === 'Draft before Workbench'", 'returning Home restores the draft');
  });
  await step('an existing conversation uses its session model and opens runtime diagnostics in settings', async () => {
    await open('sessions');
    await click('[data-session-id="Default chat"] .session-index-open');
    await waitFor("behavior.state().calls.some(c => c.operation === 'models.current' && c.input.session_id === 'Default chat')", 'session model requested');
    assert.equal(await js("!!document.querySelector('.runtime-status-trigger, .runtime-status-popover')"), false);
    assert.equal((await operations()).includes('channels.health'), false);
    assert.equal((await catalogReads()).includes('models.current'), false, 'no global model request in chat');
    await realClick('.sidebar-settings-button');
    await textClick('Runtime status', '.desktop-settings-nav');
    await waitFor("document.querySelectorAll('.desktop-status-panel .desktop-health-card').length === 3", 'service diagnostics');
    assert.ok(await js("!!document.querySelector('.desktop-status-panel .desktop-restart-button')"));
    await key('Escape');
    await waitFor("!document.querySelector('.desktop-settings-modal')", 'diagnostics dismissed');
    assert.equal(await js("document.activeElement.matches('.sidebar-settings-button')"), true);
  });
  await step('model gallery keeps exact accessible values, local marks and reduced-motion behavior', async () => {
    await open('sessions');
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    await waitFor("document.querySelector('.conversation-compose-trailing .conversation-model-trigger:enabled')", 'model choices ready');
    await realClick('.conversation-compose-trailing .conversation-model-trigger');
    await realClick('.conversation-model-menu:popover-open .ui-menu-item-text', 'Kimi K3');
    await waitFor("document.querySelector('.conversation-compose-trailing .conversation-model-trigger:enabled')?.textContent.includes('Kimi K3')", 'Kimi selected');
    assert.equal(await js("!!document.querySelector('.conversation-model-menu:popover-open')"), false);
    assert.ok(await js("document.activeElement.matches('.conversation-compose-trailing .conversation-model-trigger')"), 'model selection restores trigger focus');
    assert.equal((await state()).calls.findLast(call => call.operation === 'models.update')?.input.model, 'k3');
    await click('.tab-capabilities'); await textClick('Models', '.workspace-view-header nav');
    await waitFor("Boolean(document.querySelector('.model-card'))", 'model gallery');
    assert.ok(await js("document.querySelector('.model-card option[value=k3]')?.textContent.includes('Kimi K3')"));
    assert.equal(await js("document.querySelectorAll('.model-card button').length"), 0, 'catalog is read-only');
    assert.ok(await js("Array.from(document.querySelectorAll('.model-card [aria-label]')).some(e=>e.getAttribute('aria-label').replaceAll(',','').includes('1000000'))"));
    const images = await js("Promise.all(Array.from(document.querySelectorAll('.model-card img')).map(async img=>{await img.decode();return {local:new URL(img.src).origin===location.origin,width:img.naturalWidth}}))");
    assert.ok(images.length > 0 && images.every(image => image.local && image.width > 0));
    try {
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await settle();
      assert.equal(await js("getComputedStyle(document.querySelector('.model-card[data-provider=\"kimi_coding\"].item-active'), '::after').animationName"), 'none', 'catalog model metadata stays still even without reduced motion');
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await settle();
      assert.equal(await js("matchMedia('(prefers-reduced-motion: reduce)').matches"), true);
      assert.equal(await js("getComputedStyle(document.querySelector('[data-provider=\"kimi_coding\"]'), '::after').animationName"), 'none');
    } finally { win.webContents.debugger.detach(); }
  });
  await step('MCP toggle blocks duplicate saves, rolls back errors and persists a retry', async () => {
    await open('capabilities');
    await textClick('Tools', '.workspace-view-header nav');
    await waitFor("document.body.textContent.includes('fixture_lookup')", 'cache tool catalog before toggle');
    const catalogReads = (await operations()).filter(op => op === 'toolsets.list').length;
    await textClick('MCP services', '.workspace-view-header nav');
    await js("behavior.ui.hold('mcp.servers.update');behavior.ui.fail('mcp.servers.update',true)");
    await textClick('Disable', '.workspace-view-content');
    assert.equal(await js("document.querySelector('.mcp-toggle').disabled"), true);
    await js("behavior.ui.release('mcp.servers.update')");
    await waitFor("document.body.textContent.includes('EACCES: fixture mcp.servers.update denied')", 'MCP error retained');
    await js("behavior.ui.fail('mcp.servers.update',false)");
    await textClick('Disable', '.workspace-view-content');
    await waitFor("document.querySelector('.mcp-toggle')?.textContent==='Enable'", 'MCP disabled');
    assert.deepEqual((await state()).calls.filter(c=>c.operation==='mcp.servers.update').map(c=>c.input),
      [{name:'fixture-server',enabled:false},{name:'fixture-server',enabled:false}]);
    assert.equal((await operations()).filter(op => op === 'toolsets.list').length, catalogReads, 'inactive tool catalog is not fetched on toggle');
    await textClick('Tools', '.workspace-view-header nav');
    await waitFor("Boolean(document.querySelector('.tools-catalog')) && !document.querySelector('.workspace-view-content').textContent.includes('fixture_lookup')", 'cached tools refreshed after MCP disable');
    assert.ok((await operations()).filter(op => op === 'toolsets.list').length > catalogReads);
    assert.equal(await js("document.querySelector('.workspace-view-content').textContent.includes('fixture_lookup')"), false);
  });
  await step('add remote and local MCP services, then explicitly sign in without restarting', async () => {
    await open('capabilities');
    await textClick('MCP services', '.workspace-view-header nav');
    const enter = (name, value) => js(`document.querySelector('.mcp-form [name="${name}"]').value=${JSON.stringify(value)}`);
    await textClick('Add service');
    for (const width of [600, 1200]) {
      win.setSize(width, 900);
      await settle();
      const { formWidth, available, left, right } = await js(`(() => {
        const form = document.querySelector('.mcp-form').getBoundingClientRect();
        const page = document.querySelector('.workspace-view-content').getBoundingClientRect();
        return { formWidth: form.width, available: page.width, left: form.left - page.left, right: page.right - form.right };
      })()`);
      assert.ok(Math.abs(left - right) <= 1, `form margins at ${width}px: ${left} and ${right}`);
      assert.equal(formWidth, Math.min(680, available));
    }
    await enter('name', 'orders');
    await enter('url', 'https://example.test/mcp');
    await click('fieldset:not([hidden]) > details > summary');
    await enter('token', 'ORDERS_TOKEN');
    await js("behavior.ui.fail('mcp.servers.add',true)");
    await textClick('Save', '.mcp-form');
    await waitFor("document.querySelector('.mcp-form [role=alert]')?.textContent.includes('EACCES')", 'save error visible inline');
    assert.equal(await js("document.querySelector('[name=token]').value"), 'ORDERS_TOKEN');
    await js("behavior.ui.fail('mcp.servers.add',false)");
    await textClick('Save', '.mcp-form');
    await waitFor("document.querySelectorAll('.connection-row').length === 3 && document.body.textContent.includes('orders')", 'saved remote configuration');
    assert.equal(await js("Boolean(document.querySelector('.connection-state'))"), false, 'settings do not claim a live connection');
    await textClick('Add service');
    await enter('name', 'local');
    await click('input[name=transport][value=stdio]');
    await enter('command','node');
    await click('button[aria-label="Add item · Arguments"]');
    await enter('args','/with spaces/fixture.js');
    await textClick('Save', '.mcp-form');
    await waitFor("document.querySelectorAll('.connection-row').length === 4", 'both kinds in list');
    const inputs = (await state()).calls.filter(c=>c.operation==='mcp.servers.add').map(c=>c.input);
    assert.deepEqual(inputs.at(-1), {name:'local',transport:'stdio',command:'node',args:['/with spaces/fixture.js'],env:{}});
    assert.deepEqual(inputs.at(-2), {name:'orders',transport:'streamable-http',url:'https://example.test/mcp',bearer_token_env_var:'ORDERS_TOKEN',headers:{},env_headers:{}});
    assert.equal((await operations()).includes('restartAgent'),false);
    assert.equal((await operations()).includes('mcp.servers.login'),false);
    const actions = await js("Array.from(document.querySelectorAll('.connection-row'), row => Array.from(row.querySelectorAll('.mcp-row-actions button'), button => button.matches('.mcp-toggle')))");
    assert.deepEqual(actions, [[true], [true], [true], [true]], 'each configuration row only offers its enable/disable action');
  });
  await step('MCP list failures are shown independently of tool catalog data', async () => {
    await open();
    await js("behavior.ui.fail('mcp.servers.list',true)");
    await click('.tab-capabilities');
    await textClick('Tools', '.workspace-view-header nav');
    await waitFor("document.body.textContent.includes('fixture_lookup')", 'tool catalog loaded');
    await textClick('MCP services', '.workspace-view-header nav');
    await waitFor("document.querySelector('.connections-page')?.textContent.includes('EACCES: fixture mcp.servers.list denied')", 'MCP list error');
    assert.equal(await js("document.querySelectorAll('.connection-row').length"), 0);
  });
  const settings = async () => { await open(); await click('.sidebar-settings-button'); await waitFor("Boolean(document.querySelector('.desktop-settings-modal'))", 'settings dialog'); };
  await step('underline tabs preserve keyboard states and use the brand underline only in Workbench', async () => {
    const checkTabs = async page => {
      if (page === 'erp') { await settings(); await textClick('ERP accounts', '.desktop-settings-nav'); }
      else await open(page);
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const strip = page === 'erp' ? '[role=tablist]' : page === 'workbench' ? '.workbench-index-header nav' : '.workspace-view-header nav';
      const selected = ':is([aria-current=page], [aria-selected=true])';
      await waitFor(`document.querySelector('${strip} ${selected}')`, page + ' tabs');
      for (const theme of ['light', 'dark']) {
        await js(`document.documentElement.dataset.theme='${theme}'`); await settle();
        const styles = await js(`(() => {
          const strip = document.querySelector('${strip}');
          const active = getComputedStyle(strip.querySelector('${selected}'));
          const other = getComputedStyle(strip.querySelector('button:not(${selected})'));
          const probe = document.createElement('span');
          probe.style.color = 'var(--brand-orange)';
          strip.append(probe);
          const brand = getComputedStyle(probe).color;
          probe.remove();
          return {
            topBorder: getComputedStyle(strip).borderTopWidth, fill: active.backgroundColor, shadow: active.boxShadow,
            underline: active.borderBottomWidth, usesInk: active.borderBottomColor === getComputedStyle(strip).color,
            usesBrand: active.borderBottomColor === brand,
            inactiveUnderline: other.borderBottomColor,
          };
        })()`);
        assert.deepEqual(styles, {
          topBorder: '0px', fill: 'rgba(0, 0, 0, 0)', shadow: 'none',
          underline: '2px', usesInk: page !== 'workbench', usesBrand: page === 'workbench', inactiveUnderline: 'rgba(0, 0, 0, 0)',
        }, page + ' ' + theme);
      }
      await win.setContentSize(480, 900); await settle();
      const next = strip + ' button:nth-child(2)';
      await focus(strip + ' button:first-child'); await key(page === 'erp' ? 'Right' : 'Tab');
      assert.ok(await js(`document.activeElement.matches('${next}:focus-visible')`), page + ' keyboard navigation');
      await assertFocus(js, '--focus-shadow-inset');
      if (page !== 'erp') await key('Enter');
      await waitFor(`document.querySelector('${next}').matches('${selected}')`, page + ' second tab selected');
      const point = await js(`(() => {
        const r = document.querySelector('${strip} button:first-child').getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`);
      win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
      await waitFor(`document.querySelector('${strip} button:first-child:hover')`, page + ' hover');
      assert.ok(await js(`getComputedStyle(document.querySelector('${strip} button:first-child')).color === getComputedStyle(document.querySelector('${strip}')).color`), page + ' hover ink');
      assert.ok(await js('document.documentElement.scrollWidth <= innerWidth'), page + ' narrow viewport');
      await win.setContentSize(1200, 900); await settle();
    };
    win.webContents.debugger.attach('1.3');
    try {
      for (const page of ['workbench', 'capabilities', 'erp']) await checkTabs(page);
    } finally {
      win.webContents.debugger.detach();
    }
  });
  await step('sidebar and onboarding keep the X companion while recovery shows the application logo', async () => {
    const drawn = selector => js(`(()=>{const mark=document.querySelector(${JSON.stringify(selector)});const box=mark.getBoundingClientRect();return {width:box.width,height:box.height,paths:[...mark.querySelectorAll('path')].map(path=>path.getAttribute('d')+'|'+(path.parentElement.getAttribute('transform')||''))};})()`);
    await open();
    const sidebar = await drawn('.sidebar-status-icon svg');
    assert.ok(sidebar.width>0&&sidebar.height>0);
    assert.equal(sidebar.paths.length, 3);
    await load('?app=1&complete=false');
    await waitFor("Boolean(document.querySelector('.desktop-onboarding-mark svg'))", 'onboarding');
    assert.equal(await js("document.querySelectorAll('.desktop-onboarding-mark .brand-pose').length"), 3);
    assert.deepEqual((await drawn('.desktop-onboarding-mark svg > g:nth-child(2)')).paths, sidebar.paths);
    await load('?contracts=1&language=zh'); await js('behavior.mountFailure()'); await settle();
    await waitFor("document.querySelector('img.desktop-fatal-mark')?.naturalWidth > 0", 'recovery logo decoded');
    assert.equal((await drawn('.desktop-fatal-mark')).width, 32);
    for (const theme of ["light", "dark"]) {
      await js(`document.documentElement.dataset.theme = '${theme}'`); await settle();
      // Buttons fade between theme colors; read them once the fade is over.
      await js("Promise.all(document.getAnimations().map(animation => animation.finished))");
      const colors = await js(`[...document.querySelectorAll('.desktop-fatal-card, .desktop-fatal-reload')].map(el => getComputedStyle(el).backgroundColor)`);
      assert.deepEqual(colors, theme === "dark" ? ["rgb(35, 35, 34)", "rgb(109, 167, 236)"] : ["rgb(255, 255, 255)", "rgb(24, 79, 149)"]);
      if (process.env.LXE_OVERVIEW_SCREENSHOTS) {
        const dir = process.env.LXE_OVERVIEW_SCREENSHOTS;
        require("node:fs").mkdirSync(dir, { recursive: true });
        const bounds = await js("document.querySelector('.desktop-fatal-card').getBoundingClientRect().toJSON()");
        const image = await win.webContents.capturePage({
          x: Math.floor(bounds.x - 20), y: Math.floor(bounds.y - 20),
          width: Math.ceil(bounds.width + 40), height: Math.ceil(bounds.height + 40),
        });
        require("node:fs").writeFileSync(require("node:path").join(dir, `recovery-${theme}.png`), image.toPNG());
      }
    }
    assert.equal(await js("document.querySelector('.desktop-fatal').getAttribute('role')"),'alert');
  });
  async function captureCompanions(name) {
    const dir = process.env.LXE_OVERVIEW_SCREENSHOTS;
    if (!dir) return;
    require("node:fs").mkdirSync(dir, { recursive: true });
    await js("Promise.allSettled(document.querySelector('.desktop-settings-modal').getAnimations({subtree:true}).map(a => a.finished))");
    const image = await win.webContents.capturePage();
    require("node:fs").writeFileSync(require("node:path").join(dir, name + ".png"), image.toPNG());
  }
  async function clickArtwork(selector) {
    await realClick(selector);
    const hovered = `document.querySelector('${selector}:hover')`;
    await waitFor(`${hovered}?.getAnimations().length === 0`, `hover settled on ${selector}`);
    assert.equal(await js(`getComputedStyle(${hovered}).backgroundColor`), 'rgba(0, 0, 0, 0)', selector);
  }
  await step('six companions keep independent looks, respond to keyboard and stop when animations are off', async () => {
    await settings();
    await textClick('Appearance', '.desktop-settings-nav');
    await captureCompanions('appearance');
    const mark = "document.querySelector('.companion-sample .brand-mark')";
    const choose = value => click(`.desktop-companions input[value="${value}"]`);
    assert.equal(await js("document.querySelectorAll('.companion-option .brand-mark').length"), 6);
    await focus('.desktop-companions input[value="x"]');
    await key('Right');
    assert.equal(await js(`${mark}.dataset.shape`), 'e');
    for (const shape of ['l', 'x', 'e', 'pudding', 'flower', 'comma']) {
      await choose(shape);
      assert.equal(await js(`${mark}.dataset.shape`), shape);
      assert.equal(await js(`document.querySelector('.conversation-companion .brand-mark').dataset.shape`), shape);
      assert.equal(await js(`document.querySelector('.sidebar-status-icon .brand-mark').dataset.shape`), 'x');
    }
    await choose('peek'); await choose('orange');
    await choose('l');
    assert.equal(await js(`${mark}.dataset.color`), 'blue');
    await choose('comma');
    assert.deepEqual(await js(`[${mark}.dataset.eyes, ${mark}.dataset.color]`), ['peek', 'orange']);
    const motion = '[data-setting="motion"] [role=radiogroup]';
    const selected = `document.querySelector('${motion} input:checked')?.value`;
    const selectMotion = value => click(`${motion} input[value="${value}"]`);
    assert.deepEqual(await js(`Array.from(document.querySelectorAll('${motion} input'), input => input.value)`), ['system', 'on', 'off']);
    assert.equal(await js(selected), 'on');
    assert.equal(await js("document.documentElement.dataset.motion"), 'on');
    await clickArtwork('.companion-sample button');
    assert.equal(await js(`${mark}.getAnimations({subtree:true}).length > 0`), await js("!document.hidden"));
    await selectMotion('off');
    assert.equal(await js(`${mark}.getAnimations({subtree:true}).length`), 0);
    assert.equal(await js("document.querySelector('.companion-sample button')"), null);
    assert.equal(await js("localStorage.getItem('lxe.window.main.motion.v1')"), 'off');
    await open('sessions', '&keepPreferences=1');
    assert.equal(await js("document.documentElement.dataset.motion"), 'off');
    await click('.sidebar-settings-button');
    await textClick('Appearance', '.desktop-settings-nav');
    assert.equal(await js(selected), 'off');
    const media = value => win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-reduced-motion', value }] });
    win.webContents.debugger.attach('1.3');
    try {
      await media('reduce');
      await selectMotion('system');
      assert.equal(await js(selected), 'system');
      assert.equal(await js("document.documentElement.dataset.motion"), 'off');
      await media('no-preference');
      await waitFor("document.documentElement.dataset.motion === 'on' && !!document.querySelector('.companion-sample button')", 'system enables motion live');
      await media('reduce');
      await waitFor("document.documentElement.dataset.motion === 'off' && !document.querySelector('.companion-sample button')", 'system stops motion live');
      assert.equal(await js(selected), 'system');
      assert.equal(await js("localStorage.getItem('lxe.window.main.motion.v1')"), 'system');
      await selectMotion('on');
      assert.equal(await js("document.documentElement.dataset.motion"), 'on');
    } finally { win.webContents.debugger.detach(); }
    assert.equal(await js("localStorage.getItem('lxe.window.main.motion.v1')"), 'on');
    assert.ok(await js("!!document.querySelector('.companion-sample button')"));
    await choose('comma');
    await choose('squeeze'); await choose('lime'); await choose('x');
  });
  await step('settings navigation shows real status, version and an independently scrolling body', async () => {
    await settings();
    assert.equal(await js("Boolean(document.querySelector('.desktop-settings-modal footer, .desktop-settings-nav .language-switch'))"), false);
    assert.equal(await js("document.querySelector('.desktop-settings-content h3').textContent"), 'General');
    await textClick('About LXE', '.desktop-settings-nav');
    assert.equal(await js("document.querySelector('.desktop-about-panel .desktop-version').textContent"), 'vfixture');
    assert.equal(await js("document.querySelectorAll('.desktop-portrait .brand-pose').length"), 3);
    await clickArtwork('.desktop-about-family button');
    assert.equal(await js("document.querySelectorAll('.desktop-portrait .brand-pose').length"), 6);
    await captureCompanions('about');
    await click('.desktop-about-family button');
    assert.equal(await js("document.querySelectorAll('.desktop-portrait .brand-pose').length"), 3);
    await textClick('Runtime status', '.desktop-settings-nav');
    assert.equal(await js("Boolean(document.querySelector('.desktop-version, .lxe-update-manual'))"), false);
    assert.equal(await js("Boolean(document.querySelector('.desktop-status-panel > .ui-notice[data-tone=danger]'))"), false);
    await js("behavior.setHealth({gateway:'error',message:'EIO: fixture gateway failed',version:''})");
    await waitFor("document.querySelector('.desktop-status-panel > .ui-notice[data-tone=danger]')?.textContent==='EIO: fixture gateway failed'", 'actual status error');
    await js("behavior.ui.fail('restartAgent', true)");
    await click('.desktop-restart-button');
    await waitFor("document.querySelector('.desktop-settings-feedback')?.textContent==='EACCES: fixture restartAgent denied'", 'distinct restart error');
    await js("behavior.setHealth({message:'EACCES: fixture restartAgent denied'}); behavior.ui.fail('restartAgent', false)");
    await waitFor("document.querySelector('.desktop-status-panel > .ui-notice[data-tone=danger]')?.textContent==='EACCES: fixture restartAgent denied'", 'restart error in health');
    assert.equal(await js("document.querySelectorAll('.desktop-settings-content .ui-notice[data-tone=danger]').length"), 1);
    await js("behavior.setHealth({gateway:'ready',agent_cli:'starting',message:''})");
    await waitFor("document.querySelector('.desktop-settings-feedback')?.textContent==='EACCES: fixture restartAgent denied'", 'agent still starting');
    await js("behavior.setHealth({agent_cli:'ready'})");
    const noErrors = "!document.querySelector('.desktop-settings-content .ui-notice[data-tone=danger]')";
    await waitFor(noErrors, 'recovered runtime clears restart error');

    await js("behavior.ui.hold('restartAgent'); behavior.ui.fail('restartAgent', true)");
    await click('.desktop-restart-button');
    await waitFor("document.querySelector('.desktop-restart-button')?.disabled", 'restart pending');
    await js("behavior.setHealth({agent_cli:'starting'}); behavior.setHealth({agent_cli:'ready'}); behavior.ui.release('restartAgent')");
    await waitFor("document.querySelector('.desktop-restart-button')?.disabled===false", 'late restart rejection');
    assert.ok(await js(noErrors), 'late rejection must not restore an obsolete error');
    await js("behavior.ui.fail('restartAgent', false)");
    await textClick('About LXE', '.desktop-settings-nav');
    assert.equal(await js("document.querySelector('.desktop-version').textContent"), '—');
    const nav = await js("Array.from(document.querySelectorAll('.desktop-settings-nav-item')).map(e=>e.textContent)");
    assert.ok(nav.length >= 7);
    for (let i = 0; i < nav.length; i++) {
      await js(`document.querySelectorAll('.desktop-settings-nav-item')[${i}].click()`); await settle();
      assert.equal(await js("document.querySelectorAll('.desktop-settings-nav [aria-current=page]').length"), 1);
    }
    await textClick('Models & balance', '.desktop-settings-nav');
    await win.setSize(960,640); await settle();
    const geometry = await js(`(() => { const el=document.querySelector('.desktop-settings-content'); const close=document.querySelector('.desktop-settings-dismiss');
      const top=close.getBoundingClientRect().top; el.scrollTop=el.scrollHeight; return {scroll:el.scrollTop,top,after:close.getBoundingClientRect().top,overflow:getComputedStyle(el).overflowY}; })()`);
    assert.ok(['auto','scroll'].includes(geometry.overflow));
    assert.ok(geometry.scroll>0,'settings body actually scrolls');
    assert.equal(geometry.top, geometry.after);
    await win.setSize(1200,900); await settle();
  });
  await step('cloud shortcut permissions update from desktop events and send fixed destinations', async () => {
    await settings(); await textClick('Account & Cloud', '.desktop-settings-nav');
    await waitFor("Boolean(document.querySelector('.desktop-cloud-shortcuts'))", 'cloud shortcuts');
    const buttons = '.desktop-cloud-shortcuts button';
    const destinations = () => js(`Array.from(document.querySelectorAll('${buttons}'), button => button.dataset.destination)`);
    assert.deepEqual(await destinations(), ['erp_dashboard']);
    await click(`${buttons}[data-destination=erp_dashboard]`);
    assert.equal((await state()).calls.find(c => c.operation === 'openCloudDestination').input, 'erp_dashboard');
    await js("behavior.ui.cloud({native_access:{status:'denied',model_status:'unavailable',last_error:'Denied by server',verified_at:2,is_admin:false}})"); await settle();
    assert.equal(await js(`Array.from(document.querySelectorAll('${buttons}')).every(e=>e.disabled)`), true);
    const count = (await operations()).filter(op => op === 'openCloudDestination').length;
    await js(`document.querySelector('${buttons}').click()`); await settle();
    assert.equal((await operations()).filter(op => op === 'openCloudDestination').length, count);
    await js("behavior.ui.cloud({is_admin:true,native_access:{status:'connected',model_status:'ready',last_error:'',verified_at:3,is_admin:true}})"); await settle();
    assert.equal(await js(`document.querySelectorAll('${buttons}').length`), 3);
    await click(`${buttons}[data-destination=admin_dashboard]`);
    assert.equal((await state()).calls.filter(c => c.operation === 'openCloudDestination').at(-1).input, 'admin_dashboard');
    await js("behavior.ui.cloud({auth_mode:'account', configured:false, account_role:'member', is_admin:false, native_access:{status:'connected',model_status:'ready',last_error:'',verified_at:4,is_admin:false}})"); await settle();
    assert.deepEqual(await destinations(), ['erp_dashboard']);
    assert.equal(await js("document.querySelector('.desktop-cloud-advanced').open"), false);
    await js("behavior.ui.cloud({account_role:'admin'})"); await settle();
    assert.deepEqual(await destinations(), ['agent_dashboard', 'erp_dashboard', 'admin_dashboard']);
    await click(`${buttons}[data-destination=agent_dashboard]`);
    assert.equal((await state()).calls.filter(c => c.operation === 'openCloudDestination').at(-1).input, 'agent_dashboard');
    // The cards sit straight on the white settings body, so they use the raised card and keep the
    // open icon on each card's right edge whatever the title length.
    const layout = await js(`Array.from(document.querySelectorAll('.desktop-cloud-shortcuts .ui-card')).map(card => {
      const box = card.getBoundingClientRect(), pad = parseFloat(getComputedStyle(card).paddingRight);
      return { variant: card.dataset.variant, gap: box.left + card.clientLeft + card.clientWidth - pad
        - card.querySelector('.desktop-cloud-shortcut-open').getBoundingClientRect().right };
    })`);
    assert.equal(layout.length, 3);
    for (const card of layout) {
      assert.equal(card.variant, 'raised');
      assert.ok(Math.abs(card.gap) < 1, `open icon reaches the card edge (gap ${card.gap})`);
    }
    if (process.env.LXE_OVERVIEW_SCREENSHOTS) {
      const bounds = await js("document.querySelector('.desktop-cloud-shortcuts').getBoundingClientRect().toJSON()");
      const image = await win.webContents.capturePage({ x: Math.floor(bounds.x), y: Math.floor(bounds.y),
        width: Math.ceil(bounds.width), height: Math.ceil(bounds.height) });
      require("node:fs").mkdirSync(process.env.LXE_OVERVIEW_SCREENSHOTS, { recursive: true });
      require("node:fs").writeFileSync(require("node:path").join(process.env.LXE_OVERVIEW_SCREENSHOTS, "cloud-shortcuts.png"), image.toPNG());
    }
    await textClick('Appearance', '.desktop-settings-nav');
    await js(`window.lxe.desktop.getAccount = async () => ({
      name: 'Active account', departments: [], department_sync_status: 'ok', expired: false
    }); void 0`);
    await textClick('Account & Cloud', '.desktop-settings-nav');
    await waitFor("document.querySelector('.desktop-account-identity h4')?.textContent === 'Active account'", 'active profile loaded');
    assert.equal(await js(`document.querySelector('${buttons}').disabled`), false);
    await js("behavior.ui.cloud({account_expired:true})"); await settle();
    assert.equal(await js("Boolean(document.querySelector('.desktop-cloud-shortcuts'))"), false);
    await js("behavior.ui.cloud({auth_mode:'device', configured:true})"); await settle();
    assert.equal(await js("Boolean(document.querySelector('.desktop-cloud-shortcuts'))"), false, 'the loaded account still owns the identity');
  });
  await step('device import focuses enrollment and clearing model cache requires confirmation', async () => {
    await settings(); await textClick('Account & Cloud', '.desktop-settings-nav');
    await js("behavior.ui.cloud({configured:false, connection:'not_configured', native_access:{status:'offline',model_status:'cached',verified_at:1,last_error:'',is_admin:false}})");
    await waitFor("document.querySelector('.desktop-account-identity h4')?.textContent==='Not connected'", 'disconnected identity');
    assert.equal(await js("document.querySelector('.desktop-account-actions [data-variant=primary]').textContent"), 'Sign in with Feishu');
    assert.equal(await js("Boolean(document.querySelector('.desktop-cloud-shortcuts, .desktop-cloud-permissions'))"), false);
    assert.equal(await js("document.querySelector('.desktop-cloud-advanced').open"), false);
    await click('.desktop-cloud-import');
    assert.equal(await js("document.querySelector('.desktop-cloud-advanced').open && document.activeElement.matches('.desktop-cloud-enrollment')"), true);
    await textClick('Models & balance', '.desktop-settings-nav');
    await click('.desktop-models-advanced summary');
    const clear = '.desktop-cloud-cache button';
    const dialog = '.desktop-confirm-dialog:modal';
    const clearCalls = async () => (await operations()).filter(op => op === 'clearCloudModelCache').length;
    assert.equal(await js(`document.querySelector('${clear}').dataset.variant`), 'danger-soft');
    await click(clear);
    assert.equal(await js(`document.querySelector('${dialog} .ui-dialog-description').textContent === document.querySelector('.desktop-cloud-cache p').textContent`), true);
    assert.equal(await clearCalls(), 0);
    await click(dialog + ' [data-autofocus]');
    assert.equal(await clearCalls(), 0);
    await click(clear);
    await js("behavior.ui.hold('clearCloudModelCache'); behavior.ui.fail('clearCloudModelCache', true)");
    await click(dialog + ' [data-variant=danger-soft]');
    assert.equal(await clearCalls(), 1);
    assert.equal(await js(`document.querySelector('${clear}').disabled`), true);
    await js("behavior.ui.release('clearCloudModelCache')");
    await waitFor("document.querySelector('.desktop-models-advanced [role=alert]')?.textContent.includes('EACCES: fixture clearCloudModelCache denied')", 'cache error');
    assert.equal(await js(`document.querySelector('${clear}').disabled`), false);
  });
  await step('local credential save holds input, preserves real failure and allows retry', async () => {
    await settings(); await textClick('Models & balance', '.desktop-settings-nav');
    await waitFor("Boolean(document.querySelector('.desktop-local-model-card'))", 'local credential form');
    assert.ok(await js("document.querySelector('.desktop-local-auth-path').textContent.includes('/data/var/config/auth.json')"));
    const kimi = '.desktop-credential[data-provider=kimi_coding] button';
    const deepseek = '.desktop-credential[data-provider=deepseek] button';
    await click(kimi);
    assert.ok(await js("document.querySelector('.desktop-local-model-warning').textContent.length>0"));
    const input = '.desktop-local-model-card input[type=password]';
    const dot = '.desktop-settings-nav-item.active .desktop-settings-dirty-dot';
    assert.equal(await js("document.querySelector('.desktop-settings-modal button[type=submit]')"), null);
    await focus(input); await win.webContents.insertText('fixture-only-key');
    await waitFor(`Boolean(document.querySelector('${dot}'))`, 'pending key marked');
    assert.equal(await js("document.querySelectorAll('.desktop-settings-modal button[type=submit]').length"), 1);
    await click('.desktop-settings-dismiss');
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal')", 'confirm before discarding key');
    await click('.desktop-confirm-dialog [data-autofocus]');
    await click(deepseek);
    assert.equal(await js(`document.querySelector('${input}').value`), '');
    await focus(input); await win.webContents.insertText('other-draft');
    await click(kimi);
    assert.equal(await js(`document.querySelector('${input}').value`), 'fixture-only-key');
    await js("behavior.ui.hold('saveLocalModelCredential');behavior.ui.fail('saveLocalModelCredential',true)");
    await click('.desktop-credential-editor button[type=submit]');
    assert.equal(await js(`document.querySelector('${input}').matches(':disabled')`), true);
    await js("behavior.ui.release('saveLocalModelCredential')");
    await waitFor("document.body.textContent.includes('EACCES: fixture saveLocalModelCredential denied')", 'credential failure');
    assert.ok(await js(`Boolean(document.querySelector('${dot}'))`));
    assert.equal(await js(`document.querySelector('${input}').value`), 'fixture-only-key');
    await js("behavior.ui.fail('saveLocalModelCredential',false)");
    await click('.desktop-credential-editor button[type=submit]');
    await waitFor(`document.querySelector('${input}').value===''`, 'saved credential input cleared');
    assert.equal(await js(`Boolean(document.querySelector('${dot}'))`), true);
    await click(deepseek);
    assert.equal(await js(`document.querySelector('${input}').value`), 'other-draft');
    await click('.desktop-credential-editor .desktop-cancel-changes');
    assert.equal(await js(`Boolean(document.querySelector('${dot}'))`), false);
    assert.equal(await js("Boolean(document.querySelector('.desktop-credential-editor button[type=submit]'))"), false);
    await click(kimi);
    await click('.desktop-credential-editor .desktop-settings-danger summary');
    await click('.desktop-credential-editor [data-variant=danger-soft]');
    await waitFor("document.querySelector('.desktop-confirm-dialog:modal h2')?.textContent.includes('Kimi Coding')", 'explicit provider deletion');
    assert.equal((await state()).calls.some(c => c.operation === 'deleteLocalModelCredential'), false);
    await click('.desktop-confirm-dialog button[data-variant=danger]');
    await waitFor("!document.querySelector('.desktop-credential-editor .desktop-settings-danger')", 'provider removed');
    assert.deepEqual((await state()).calls.filter(c => c.operation === 'deleteLocalModelCredential').map(c => c.input), ['kimi_coding']);
    assert.deepEqual((await state()).calls.filter(c => c.operation === 'saveLocalModelCredential').map(c => c.input),
      [{provider:'kimi_coding',api_key:'fixture-only-key'},{provider:'kimi_coding',api_key:'fixture-only-key'}]);
  });
};
