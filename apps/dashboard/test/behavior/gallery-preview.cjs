const assert = require("node:assert/strict");

module.exports = async function checkPreview({ theme, js, wait, click, tabTo, key, measure, token, themeColor }) {
  const passed = [];
  const selected = '.file-tabs [role="tab"][aria-selected="true"]';
  await wait("document.querySelector('.file-document-content')?.textContent.includes('本周库存概览')");
  assert.equal(await js("document.querySelectorAll('.file-tabs [role=tab]').length"), 3);
  assert.equal((await measure(".file-tab.active")).background, await themeColor("--surface-popover"));
  assert.equal((await measure(".file-sidebar")).width, 420);
  await click(".file-panel-expand");
  await wait("document.querySelector('.file-layout.preview-full') && !document.querySelector('.file-preview-resizer')");
  await click(".file-panel-expand");
  await wait("document.querySelector('.file-preview-resizer')?.ariaValueNow === '420'");
  passed.push(`preview/${theme}: expanding and restoring the split keeps the preferred width`);

  await click('.gallery-preview-options .ui-segment:has([value="narrow"])');
  await wait("document.querySelector('.file-layout.preview-full .file-sidebar')?.offsetWidth === 320");
  const bounds = await js(`(() => {
    const list = document.querySelector('.file-tabs');
    const title = list.querySelector('.active [role=tab] span');
    const close = list.querySelector('.active .file-tab-close').getBoundingClientRect();
    const strip = document.querySelector('.file-tab-strip');
    return {
      overflow: list.scrollWidth > list.clientWidth,
      ellipsis: title.clientWidth > 0 && title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis',
      visible: close.width > 0 && title.getBoundingClientRect().right <= close.left + 1 &&
        close.right <= list.getBoundingClientRect().right + 1,
      actions: [...strip.querySelectorAll(':scope > button')].filter(button => {
        const r = button.getBoundingClientRect();
        return r.width > 0 && r.left >= list.getBoundingClientRect().right && r.right <= strip.getBoundingClientRect().right;
      }).length,
    };
  })()`);
  assert.deepEqual(bounds, { overflow: true, ellipsis: true, visible: true, actions: 3 });
  passed.push(`preview/${theme}: only the tab list scrolls and long titles leave room for close`);

  await tabTo(selected);
  assert.equal((await measure(selected)).shadow, await token("--focus-shadow-inset", "boxShadow"));
  await key("Right");
  await wait("document.querySelector('.file-document-content')?.textContent.includes('replenishment')");
  const code = await js(`(() => {
    const tab = document.querySelector('${selected}'), panel = document.querySelector('.file-tab-panel');
    const bar = panel.querySelector('.file-document-toolbar');
    const path = bar.querySelector('.file-display-path');
    const controls = bar.querySelectorAll('select,button');
    return {
      focused: tab === document.activeElement,
      linked: tab.ariaControlsElements[0] === panel && panel.ariaLabelledByElements[0] === tab,
      truncated: path.clientWidth > 0 && path.scrollWidth > path.clientWidth,
      fits: bar.scrollWidth <= bar.clientWidth + 1,
      visibleControls: [...controls].filter(control => {
        const r = control.getBoundingClientRect();
        return r.width > 0 && r.left >= path.getBoundingClientRect().right - 1 && r.right <= bar.getBoundingClientRect().right + 1;
      }).length,
    };
  })()`);
  assert.deepEqual(code, { focused: true, linked: true, truncated: true, fits: true, visibleControls: 5 });
  passed.push(`preview/${theme}: keyboard focus, panel relationship and code toolbar fit`);

  await key("End");
  await wait("document.querySelector('.file-failure-panel[role=status]') && document.querySelector('.file-open-part:disabled')");
  assert.ok(await js(`(() => {
    const failure = document.querySelector('.file-failure-panel');
    const retry = failure.querySelector('button').getBoundingClientRect();
    const content = document.querySelector('.file-document-content').getBoundingClientRect();
    return failure.querySelector('pre').textContent.includes('ENOENT') &&
      retry.width > 0 && retry.left >= content.left && retry.right <= content.right && retry.bottom <= content.bottom;
  })()`));
  assert.equal((await measure(".file-open-part:disabled")).opacity, "1");
  await key("Delete");
  await wait("document.activeElement.matches('.file-tabs [role=tab][aria-selected=true]') && document.activeElement.textContent === 'inventory.ts'");
  passed.push(`preview/${theme}: missing file offers retry, Delete returns focus to the previous file`);
  return passed;
};
