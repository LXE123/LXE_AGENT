const assert = require("node:assert/strict");

module.exports = async function checkNavigation({ theme, js, wait, hover, tabTo, key, measure, token }) {
  const passed = [];
  const row = id => '[data-session-id="nav-' + id + '"]';
  const first = row("default") + " .session-index-open";
  const second = row("selected") + " .session-index-open";
  const defaultNav = await measure(first);
  const selected = await measure(second);
  await hover(second);
  assert.equal((await measure(second)).ancestorBackground, selected.ancestorBackground);
  await hover(first);
  assert.notEqual((await measure(first)).ancestorBackground, defaultNav.ancestorBackground);
  passed.push(`navigation/${theme}: persistent selected hover`);
  await tabTo(first);
  assert.equal((await measure(first)).shadow, await token("--focus-shadow-inset", "boxShadow"));
  await key("Enter");
  assert.equal(await js(`document.querySelector('${first}').getAttribute('aria-current')`), "page");
  assert.equal(await js("document.querySelectorAll('.session-index-open[aria-current=page]').length"), 1);
  passed.push(`navigation/${theme}: Tab + Enter selection`);

  const layout = await js(`(() => {
    const aside = document.querySelector('.gallery-sidebar');
    const list = aside.querySelector('.session-index-list');
    const waiting = [...list.querySelectorAll('[data-waiting]')].map(item => {
      const title = item.querySelector('.primary-cell');
      const badge = item.querySelector('.session-index-waiting');
      const toggle = item.querySelector('.session-branch-toggle')?.getBoundingClientRect();
      const box = badge.getBoundingClientRect(), text = title.getBoundingClientRect();
      return {
        state: item.querySelector('.session-index-icon').dataset.sessionState,
        depth: item.querySelectorAll('.session-branch-guide').length,
        truncated: text.width > 0 && title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
        separate: text.right <= (toggle?.left ?? box.left) + 0.5 && (!toggle || toggle.right <= box.left + 0.5),
        complete: box.width > 0 && badge.scrollWidth <= badge.clientWidth && box.right <= item.getBoundingClientRect().right,
        actions: !!item.querySelector('.session-index-actions'),
      };
    });
    return { width: aside.offsetWidth, overflow: list.scrollWidth - list.clientWidth, waiting };
  })()`);
  assert.ok(layout.width > 0 && layout.width <= 260 && layout.overflow <= 1, JSON.stringify(layout));
  assert.deepEqual(layout.waiting, ["waiting_approval", "waiting_input"].map((state, index) => ({
    state, depth: index + 1, truncated: true, separate: true, complete: true, actions: false,
  })));
  assert.equal(await js(`document.querySelector('${row("stop")} .session-index-icon').dataset.sessionState`), "stopping");
  passed.push(`navigation/${theme}: narrow nested titles leave room for badges and disclosure`);

  const toggle = row("selected") + " .session-branch-toggle";
  await tabTo(toggle);
  assert.equal((await measure(toggle)).shadow, await token("--focus-shadow-inset", "boxShadow"));
  for (const expanded of [false, true]) {
    await key("Enter");
    assert.equal(await js("document.activeElement.getAttribute('aria-expanded')"), String(expanded));
    assert.equal(await js(`document.querySelector('${row("answer")}').checkVisibility()`), expanded);
  }
  passed.push(`navigation/${theme}: collapse and restore the nested branch by keyboard`);

  const approval = row("approval") + " .session-index-open";
  await tabTo(approval);
  await key("F10", ["shift"]);
  await wait("!!document.activeElement.closest('.session-actions-menu:popover-open')");
  await key("Escape");
  assert.ok(await js(`document.activeElement.matches('${approval}') && !document.querySelector('.session-actions-menu:popover-open')`));
  passed.push(`navigation/${theme}: a waiting row gets focus back from its keyboard menu`);

  await hover(row("long") + " .session-index-open");
  const overlay = await js(`(() => {
    const item = document.querySelector('${row("long")}');
    const title = item.querySelector('.primary-cell');
    const actions = item.querySelector('.session-index-actions');
    const box = actions.getBoundingClientRect(), text = title.getBoundingClientRect();
    const style = getComputedStyle(title);
    const end = item.appendChild(document.createElement('span'));
    end.style.cssText = 'position:absolute;visibility:hidden;width:var(--sidebar-title-end)';
    const fadeEnd = end.getBoundingClientRect().width;
    end.remove();
    return {
      truncated: title.scrollWidth > title.clientWidth,
      masked: style.maskImage !== 'none' && text.right - fadeEnd <= box.left + 0.5,
      clickable: actions.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)),
    };
  })()`);
  assert.deepEqual(overlay, { truncated: true, masked: true, clickable: true });
  passed.push(`navigation/${theme}: long title fades before the clickable hover menu`);
  return passed;
};
