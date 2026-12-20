const setAnimations = require("./set-animations.cjs");
const { assertFocus } = require("./focus.cjs");
const assert = require('node:assert/strict');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

module.exports = async ({ win, js, step, load, waitFor, click, key, focus, settle, waitForSidebar }) => {
  const sections = ['sessions', 'automations', 'capabilities', 'activity', 'team-skills'];
  const output = process.env.LXE_NAVIGATION_CAPTURE_DIR;
  const measurements = [];
  const capture = async name => {
    if (!output) return;
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, name), (await win.webContents.capturePage()).toPNG());
  };
  const hover = async section => {
    const p = await js(`(() => { const r=document.querySelector('.tab-${section}').getBoundingClientRect(); return { x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2) }; })()`);
    win.webContents.sendInputEvent({ type: 'mouseMove', ...p });
    await settle();
    assert.equal(await js(`document.querySelector('.tab-${section}').matches(':hover')`), true);
  };
  const checkHoverMotion = async (theme, section) => {
    await hover(section);
    const timing = await js(`document.querySelector('.tab-${section}').getAnimations({subtree:true}).map(a=>({state:a.playState,...a.effect.getTiming()}))`);
    assert.ok(timing.length > 0 && timing.every(a => a.state === 'running' && a.iterations === 1 && a.duration <= 320));
    measurements.push({ theme, section, timing });
  };
  const assertCatalogMotion = async () => {
    const layers = await js(`[...document.querySelectorAll('.navigation-icon-team-skills path')].map(path => {
      const [motion] = path.getAnimations();
      return motion && { delay: motion.effect.getTiming().delay, frames: motion.effect.getKeyframes() };
    })`);
    assert.deepEqual(layers.map(layer => layer?.delay), [0, 40, 80]);
    for (const {frames} of layers) {
      assert.ok(frames.some(frame => frame.transform?.includes('translateY')));
      assert.ok(frames.every(frame => !('opacity' in frame)));
    }
  };
  for (const theme of ['light', 'dark']) {
    await load(`?app=1&workspaces=1&contracts=1&section=automations&theme=${theme}&language=zh`);
    await waitFor("document.querySelector('.automation-empty-start')", 'empty automations page');
    win.webContents.debugger.attach('1.3');
    await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    try {
      await js('document.fonts.ready');
      await step(`${theme}: named destinations with the team catalog below a short divider`, async () => {
        const items = await js("[...document.querySelectorAll('.navigation-rail-button')].map(e=>({id:e.className.match(/tab-([a-z-]+)/)[1],name:e.getAttribute('aria-label'),current:e.getAttribute('aria-current'),icons:e.querySelectorAll('svg[aria-hidden=true][focusable=false]').length,tabIndex:e.tabIndex,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height}))");
        assert.deepEqual(items.map(e => e.id), sections);
        assert.equal(await js("document.querySelectorAll('.navigation-rail-indicator').length"), 0);
        const divider = await js("document.querySelector('.tab-activity + .navigation-rail-divider:has(+ .tab-team-skills)').getBoundingClientRect().toJSON()");
        assert.equal(divider.height, 1);
        assert.ok(divider.width > 0 && divider.width < items[0].width);
        assert.ok(items.every(e => e.name && e.icons === 1 && e.tabIndex === 0 && e.width === 40 && e.height === 40));
        assert.deepEqual(items.filter(e => e.current === 'page').map(e => e.id), ['automations']);
        const strokes = await js("[...document.querySelectorAll('.navigation-icon-team-skills path')].map(path => getComputedStyle(path).stroke)");
        const ink = theme === 'dark' ? 'rgb(245, 244, 237)' : 'rgb(11, 11, 11)';
        assert.deepEqual(strokes, [ink, ink, 'rgb(232, 104, 58)']);
        await waitFor("document.querySelector('.app-navigation').getAnimations({subtree:true}).length===0", 'arrival animation ends');
        win.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 500 });
        await capture(`page-${theme}.png`);
      });
      await step(`${theme}: finite semantic hover animations preserve selection and hit areas`, async () => {
        const selected = await js("getComputedStyle(document.querySelector('.tab-automations')).backgroundColor");
        for (const section of sections) {
          await checkHoverMotion(theme, section);
          if (section === 'team-skills') await assertCatalogMotion();
          assert.equal(await js("getComputedStyle(document.querySelector('.tab-automations')).backgroundColor"), selected);
          if (section === 'automations') {
            await waitFor("getComputedStyle(document.querySelector('.navigation-icon-clock-hand')).transform !== 'none'", 'clock hand moves');
            await capture(`hover-${theme}.png`);
          }
          await waitFor(`document.querySelector('.tab-${section}').getAnimations({subtree:true}).length===0`, `${section} stops while hovered`);
          assert.equal(await js(`document.querySelector('.tab-${section}').getBoundingClientRect().width`), 40);
        }
      });
      await step(`${theme}: keyboard order, visible focus, activation and compact viewport`, async () => {
        win.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 500 });
        await focus('.tab-sessions');
        assert.equal(await js("document.activeElement.matches('.tab-sessions')"), true);
        await key('Tab');
        assert.equal(await js("document.activeElement.matches('.tab-automations:focus-visible')"), true);
        await assertFocus(js, '--focus-shadow');
        await key('Enter');
        assert.equal(await js("document.querySelector('.tab-automations').getAttribute('aria-current')"), 'page');
        await key('Tab'); await key('Enter');
        await waitFor("document.querySelector('.capabilities-theme')", 'keyboard opens capabilities');
        await key('Tab', ['shift']); await key('Enter');
        await waitFor("document.querySelector('.automation-empty-start')", 'keyboard returns to automations');
        await capture(`focus-${theme}.png`);
        await focus('.tab-activity'); await key('Tab');
        assert.equal(await js("document.activeElement.matches('.tab-team-skills:focus-visible')"), true);
        await assertCatalogMotion();
        await waitFor("document.querySelector('.navigation-icon-team-skills').getAnimations({subtree:true}).length===0", 'layer motion settles while focused');
        win.setContentSize(390, 844); await settle();
        assert.equal(await js("document.documentElement.scrollWidth <= innerWidth"), true);
        assert.equal(await js("[...document.querySelectorAll('.navigation-rail-button')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})"), true);
        await capture(`narrow-${theme}.png`);
        win.setContentSize(1200, 900); await settle();
        await click('.tab-sessions');
        if (await js("document.querySelector('.app-sidebar').inert")) await click('.sidebar-toggle-button');
        await waitForSidebar('expanded');
        await checkHoverMotion(theme, 'workbench');
        win.webContents.sendInputEvent({ type: 'mouseMove', x: 700, y: 500 });
        await click('.sidebar-toggle-button'); await waitForSidebar('collapsed');
        await focus('.tab-sessions'); await key('Tab');
        assert.equal(await js("document.activeElement.matches('.tab-automations:focus-visible')"), true);
      });
      await step(`${theme}: primary navigation stays fixed through Home, Workbench and standalone pages`, async () => {
        await capture(`collapsed-home-${theme}.png`);
        await js(`window.railFrames = { sampled: {}, flashes: 0 };
          const expected = ${JSON.stringify(sections)};
          function sampleRail() {
            const page = history.state?.section;
            const primary = page === 'workbench' ? 'sessions' : page;
            const buttons = [...document.querySelectorAll('.navigation-rail-button')];
            const frames = railFrames.sampled;
            frames[page] = (frames[page] || 0) + 1;
            if (!page || buttons.length !== expected.length || buttons.some((button, i) =>
              !button.classList.contains('tab-' + expected[i]) ||
              button.matches('.active[aria-current=page]') !== (primary === expected[i])
            )) railFrames.flashes++;
            window.railFrame = requestAnimationFrame(sampleRail);
          }
          sampleRail()`);
        for (const page of sections.slice(1)) {
          await click('.sidebar-toggle-button'); await waitForSidebar('expanded');
          await click('.app-sidebar .tab-workbench');
          await waitFor("document.querySelector('.app-sidebar .tab-workbench.active[aria-current=page]')", 'Workbench selected');
          if (output && page === 'automations') {
            await waitFor("[...document.querySelectorAll('.session-index-item, .sidebar-shortcut')].every(el => !el.getAnimations().length)", 'sidebar selection settled');
            await capture(`workbench-${theme}.png`);
          }
          await click('.sidebar-toggle-button'); await waitForSidebar('collapsed');
          if (page === 'automations') await capture(`collapsed-workbench-${theme}.png`);
          await click('.tab-' + page);
          await click('.tab-sessions');
          await waitForSidebar('collapsed');
        }
        await click('.sidebar-toggle-button'); await waitForSidebar('expanded');
        await js("cancelAnimationFrame(window.railFrame)");
        const frames = await js("window.railFrames");
        for (const page of [...sections, 'workbench']) assert.ok(frames.sampled[page] > 0, `sampled ${page} before paint`);
        assert.equal(frames.flashes, 0, JSON.stringify(frames));
        if (output) writeFileSync(join(output, `rail-frames-${theme}.json`), JSON.stringify(frames));
      });
      await step(`${theme}: switching animations off disables hover, focus and selection animations`, async () => {
        await setAnimations(js, false); await settle();
        assert.equal(await js("document.querySelector('.app-navigation .brand-mark').getAnimations({subtree:true}).length"), 0);
        for (const section of ['workbench', ...sections]) {
          await hover(section); await focus(`.tab-${section}`);
          assert.equal(await js(`document.querySelector('.tab-${section}').getAnimations({subtree:true}).length`), 0);
          assert.equal(await js(`getComputedStyle(document.querySelector('.tab-${section}')).transitionDuration`), '0s');
        }
        await key('Enter');
        assert.equal(await js("document.querySelector('.tab-team-skills').getAttribute('aria-current')"), 'page');
        assert.equal(await js("document.querySelectorAll('.app-navigation .tab-workbench').length"), 0);
        assert.equal(await js("document.querySelector('.app-navigation').getAnimations({subtree:true}).length"), 0);
      });
    } finally { await setAnimations(js, true); win.webContents.debugger.detach(); }
  }
  if (output) writeFileSync(join(output, 'motion.json'), JSON.stringify({ platform:process.platform, verifiedAt:new Date().toISOString(), measurements }, null, 2)+'\n');
};
